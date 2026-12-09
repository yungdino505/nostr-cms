// A lane is data, not a class hierarchy. Adding a second lane should mean writing another
// object literal here — never editing the validator. If this file starts to feel like a
// framework, that is the signal to stop (V2 handoff, open question 3).
//
// A lane describes a BUNDLE: the episode facts it is about, plus one or more events that will
// be published together. Events are independent writing (a note announces, an article carries
// the bonus material), can be included or excluded individually, and may reference each other
// — which is why a bundle is built in order rather than looped over.

export interface LaneField {
  key: string;
  label: string;
  kind: "text" | "url" | "uuid" | "longtext" | "lines";
  required: boolean;
  maxLength?: number;
  hint?: string;
}

export interface LaneTag {
  tag: string;
  /** One of: template (with {field}), field, const, or addressOf another event. */
  template?: string;
  field?: string;
  const?: string;
  /** Address of another event in the bundle, e.g. "article" → "30023:<pubkey>:<d>". */
  addressOf?: string;
  /** Extra tag elements after the value, e.g. the URL on a NIP-73 `i` tag. */
  extra?: (string | { field: string })[];
  required: boolean;
  /** Depends on the episode: skipped when this event is not attached to the show. */
  episode?: boolean;
  because?: string;
  /** The same tag in English, for the compose screen. */
  plain?: string;
  /**
   * Emit one tag per non-empty line of the field (images, categories). The value comes from
   * `field` or `template`, and each line becomes its own tag.
   */
  repeat?: boolean;
  /** Only emitted when this toggle is on for the event (e.g. "shopstr"). */
  when?: string;
}

export interface EventReference {
  /** Event id in this lane that gets referenced. */
  target: string;
  /** Switch label, e.g. "link the note to the article". */
  label: string;
  defaultOn: boolean;
  tag: "a" | "e";
}

export interface LaneEvent {
  id: string;
  kind: number;
  label: string;
  description: string;
  defaultOn: boolean;
  /** Build order: lower is signed first (a referenced event must exist first). */
  order: number;
  /** Default for "attached to the show". */
  attachDefault: boolean;
  fields: LaneField[];
  tags: LaneTag[];
  reference?: EventReference;
  /** Named switches that gates tag rules via `when`. */
  toggles?: Array<{ id: string; label: string; defaultOn: boolean }>;
}

export interface Lane {
  id: string;
  title: string;
  conventionsVersion: number;
  /** Facts about the episode, shared by every event in the bundle. */
  context: LaneField[];
  events: LaneEvent[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const episodeContext: LaneField[] = [
  {
    key: "podcastGuid",
    label: "Podcast GUID",
    kind: "uuid",
    required: true,
    hint: "The show's id from the RSS feed — set once, never changes",
  },
  {
    key: "itemGuid",
    label: "Episode GUID",
    kind: "uuid",
    required: true,
    hint: "This episode's id from the feed — it is how comments find the episode",
  },
  {
    key: "audioUrl",
    label: "Audio URL",
    kind: "url",
    required: true,
    hint: "Existing hosted MP3. No upload in V1.",
  },
];

/** Tags every attached event needs to be findable as part of the show. */
const episodeTags: LaneTag[] = [
  {
    tag: "i",
    template: "podcast:guid:{podcastGuid}",
    required: true,
    episode: true,
    because: "NIP-73 `i` is the spine — without it this is not attached to your podcast",
    plain: "attached to your podcast {podcastGuid}",
  },
  {
    tag: "i",
    template: "podcast:item:guid:{itemGuid}",
    required: true,
    episode: true,
    because: "the episode-level id is what Fountain and friends match a comment to",
    plain: "attached to this episode {itemGuid}",
  },
  {
    tag: "r",
    template: "{audioUrl}",
    required: false,
    episode: true,
    plain: "links the audio at {audioUrl}",
  },
];

export const podcastEpisode: Lane = {
  id: "podcast-episode",
  title: "Podcast episode",
  conventionsVersion: 2,
  context: episodeContext,
  events: [
    {
      id: "article",
      kind: 30023,
      label: "Article",
      description: "Long-form show notes or bonus material. Addressable, so a later fix is a revision.",
      defaultOn: true,
      order: 10,
      attachDefault: true,
      fields: [
        { key: "title", label: "Article title", kind: "text", required: true, maxLength: 120 },
        { key: "body", label: "Article body", kind: "longtext", required: true },
      ],
      tags: [
        {
          tag: "d",
          template: "episode:{itemGuid}",
          required: true,
          because: "addressable content needs a `d` so a fix is a revision, not a duplicate",
          plain: "revision key: {itemGuid}",
        },
        { tag: "title", field: "title", required: true, plain: "titled “{title}”" },
        ...episodeTags,
      ],
    },
    {
      id: "note",
      kind: 1,
      label: "Note",
      description: "The thing people see in their timeline. Short, and what a client will render first.",
      defaultOn: true,
      order: 20,
      attachDefault: true,
      fields: [
        { key: "body", label: "Note", kind: "longtext", required: true, maxLength: 1200 },
      ],
      reference: { target: "article", label: "link the note to the article", defaultOn: false, tag: "a" },
      tags: [
        { tag: "t", const: "hotwax", required: false, plain: "tagged hotwax" },
        ...episodeTags,
      ],
    },
  ],
};

export type Draft = Record<string, string>;

export interface EventDraft {
  enabled: boolean;
  /** Attached to the show (emits the `i` tags). */
  attach: boolean;
  /** Link to the referenced event, when the lane event offers one. */
  reference?: boolean;
  /** Named switches (e.g. shopstr) that tags can be gated on. */
  toggles?: Record<string, boolean>;
  fields: Draft;
}

export interface BundleDraft {
  context: Draft;
  events: Record<string, EventDraft>;
}

export interface FieldError {
  /** Field key, an event id, a tag name, or "bundle". */
  where: string;
  message: string;
  /** Which event the error belongs to, when it is event-scoped. */
  event?: string;
}

export interface BuiltEvent {
  id: string;
  kind: number;
  label: string;
  enabled: boolean;
  attach: boolean;
  tags: string[][];
  /** The tags in English, one line each. */
  summary: string[];
  content: string;
  errors: FieldError[];
}

/** Field kinds the generic checker cannot express; keyed by lane field key. */
const fieldChecks: Record<string, (value: string) => string | null> = {
  price: (value) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return "Price must be a positive number (no currency symbol)";
    return null;
  },
  currency: (value) => (/^[a-zA-Z]{3,5}$/.test(value) ? null : "Currency should be a short code, e.g. USD or BTC"),
  images: (value) => {
    const lines = value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return "At least one image URL is required";
    const bad = lines.filter((l) => !/^https?:\/\//i.test(l));
    return bad.length ? `Image URLs must start with http(s): ${bad[0].slice(0, 40)}` : null;
  },
};

function checkFields(fields: LaneField[], draft: Draft, eventId?: string): FieldError[] {
  const errors: FieldError[] = [];
  for (const field of fields) {
    const raw = draft[field.key];
    const value = typeof raw === "string" ? raw.trim() : "";

    if (!value) {
      if (field.required)
        errors.push({ where: field.key, event: eventId, message: `${field.label} is required` });
      continue;
    }

    if (field.maxLength && value.length > field.maxLength) {
      errors.push({
        where: field.key,
        event: eventId,
        message: `${field.label} is ${value.length} characters; the limit is ${field.maxLength}`,
      });
    }

    if (field.kind === "uuid" && !UUID.test(value)) {
      errors.push({
        where: field.key,
        event: eventId,
        message: `${field.label} is not a UUID (looks like ${value.slice(0, 12)}…). Podcasting 2.0 GUIDs are UUIDs.`,
      });
    }

    const custom = fieldChecks[field.key]?.(value);
    if (custom) {
      errors.push({ where: field.key, event: eventId, message: custom });
      continue;
    }

    if (field.kind === "url") {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("scheme");
      } catch {
        errors.push({ where: field.key, event: eventId, message: `${field.label} must be an http(s) URL` });
      }
    }
  }
  return errors;
}

/** Fields for an event, with context values available to tag templates. */
function merged(context: Draft, event: EventDraft): Draft {
  return { ...context, ...event.fields };
}

/** The address of an addressable event: kind:pubkey:d. */
export function addressOf(kind: number, pubkeyHex: string, dTag: string): string {
  return `${kind}:${pubkeyHex}:${dTag}`;
}

export interface Bundle {
  ok: boolean;
  errors: FieldError[];
  /** In build order, enabled events first. */
  events: BuiltEvent[];
  /** True when nothing but the episode facts would be published. */
  empty: boolean;
}

/**
 * Validate a bundle and render every event's tags. `pubkeyHex` is the publisher, needed only
 * so a note can carry the article's address.
 */
export function prepareBundle(lane: Lane, bundle: BundleDraft, pubkeyHex: string): Bundle {
  const errors: FieldError[] = [...checkFields(lane.context, bundle.context)];

  const events: BuiltEvent[] = [];
  const builtAddresses = new Map<string, string>();

  const ordered = [...lane.events].sort((a, b) => a.order - b.order);

  for (const spec of ordered) {
    const draft = bundle.events[spec.id] ?? { enabled: spec.defaultOn, attach: spec.attachDefault, fields: {} };
    const values = merged(bundle.context, draft);

    const eventErrors: FieldError[] = [];
    if (draft.enabled) {
      eventErrors.push(...checkFields(spec.fields, draft.fields, spec.id));
    }

    const tags: string[][] = [];
    const summary: string[] = [];

    if (draft.enabled) {
      for (const rule of spec.tags) {
        if (rule.episode && !draft.attach) continue;
        if (rule.when && !draft.toggles?.[rule.when]) continue;

        let value: string;
        if (rule.addressOf) {
          value = builtAddresses.get(rule.addressOf) ?? "";
          if (!value) {
            eventErrors.push({
              where: rule.tag,
              event: spec.id,
              message: `cannot link to ${rule.addressOf} — it is not part of this bundle`,
            });
            continue;
          }
        } else if (rule.const !== undefined) {
          value = rule.const;
        } else if (rule.field !== undefined) {
          value = (values[rule.field] ?? "").trim();
        } else if (rule.template !== undefined) {
          value = rule.template.replace(/\{(\w+)\}/g, (_m, key: string) => (bundle.context[key] ?? draft.fields[key] ?? "").trim());
          if (/\{[^}]*\}/.test(value) || /:\s*$/.test(value)) value = "";
        } else {
          continue;
        }

        // Gated tags (e.g. the marketplace hint) only exist when their switch is on.
        if (rule.when && !draft.toggles?.[rule.when]) continue;

        const extra = (rule.extra ?? []).map((part) =>
          typeof part === "string" ? part : (values[part.field] ?? "").trim(),
        );

        // One tag per line: images, categories.
        if (rule.repeat) {
          const lines = value
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          if (!lines.length) {
            if (rule.required) {
              eventErrors.push({
                where: rule.tag,
                event: spec.id,
                message: `Missing required \`${rule.tag}\` tag` + (rule.because ? ` — ${rule.because}` : ""),
              });
            }
            continue;
          }
          for (const line of lines) tags.push([rule.tag, line, ...extra.filter(Boolean)]);
          continue;
        }

        if (!value) {
          if (rule.required) {
            eventErrors.push({
              where: rule.tag,
              event: spec.id,
              message: `Missing required \`${rule.tag}\` tag` + (rule.because ? ` — ${rule.because}` : ""),
            });
          }
          continue;
        }

        tags.push([rule.tag, value, ...extra.filter(Boolean)]);
      }

      // An optional reference to another event in this bundle.
      if (spec.reference && draft.reference) {
        const target = lane.events.find((e) => e.id === spec.reference!.target);
        const targetBundle = bundle.events[spec.reference.target];
        const address = builtAddresses.get(spec.reference.target);
        if (!target || !targetBundle?.enabled || !address) {
          eventErrors.push({
            where: spec.reference.tag,
            event: spec.id,
            message: `cannot ${spec.reference.label} — ${spec.reference.target} is not included`,
          });
        } else {
          tags.push([spec.reference.tag, address]);
        }
      }

      for (const rule of spec.tags) {
        if (rule.episode && !draft.attach) continue;
        if (rule.when && !draft.toggles?.[rule.when]) continue;
        const source = rule.plain ?? (rule.field ? `{${rule.field}}` : rule.template ?? rule.const ?? "");
        let missing = false;
        const rendered = source.replace(/\{(\w+)\}/g, (_m, key: string) => {
          const value = (values[key] ?? bundle.context[key] ?? "").trim();
          if (!value) missing = true;
          return value;
        });
        // A line whose value is blank says nothing useful ("revision key: ") — skip it.
        if (missing || rendered.replace(/[\s:]/g, "") === "") continue;
        summary.push(rendered);
      }
      if (spec.reference && draft.reference && builtAddresses.has(spec.reference.target)) {
        summary.push("links to the article in this bundle");
      }
      // Only meaningful where attachment is a real choice (tags gated on the episode).
      if (!draft.attach && spec.tags.some((t) => t.episode)) {
        summary.push("not attached to the show — this stands on its own");
      }
    }

    const dTag = tags.find((t) => t[0] === "d")?.[1];
    if (dTag) builtAddresses.set(spec.id, addressOf(spec.kind, pubkeyHex, dTag));

    events.push({
      id: spec.id,
      kind: spec.kind,
      label: spec.label,
      enabled: draft.enabled,
      attach: draft.attach,
      tags,
      summary,
      content: (draft.fields.body ?? "").trim(),
      errors: eventErrors,
    });

    errors.push(...eventErrors);
  }

  const enabled = events.filter((e) => e.enabled);
  return {
    ok: errors.length === 0 && enabled.length > 0,
    errors: enabled.length === 0 && errors.length === 0
      ? [{ where: "bundle", message: "nothing is included — tick at least one event to publish" }]
      : errors,
    events,
    empty: enabled.length === 0,
  };
}

/** Field-level helper kept for callers that only need the episode facts checked. */
export function validateContext(lane: Lane, context: Draft): FieldError[] {
  return checkFields(lane.context, context);
}

/**
 * NIP-99 classified listing — one addressable event per item, marked up so a marketplace can
 * render it. This is the lane localbitcoiners.com's market reads (`data-kinds="30402,30403"`),
 * and Shopstr's README claims NIP-99 too.
 *
 * No location: the owner asked to leave it out for now.
 */
export const merchListing: Lane = {
  id: "merch-listing",
  title: "Merch listing",
  conventionsVersion: 2,
  // Optional: a listing may be about an episode (selling the record you talked about). Blank
  // is fine — that is a plain shop item.
  context: [
    {
      key: "podcastGuid",
      label: "Podcast GUID",
      kind: "uuid",
      required: false,
      hint: "only if this item is about the show — attach it to attach the listing",
    },
    {
      key: "itemGuid",
      label: "Episode GUID",
      kind: "uuid",
      required: false,
      hint: "only if this item is about a specific episode",
    },
  ],
  events: [
    {
      id: "listing",
      kind: 30402,
      label: "Listing",
      description:
        "One item for sale. Addressable, so marking it sold is a revision under the same id, not a new listing.",
      defaultOn: true,
      order: 10,
      attachDefault: false,
      toggles: [{ id: "shopstr", label: "also list on Shopstr", defaultOn: false }],
      fields: [
        { key: "title", label: "Item name", kind: "text", required: true, maxLength: 120 },
        {
          key: "slug",
          label: "Listing id",
          kind: "text",
          required: true,
          maxLength: 60,
          hint: "short and stable — changing it makes a different listing",
        },
        {
          key: "body",
          label: "Description",
          kind: "longtext",
          required: true,
          hint: "markdown; this is what the buyer reads",
        },
        {
          key: "images",
          label: "Image URLs",
          kind: "lines",
          required: true,
          hint: "one per line — marketplaces drop listings without an image",
        },
        { key: "price", label: "Price", kind: "text", required: true, hint: "number only, e.g. 25" },
        { key: "currency", label: "Currency", kind: "text", required: true, hint: "USD, EUR, BTC…" },
        {
          key: "categories",
          label: "Categories",
          kind: "lines",
          required: false,
          hint: "one per line, e.g. music / apparel",
        },
        {
          key: "status",
          label: "Status",
          kind: "text",
          required: false,
          hint: "active or sold — blank means active",
        },
      ],
      tags: [
        {
          tag: "d",
          field: "slug",
          required: true,
          because: "the listing id is how a later edit replaces this one instead of duplicating it",
          plain: "listing id: {slug}",
        },
        { tag: "title", field: "title", required: true, plain: "named “{title}”" },
        {
          tag: "price",
          field: "price",
          required: true,
          extra: [{ field: "currency" }],
          plain: "priced {price} {currency}",
        },
        {
          tag: "image",
          field: "images",
          repeat: true,
          required: true,
          because: "marketplace cards silently skip a listing with no image",
          plain: "with images",
        },
        { tag: "t", field: "categories", repeat: true, required: false, plain: "categories: {categories}" },
        { tag: "status", field: "status", required: false, plain: "status {status}" },
        {
          tag: "t",
          const: "shopstr",
          required: false,
          when: "shopstr",
          plain: "listed under shopstr's category so its market finds it",
        },
        // Attaching the listing to an episode is optional, and never required by NIP-99 —
        // it exists so an i-tag indexer can file the item under the episode it belongs to.
        {
          tag: "i",
          template: "podcast:guid:{podcastGuid}",
          required: true,
          episode: true,
          because: "you attached it to the show, so it needs the show's id",
          plain: "filed under your podcast {podcastGuid}",
        },
        {
          tag: "i",
          template: "podcast:item:guid:{itemGuid}",
          required: true,
          episode: true,
          because: "you attached it to an episode, so it needs that episode's id",
          plain: "filed under this episode {itemGuid}",
        },
      ],
    },
    {
      id: "announcement",
      kind: 1,
      label: "Announcement note",
      description:
        "The thing that actually shows up in an episode's comments. Says what it is and links to the listing.",
      defaultOn: false,
      order: 20,
      attachDefault: true,
      fields: [
        {
          key: "body",
          label: "Note",
          kind: "longtext",
          required: true,
          maxLength: 1000,
          hint: "e.g. the record from this episode is for sale",
        },
      ],
      reference: { target: "listing", label: "link the note to the listing", defaultOn: true, tag: "a" },
      tags: [
        { tag: "t", const: "hotwax", required: false, plain: "tagged hotwax" },
        {
          tag: "i",
          template: "podcast:guid:{podcastGuid}",
          required: true,
          episode: true,
          because: "without it the note is not part of the episode's thread",
          plain: "attached to your podcast {podcastGuid}",
        },
        {
          tag: "i",
          template: "podcast:item:guid:{itemGuid}",
          required: true,
          episode: true,
          because: "this is the tag a client matches to the episode",
          plain: "attached to this episode {itemGuid}",
        },
      ],
    },
  ],
};

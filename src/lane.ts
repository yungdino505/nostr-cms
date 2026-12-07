// A lane is data, not a class hierarchy. Adding a second lane should mean writing another
// object literal here — never editing the validator. If this file starts to feel like a
// framework, that is the signal to stop (V2 handoff, open question 3).

export interface LaneField {
  key: string;
  label: string;
  /** What the compose form shows. */
  kind: "text" | "url" | "uuid" | "longtext";
  required: boolean;
  maxLength?: number;
  hint?: string;
}

export interface LaneTag {
  /** Tag letter: d, i, t, r, title … */
  tag: string;
  /**
   * How the value is produced, exactly one of:
   *   template — "{field}" placeholders filled from the draft
   *   field    — the draft value, verbatim
   *   const    — a fixed string
   */
  template?: string;
  field?: string;
  const?: string;
  /** Extra tag elements after the value, e.g. the URL on a NIP-73 `i` tag. */
  extra?: (string | { field: string })[];
  required: boolean;
  /** Only emit for these kinds. Omitted means every kind in the lane. */
  kinds?: number[];
  /** Shown when the tag is missing — says what breaks if it is. */
  because?: string;
  /**
   * The same tag said in English, for the compose screen ("podcast {podcastGuid}").
   * Tags are shown to a person, never as JSON, unless they ask for the JSON.
   */
  plain?: string;
}

export interface Lane {
  id: string;
  title: string;
  /** Bump when tag shape changes, so stored drafts can be re-emitted knowingly. */
  conventionsVersion: number;
  kinds: number[];
  fields: LaneField[];
  tags: LaneTag[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const podcastEpisode: Lane = {
  id: "podcast-episode",
  title: "Podcast episode",
  conventionsVersion: 1,
  kinds: [1, 30023],
  fields: [
    { key: "title", label: "Episode title", kind: "text", required: true, maxLength: 120 },
    { key: "body", label: "Show notes", kind: "longtext", required: true },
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
  ],
  tags: [
    {
      tag: "d",
      template: "episode:{itemGuid}",
      required: true,
      kinds: [30023],
      because: "addressable content needs a `d` so a fix is a revision, not a duplicate",
      plain: "revision key for this episode: {itemGuid}",
    },
    { tag: "title", field: "title", required: true, plain: "titled “{title}”" },
    {
      tag: "i",
      template: "podcast:guid:{podcastGuid}",
      required: true,
      because: "NIP-73 `i` is the spine — without it this is not attached to your podcast",
      plain: "attached to your podcast {podcastGuid}",
    },
    {
      tag: "i",
      template: "podcast:item:guid:{itemGuid}",
      required: true,
      because: "the episode-level id is what Fountain and friends match a comment to",
      plain: "attached to this episode {itemGuid}",
    },
    { tag: "r", field: "audioUrl", required: true, plain: "audio at {audioUrl}" },
    { tag: "t", const: "hotwax", required: false, plain: "tagged hotwax" },
  ],
};

export type Draft = Record<string, string>;

export interface FieldError {
  /** Field key, or the tag name when the failure is at the tag layer. */
  where: string;
  message: string;
}

export interface Validation {
  ok: boolean;
  errors: FieldError[];
}

/** Field-level checks: presence, shape, length. Pure — no I/O, no process. */
export function validateDraft(lane: Lane, draft: Draft): Validation {
  const errors: FieldError[] = [];

  for (const field of lane.fields) {
    const raw = draft[field.key];
    const value = typeof raw === "string" ? raw.trim() : "";

    if (!value) {
      if (field.required) errors.push({ where: field.key, message: `${field.label} is required` });
      continue;
    }

    if (field.maxLength && value.length > field.maxLength) {
      errors.push({
        where: field.key,
        message: `${field.label} is ${value.length} characters; the limit is ${field.maxLength}`,
      });
    }

    if (field.kind === "uuid" && !UUID.test(value)) {
      errors.push({
        where: field.key,
        message: `${field.label} is not a UUID (looks like ${value.slice(0, 12)}…). Podcasting 2.0 GUIDs are UUIDs.`,
      });
    }

    if (field.kind === "url") {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("scheme");
      } catch {
        errors.push({ where: field.key, message: `${field.label} must be an http(s) URL` });
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Render the tag array for one kind. Returns errors rather than throwing, so the compose
 * form can show them next to fields. This is what catches a missing `i` tag before any
 * process is spawned.
 */
export function buildTags(lane: Lane, draft: Draft, kind: number): { tags: string[][]; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const tags: string[][] = [];

  for (const rule of lane.tags) {
    if (rule.kinds && !rule.kinds.includes(kind)) continue;

    let value: string;
    if (rule.const !== undefined) {
      value = rule.const;
    } else if (rule.field !== undefined) {
      value = (draft[rule.field] ?? "").trim();
    } else if (rule.template !== undefined) {
      value = rule.template.replace(/\{(\w+)\}/g, (_m, key: string) => (draft[key] ?? "").trim());
      // A template that still contains a colon with nothing after it, or a bare "{",
      // means a field was blank — treat the rendered value as empty.
      if (/\{[^}]*\}/.test(value) || /:\s*$/.test(value)) value = "";
    } else {
      continue;
    }

    if (!value) {
      if (rule.required) {
        errors.push({
          where: rule.tag,
          message:
            `Missing required \`${rule.tag}\` tag` + (rule.because ? ` — ${rule.because}` : ""),
        });
      }
      continue;
    }

    const extra = (rule.extra ?? []).map((part) =>
      typeof part === "string" ? part : (draft[part.field] ?? "").trim(),
    );
    tags.push([rule.tag, value, ...extra.filter(Boolean)]);
  }

  return { tags, errors };
}

/**
 * The same tags, said in English, one line per tag that will actually be emitted. Anything a
 * person has to read should come from here rather than from the JSON arrays.
 */
export function describe(lane: Lane, draft: Draft, kind: number): string[] {
  const lines: string[] = [];
  for (const rule of lane.tags) {
    if (rule.kinds && !rule.kinds.includes(kind)) continue;
    const source = rule.plain ?? (rule.field ? `{${rule.field}}` : rule.template ?? rule.const ?? "");
    const rendered = source.replace(/\{(\w+)\}/g, (_m, key: string) => (draft[key] ?? "").trim());
    if (rendered.replace(/[\s:]/g, "") === "") continue;
    lines.push(rendered);
  }
  return lines;
}

/** Everything a caller needs from one pass: is it valid, and what would be signed. */
export function prepare(lane: Lane, draft: Draft, kind: number): {
  ok: boolean;
  errors: FieldError[];
  tags: string[][];
  summary: string[];
} {
  const fields = validateDraft(lane, draft);
  const built = buildTags(lane, draft, kind);
  const errors = [...fields.errors, ...built.errors];
  return { ok: errors.length === 0, errors, tags: built.tags, summary: describe(lane, draft, kind) };
}

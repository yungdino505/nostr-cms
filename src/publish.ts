// The publish path: validate, then (and only then) sign.
//
// The ordering is the point of T2. If validation fails, the runner is never called — no
// process starts, no key is touched, nothing can be signed by accident. `runner` is injected
// so a test can prove the count is zero without spawning amy.

import { buildTags, prepare, validateDraft, type Draft, type FieldError, type Lane } from "./lane";
import { runAmy, type AmyResult } from "./amyRunner";

export interface SignedEvent {
  [k: string]: unknown;
  id: string;
  kind: number;
  tags: string[][];
}

export interface SignOptions {
  lane: Lane;
  draft: Draft;
  account: string;
  /** Global flags for amy, e.g. ["--secret-backend", "ncryptsec"]. */
  flags?: string[];
}

export interface SignOutcome {
  ok: boolean;
  errors: FieldError[];
  event?: SignedEvent;
}

export interface PublishOutcome extends SignOutcome {
  published_to?: string[];
  rejected_by?: Array<{ relay: string; reason: string }>;
}

export type Runner = (opts: Parameters<typeof runAmy>[0]) => Promise<AmyResult>;

/**
 * Validate a draft and sign one kind. Returns errors instead of throwing so the UI can
 * render them; never publishes — `published` must come back false or this is a bug.
 */
export async function signDraft(opts: SignOptions, runner: Runner = runAmy): Promise<SignOutcome> {
  const prepared = prepare(opts.lane, opts.draft, 30023);
  if (!prepared.ok) return { ok: false, errors: prepared.errors };

  const result = await runner({
    account: opts.account,
    flags: opts.flags,
    argv: [
      "event",
      "--kind",
      "30023",
      "--content",
      opts.draft.body ?? "",
      "--tags",
      JSON.stringify(prepared.tags),
    ],
  });

  if (result.code !== 0) {
    return {
      ok: false,
      errors: [{ where: "amy", message: `amy exited ${result.code}: ${firstLine(result.stderr || result.stdout)}` }],
    };
  }

  const payload = result.json as { event?: SignedEvent; published?: unknown } | null;
  if (!payload?.event) {
    return { ok: false, errors: [{ where: "amy", message: "amy returned no event" }] };
  }
  if (payload.published !== false) {
    return {
      ok: false,
      errors: [{ where: "amy", message: `refusing result: amy reports published=${String(payload.published)}` }],
    };
  }

  return { ok: true, errors: [], event: payload.event };
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0] ?? "(no output)";
}

export { buildTags, validateDraft };

export interface PublishOptions extends SignOptions {
  relays: string[];
}

/**
 * Sign, then publish the signed event. Two amy calls, one per relay set — this is the whole
 * publish path, and the only place in the app that talks to a relay.
 *
 * `published_to` / `rejected_by` are per relay and are returned as such: a partial publish is
 * a real outcome, not an error, and the caller decides what to tell the listener.
 */
export async function publishDraft(
  opts: PublishOptions,
  runner: Runner = runAmy,
): Promise<PublishOutcome> {
  const signed = await signDraft(opts, runner);
  if (!signed.ok || !signed.event) return signed;

  const result = await runner({
    account: opts.account,
    flags: opts.flags,
    argv: ["publish", "-", "--relay", opts.relays.join(",")],
    stdin: JSON.stringify(signed.event),
  });

  const payload = result.json as
    | { published_to?: string[]; rejected_by?: Array<{ relay: string; reason: string }>; error?: string; detail?: string }
    | null;

  // amy exits 1 only when EVERY relay refuses, so a non-zero code here is a full failure.
  if (result.code !== 0 || !payload) {
    const reasons = (payload?.rejected_by ?? []).map((r) => `${r.relay}: ${r.reason}`);
    const detail =
      payload?.detail ??
      (reasons.length ? reasons.join("; ") : firstLine(result.stderr || result.stdout));
    return {
      ok: false,
      event: signed.event,
      errors: [{ where: "relay", message: `nothing published: ${detail}` }],
      published_to: payload?.published_to ?? [],
      rejected_by: payload?.rejected_by ?? [],
    };
  }

  const published_to = payload.published_to ?? [];
  const rejected_by = payload.rejected_by ?? [];

  return {
    ok: published_to.length > 0,
    event: signed.event,
    errors:
      published_to.length === 0
        ? [{ where: "relay", message: "no relay accepted the event" }]
        : [],
    published_to,
    rejected_by,
  };
}

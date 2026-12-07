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

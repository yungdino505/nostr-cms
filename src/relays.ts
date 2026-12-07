// Where an identity actually publishes.
//
// A pubkey's kind 10002 (NIP-65) lists the relays it reads and writes. Signing with an npub
// but publishing to relays it never uses is how a note ends up invisible to the people who
// follow that account — so the relay set is looked up from the npub instead of hardcoded.
//
// The list is self-reported and often missing. Empty means unknown, never "no relays", so the
// caller decides what to fall back to.

import { runAmy } from "./amyRunner";
import type { Runner } from "./publish";

export interface RelayList {
  /** Relays with no read marker, or marked write. */
  write: string[];
  /** Relays marked read-only. */
  read: string[];
  /** True when the pubkey has no 10002 at all. */
  unknown: boolean;
}

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; list: RelayList }>();

export async function relaysFor(npub: string, runner: Runner = runAmy): Promise<RelayList> {
  const hit = cache.get(npub);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.list;

  const result = await runner({
    argv: ["fetch", "--kind", "10002", "--author", npub, "--limit", "1"],
  });

  const events = (result.json as { events?: Array<{ tags?: string[][] }> } | null)?.events ?? [];
  const tags = events[0]?.tags ?? [];

  const write: string[] = [];
  const read: string[] = [];
  for (const tag of tags) {
    if (tag[0] !== "r" || !tag[1]) continue;
    const marker = tag[2];
    if (marker === "read") read.push(tag[1]);
    else write.push(tag[1]); // no marker means both, which NIP-65 treats as read+write
  }

  const list: RelayList = { write, read, unknown: write.length === 0 && read.length === 0 };
  cache.set(npub, { at: Date.now(), list });
  return list;
}

/** Write relays, or the fallback when the pubkey has no list. */
export function resolveRelays(list: RelayList, fallback: readonly string[]): string[] {
  return list.write.length > 0 ? list.write : [...fallback];
}

/** For tests and for a deliberate refresh. */
export function clearRelayCache(): void {
  cache.clear();
}

// The handful of facts about the show that are not secrets and not code.
// The feed URL is where the real Podcasting 2.0 GUIDs come from; the relays are where
// publishes land (V2 decision: Primal because that is where the owner looks, plus one
// different operator so a single outage does not read as a failed publish).

export const config = {
  feedUrl: process.env.NOSTR_CMS_FEED_URL ?? "https://serve.podhome.fm/rss/29d75661-fc75-4897-bf1a-1f85008266fb",
  // Overridable so a test can aim at a scratch relay. If this is ever set to something
  // unreachable, publishes fail loudly rather than silently landing somewhere unexpected.
  relays: (process.env.NOSTR_CMS_RELAYS ?? "wss://relay.primal.net/,wss://nos.lol/")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean),
  /** Account used for real publishing. The bunker account is paired in T4. */
  account: process.env.NOSTR_CMS_ACCOUNT ?? "hotwax",
  /** Test-only account, used by fixtures and by T6 while there is no bunker yet. */
  fixtureAccount: "fixture-test",
} as const;

import { merchListing, podcastEpisode, type Lane } from "./lane";

/** Every kind of thing this app can publish. Adding one is an object in lane.ts plus here. */
export const lanes: Lane[] = [podcastEpisode, merchListing];

export function laneFor(id?: string): Lane {
  return lanes.find((l) => l.id === id) ?? lanes[0]!;
}

export interface Identity {
  id: string;
  /** What the switch says. */
  name: string;
  /** The publisher. Its NIP-65 list decides where events go. */
  npub: string;
  /** The amy account that holds (or bunkers) the key for this npub. */
  account: string;
  /** Why this identity might not be usable yet, shown in the UI. */
  note?: string;
}

/**
 * Who can publish. One entry per npub. Adding a person or a second show is a new object here
 * plus an amy account; nothing in the server or the page assumes there is only one.
 */
export const identities: Identity[] = [
  {
    id: "hotwax",
    name: "Hot Wax Social Club",
    npub: "npub1er2vkexlh7kd56j929crc4stw83hqzvl0xpewsrv3ceyda9ld3xszwjwex",
    account: "hotwax",
    note: "needs the bunker pairing (T4) before it can sign",
  },
  {
    id: "test",
    name: "Test key",
    npub: "npub1yq28edpc8uh5zuhc334va309xc7gqjan5xkqdmu2vjvmgp5mptxsq5605m",
    account: "fixture-test",
    note: "throwaway key for rehearsals",
  },
];

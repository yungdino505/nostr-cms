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

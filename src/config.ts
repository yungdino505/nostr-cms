// The handful of facts about the show that are not secrets and not code.
// The feed URL is where the real Podcasting 2.0 GUIDs come from; the relays are where
// publishes land (V2 decision: Primal because that is where the owner looks, plus one
// different operator so a single outage does not read as a failed publish).

export const config = {
  feedUrl: "https://serve.podhome.fm/rss/29d75661-fc75-4897-bf1a-1f85008266fb",
  relays: ["wss://relay.primal.net/", "wss://nos.lol/"],
  /** Account used for real publishing. The bunker account is paired in T4. */
  account: "hotwax",
  /** Test-only account, used by fixtures and by T6 while there is no bunker yet. */
  fixtureAccount: "fixture-test",
} as const;

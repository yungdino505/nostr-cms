// T5 — bundles persist, and the server decides validity. The page only renders what it says.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import { clearPubkeyCache } from "../src/identity";
import type { Runner } from "../src/publish";
import type { AmyResult } from "../src/amyRunner";

const HEX = "c8d4cb64dfbfacda6a4551703c560b71e370099f798397406c8e3246f4bf6c4d";
const dir = mkdtempSync(join(tmpdir(), "nostr-cms-test-"));
let app: ReturnType<typeof createApp>;
let base = "";

const context = {
  podcastGuid: "29d75661-fc75-4897-bf1a-1f85008266fb",
  itemGuid: "6dc7073f-16b3-4341-b10e-c90381413ab1",
  audioUrl: "https://serve.podhome.fm/episode/x/ep20.mp3",
};

const bundle = {
  context,
  events: {
    article: { enabled: true, attach: true, fields: { title: "Detroit Starter Pack", body: "Bonus notes." } },
    note: { enabled: true, attach: true, fields: { body: "New episode is up." } },
  },
};

/** Only npub decoding is needed for validation; nothing is signed here. */
const decoder: Runner = async (opts): Promise<AmyResult> => ({
  code: 0,
  stdout: "",
  stderr: "",
  json: opts.argv[0] === "decode" ? { type: "npub", pubkey: HEX } : null,
});

beforeAll(() => {
  clearPubkeyCache();
  app = createApp({
    dbPath: join(dir, "test.db"),
    port: 0,
    runner: decoder,
    identities: [{ id: "test", name: "Test key", npub: "npub1test", account: "fixture-test" }],
    feed: {
      title: "Hot Wax Club",
      podcastGuid: context.podcastGuid,
      episodes: [{ title: "Detroit Starter Pack", guid: context.itemGuid, audioUrl: context.audioUrl }],
    },
  });
  base = app.server.url.origin;
});

afterAll(() => {
  app.close();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows keeps the WAL files briefly */
  }
});

function token(): string {
  return app.sessionToken;
}

async function post(body: unknown) {
  return fetch(`${base}/api/drafts`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-nostr-cms-token": token() },
    body: JSON.stringify(body),
  });
}

describe("the form is generated from the lane", () => {
  test("GET /api/lane describes the episode fields and both events", async () => {
    const lane = await (await fetch(`${base}/api/lane`)).json();
    expect(lane.conventionsVersion).toBe(2);
    expect(lane.context.map((f: { key: string }) => f.key)).toContain("itemGuid");
    expect(lane.events.map((e: { id: string }) => e.id)).toEqual(["article", "note"]);
  });

  test("GET /api/feed hands over the real podcast guid", async () => {
    const feed = await (await fetch(`${base}/api/feed`)).json();
    expect(feed.podcastGuid).toBe(context.podcastGuid);
    expect(feed.episodes[0].guid).toBe(context.itemGuid);
  });

  test("GET / serves the page", async () => {
    const res = await fetch(base + "/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Save draft");
  });
});

describe("bundles persist", () => {
  test("POST saves the whole bundle and reloads it intact", async () => {
    const res = await post({ bundle });
    expect(res.status).toBe(201);
    const saved = await res.json();
    expect(saved.preview.map((p: { id: string }) => p.id)).toEqual(["article", "note"]);

    const reloaded = await (await fetch(`${base}/api/drafts/${saved.draft.id}`)).json();
    expect(reloaded.draft.fields).toEqual(bundle);
    expect(reloaded.draft.conventions).toBe(2);
  });

  test("the same id updates rather than duplicating", async () => {
    const first = await (await post({ bundle })).json();
    const changed = {
      ...bundle,
      events: { ...bundle.events, note: { enabled: true, attach: false, fields: { body: "changed" } } },
    };
    const second = await (await post({ id: first.draft.id, bundle: changed })).json();
    expect(second.draft.id).toBe(first.draft.id);
    expect(second.draft.fields.events.note.attach).toBe(false);

    const list = await (await fetch(`${base}/api/drafts`)).json();
    expect(list.drafts.filter((d: { id: string }) => d.id === first.draft.id).length).toBe(1);
  });

  test("preview renders each event in English", async () => {
    const res = await fetch(`${base}/api/preview`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-nostr-cms-token": app.sessionToken },
      body: JSON.stringify({ bundle }),
    });
    const body = await res.json();
    const note = body.events.find((e: { id: string }) => e.id === "note");
    expect(note.summary.join(" | ")).toContain(`your podcast ${context.podcastGuid}`);
  });

  test("DELETE removes it", async () => {
    const { draft } = await (await post({ bundle })).json();
    const del = await fetch(`${base}/api/drafts/${draft.id}`, {
      method: "DELETE",
      headers: { "x-nostr-cms-token": app.sessionToken },
    });
    expect(del.status).toBe(200);
    expect((await fetch(`${base}/api/drafts/${draft.id}`)).status).toBe(404);
  });
});

describe("invalid bundles are refused per event", () => {
  test("a missing episode id is refused", async () => {
    const res = await post({ bundle: { context: { ...context, itemGuid: "" }, events: bundle.events } });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors.some((e: { where: string }) => e.where === "itemGuid")).toBe(true);
  });

  test("a bad article body is attributed to the article", async () => {
    const res = await post({
      bundle: { context, events: { ...bundle.events, article: { enabled: true, attach: true, fields: { title: "t", body: "" } } } },
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors.some((e: { where: string; event?: string }) => e.where === "body" && e.event === "article")).toBe(true);
  });

  test("a refused bundle is not stored", async () => {
    const before = (await (await fetch(`${base}/api/drafts`)).json()).drafts.length;
    await post({ bundle: { context: { ...context, audioUrl: "not-a-url" }, events: bundle.events } });
    const after = (await (await fetch(`${base}/api/drafts`)).json()).drafts.length;
    expect(after).toBe(before);
  });

  test("garbage is a 400, not a crash", async () => {
    const res = await fetch(`${base}/api/drafts`, {
      method: "POST",
      headers: { "x-nostr-cms-token": app.sessionToken },
      body: "not json",
    });
    expect(res.status).toBe(400);
  });
});

describe("it cannot be driven by another page", () => {
  test("a mutating request without the session token is refused", async () => {
    const res = await fetch(`${base}/api/drafts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bundle }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("missing_token");
  });

  test("a request carrying someone else's Origin is refused", async () => {
    const res = await fetch(`${base}/api/drafts`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-nostr-cms-token": app.sessionToken,
        origin: "https://evil.example",
      },
      body: JSON.stringify({ bundle }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("bad_origin");
  });

  test("the page carries a token that is not in the HTML of any other origin", async () => {
    const html = await (await fetch(base + "/")).text();
    expect(html).not.toContain("__SESSION_TOKEN__");
    expect(html).toContain(app.sessionToken);
  });
});

describe("pairing endpoint guards", () => {
  test("an account name that is not a safe folder name is refused without spawning amy", async () => {
    const res = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-nostr-cms-token": app.sessionToken },
      body: JSON.stringify({ account: "../../etc", seconds: 5 }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bad_account");
  });

  test("GET /api/pair is idle when nothing is happening", async () => {
    const state = await (await fetch(`${base}/api/pair`)).json();
    expect(state.status).toBe("idle");
  });
});

// T5 — drafts persist, and the server is the thing that decides validity.
//
// Acceptance check (V2 handoff): create a draft, reload it from the database, and a validator
// error renders next to its field. The last part is a payload assertion here (400 + errors
// keyed by field name), which is exactly what the form uses to place messages; the DOM side
// is plain rendering, not logic.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import type { Draft } from "../src/lane";

const dir = mkdtempSync(join(tmpdir(), "nostr-cms-test-"));
let app: ReturnType<typeof createApp>;
let base = "";

const good: Draft = {
  title: "Detroit Starter Pack",
  body: "Show notes for the fixture episode.",
  podcastGuid: "917393e3-1b1e-5cef-ace4-edaa54e1f810",
  itemGuid: "3b0d4a52-6c6c-5f0e-9f43-1f2b0c7d8e11",
  audioUrl: "https://hotwax.example/audio/ep20.mp3",
};

beforeAll(() => {
  // A fake feed: the real one lives on the network and tests should not depend on it.
  app = createApp({
    dbPath: join(dir, "test.db"),
    port: 0,
    feed: {
      title: "Hot Wax Club",
      podcastGuid: "29d75661-fc75-4897-bf1a-1f85008266fb",
      episodes: [{ title: "Detroit Starter Pack", guid: good.itemGuid, audioUrl: good.audioUrl }],
    },
  });
  base = app.server.url.origin;
});

afterAll(() => {
  app.close();
  // Windows keeps the WAL files locked for a moment after close; the temp dir is harmless.
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

async function post(body: unknown) {
  return fetch(`${base}/api/drafts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("the form is generated from the lane", () => {
  test("GET /api/lane returns fields and conventions", async () => {
    const lane = await (await fetch(`${base}/api/lane`)).json();
    expect(lane.id).toBe("podcast-episode");
    expect(lane.conventionsVersion).toBe(1);
    expect(lane.fields.map((f: { key: string }) => f.key)).toContain("podcastGuid");
  });

  test("GET /api/feed hands the form the real podcast guid", async () => {
    const feed = await (await fetch(`${base}/api/feed`)).json();
    expect(feed.podcastGuid).toBe("29d75661-fc75-4897-bf1a-1f85008266fb");
    expect(feed.episodes[0].guid).toBe(good.itemGuid);
  });

  test("GET / serves the page", async () => {
    const res = await fetch(base + "/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Save draft");
  });
});

describe("drafts persist", () => {
  test("POST saves, and GET by id reloads the same field values", async () => {
    const res = await post({ fields: good });
    expect(res.status).toBe(201);
    const { draft, preview } = await res.json();

    expect(draft.fields).toEqual(good);
    expect(draft.lane).toBe("podcast-episode");
    expect(draft.conventions).toBe(1);
    expect(preview.tags.some((t: string[]) => t[0] === "i")).toBe(true);

    // The tags also come back as English, which is what the compose screen shows.
    expect(Array.isArray(preview.summary)).toBe(true);
    expect(preview.summary.join(" | ")).toContain(`your podcast ${good.podcastGuid}`);
    expect(preview.summary.join(" | ")).toContain(`this episode ${good.itemGuid}`);
    expect(preview.summary.join(" | ")).toContain(good.audioUrl);

    const reloaded = await (await fetch(`${base}/api/drafts/${draft.id}`)).json();
    expect(reloaded.draft.fields).toEqual(good);
    expect(reloaded.draft.id).toBe(draft.id);
  });

  test("the same id updates rather than duplicating", async () => {
    const first = await (await post({ fields: good })).json();
    const second = await (
      await post({ id: first.draft.id, fields: { ...good, title: "Detroit, revised" } })
    ).json();

    expect(second.draft.id).toBe(first.draft.id);
    expect(second.draft.fields.title).toBe("Detroit, revised");
    expect(second.draft.created_at).toBe(first.draft.created_at);

    const list = await (await fetch(`${base}/api/drafts`)).json();
    expect(list.drafts.filter((d: { id: string }) => d.id === first.draft.id).length).toBe(1);
  });

  test("GET /api/drafts/:id/preview says what it would publish, in English", async () => {
    const { draft } = await (await post({ fields: good })).json();
    const res = await fetch(`${base}/api/drafts/${draft.id}/preview`);
    expect(res.status).toBe(200);
    const { preview } = await res.json();
    expect(preview.summary.join(" | ")).toContain(`your podcast ${good.podcastGuid}`);
    expect(preview.tags.some((t: string[]) => t[0] === "d")).toBe(true);
  });

  test("DELETE removes it", async () => {
    const { draft } = await (await post({ fields: good })).json();
    expect((await fetch(`${base}/api/drafts/${draft.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await fetch(`${base}/api/drafts/${draft.id}`)).status).toBe(404);
  });
});

describe("the server rejects bad drafts with per-field errors", () => {
  test("missing podcast GUID", async () => {
    const res = await post({ fields: { ...good, podcastGuid: "" } });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.errors.some((e: { where: string }) => e.where === "podcastGuid")).toBe(true);
  });

  test("the i-tag error is addressable even when the field-level one fires too", async () => {
    const res = await post({ fields: { ...good, podcastGuid: "" } });
    const body = await res.json();
    const wheres = body.errors.map((e: { where: string }) => e.where);
    expect(wheres).toContain("i");
  });

  test("a rejected draft is not stored", async () => {
    const before = (await (await fetch(`${base}/api/drafts`)).json()).drafts.length;
    await post({ fields: { ...good, audioUrl: "not-a-url" } });
    const after = (await (await fetch(`${base}/api/drafts`)).json()).drafts.length;
    expect(after).toBe(before);
  });

  test("garbage body is a 400, not a crash", async () => {
    const res = await fetch(`${base}/api/drafts`, { method: "POST", body: "not json" });
    expect(res.status).toBe(400);
  });
});

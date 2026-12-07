// T6 — publishing from the UI: sign, publish, and record what each relay said.
//
// The runner is injected, so these tests prove the wiring without signing or publishing
// anything. The real amy path is exercised by `bun run sign-draft` and `bun run publish-test`.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import type { AmyResult } from "../src/amyRunner";
import type { Runner } from "../src/publish";

const dir = mkdtempSync(join(tmpdir(), "nostr-cms-publish-"));
let app: ReturnType<typeof createApp>;
let base = "";
const calls: string[] = [];

const good = {
  title: "Detroit Starter Pack",
  body: "Show notes.",
  podcastGuid: "29d75661-fc75-4897-bf1a-1f85008266fb",
  itemGuid: "6dc7073f-16b3-4341-b10e-c90381413ab1",
  audioUrl: "https://serve.podhome.fm/episode/x/ep20.mp3",
};

function runnerReturning(publishResult: unknown): Runner {
  return async (opts): Promise<AmyResult> => {
    calls.push(opts.argv[0]!);
    if (opts.argv[0] === "event") {
      return {
        code: 0,
        stdout: "",
        stderr: "",
        json: {
          event: { id: "e".repeat(64), kind: 30023, tags: [["i", `podcast:guid:${good.podcastGuid}`]] },
          published: false,
        },
      };
    }
    return {
      code: 0,
      stdout: "",
      stderr: "",
      json: publishResult,
    };
  };
}

function postConfirm(): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ confirm: true }),
  };
}

async function saveDraft(fields: unknown): Promise<string> {
  const res = await fetch(`${base}/api/drafts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  return (await res.json()).draft.id;
}

beforeAll(() => {
  app = createApp({
    dbPath: join(dir, "test.db"),
    port: 0,
    account: "fixture-test",
    relays: ["wss://relay.primal.net/", "wss://nos.lol/"],
    feed: null,
    runner: runnerReturning({
      event_id: "e".repeat(64),
      published_to: ["wss://relay.primal.net/"],
      rejected_by: [{ relay: "wss://nos.lol/", reason: "disconnected before OK" }],
    }),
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

describe("publishing a draft", () => {
  test("signs then publishes, and reports each relay separately", async () => {
    calls.length = 0;
    const id = await saveDraft(good);
    const res = await fetch(`${base}/api/drafts/${id}/publish`, postConfirm());
    expect(res.status).toBe(201);

    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.published_to).toEqual(["wss://relay.primal.net/"]);
    expect(body.rejected_by).toEqual([{ relay: "wss://nos.lol/", reason: "disconnected before OK" }]);
    expect(body.event_id).toBe("e".repeat(64));

    // Exactly two amy calls: sign, then publish. Nothing else.
    expect(calls).toEqual(["event", "publish"]);
  });

  test("the publish is recorded against the draft", async () => {
    const id = await saveDraft(good);
    await fetch(`${base}/api/drafts/${id}/publish`, postConfirm());
    const { publishes } = await (await fetch(`${base}/api/drafts/${id}/publishes`)).json();
    expect(publishes.length).toBe(1);
    expect(publishes[0].published_to).toEqual(["wss://relay.primal.net/"]);
    expect(JSON.parse(publishes[0].event_json).id).toBe("e".repeat(64));
  });

  test("an unconfirmed publish is refused and nothing is signed", async () => {
    calls.length = 0;
    const id = await saveDraft(good);
    const res = await fetch(`${base}/api/drafts/${id}/publish`, { method: "POST" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("confirm_required");
    expect(calls).toEqual([]);
  });

  test("publishing a draft that does not exist is a 404", async () => {
    expect((await fetch(`${base}/api/drafts/nope/publish`, postConfirm())).status).toBe(404);
  });

  test("an invalid draft is refused before amy is called", async () => {
    calls.length = 0;
    // Save a valid draft, then blank a required field directly so validation must catch it.
    const id = await saveDraft(good);
    const broken = { ...good, podcastGuid: "" };
    // The API refuses to store a broken draft, so write it through the db handle we own.
    app.db.query(`UPDATE drafts SET fields = ?1 WHERE id = ?2`).run(JSON.stringify(broken), id);

    const res = await fetch(`${base}/api/drafts/${id}/publish`, postConfirm());
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.errors.some((e: { where: string }) => e.where === "i")).toBe(true);
    expect(calls).toEqual([]);
  });
});

describe("when every relay refuses", () => {
  test("reports the refusals and stores them", async () => {
    const failing = createApp({
      dbPath: join(dir, "failing.db"),
      port: 0,
      account: "fixture-test",
      relays: ["wss://relay.primal.net/", "wss://nos.lol/"],
      feed: null,
      runner: async (opts): Promise<AmyResult> => {
        if (opts.argv[0] === "event") {
          return {
            code: 0,
            stdout: "",
            stderr: "",
            json: { event: { id: "f".repeat(64), kind: 30023, tags: [] }, published: false },
          };
        }
        return {
          code: 1,
          stdout: "",
          stderr: "",
          json: {
            error: "rejected",
            detail: "every relay refused",
            published_to: [],
            rejected_by: [
              { relay: "wss://relay.primal.net/", reason: "pow: insufficient" },
              { relay: "wss://nos.lol/", reason: "blocked: spam" },
            ],
          },
        };
      },
    });

    try {
      const failingBase = failing.server.url.origin;
      const saved = await fetch(`${failingBase}/api/drafts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fields: good }),
      });
      const draftId = (await saved.json()).draft.id;

      const res = await fetch(`${failingBase}/api/drafts/${draftId}/publish`, postConfirm());
      expect(res.status).toBe(502);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.published_to).toEqual([]);
      expect(body.rejected_by.length).toBe(2);
      expect(body.errors[0].message).toContain("every relay refused");

      const { publishes } = await (await fetch(`${failingBase}/api/drafts/${draftId}/publishes`)).json();
      expect(publishes[0].rejected_by.length).toBe(2);
    } finally {
      failing.close();
    }
  });
});

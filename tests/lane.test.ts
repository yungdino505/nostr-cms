// T2 — the lane validator, and the guarantee that a bad draft never reaches amy.
//
// Acceptance check (V2 handoff): a fixture with a missing `i` tag never reaches the process.
// The runner is injected, so "never reaches" is a counted fact, not a promise.

import { describe, expect, test } from "bun:test";
import { podcastEpisode, prepare, validateDraft, type Draft } from "../src/lane";
import { signDraft, type Runner } from "../src/publish";
import type { AmyResult } from "../src/amyRunner";

const good: Draft = {
  title: "Detroit Starter Pack",
  body: "Show notes for episode 20.",
  podcastGuid: "917393e3-1b1e-5cef-ace4-edaa54e1f810",
  itemGuid: "3b0d4a52-6c6c-5f0e-9f43-1f2b0c7d8e11",
  audioUrl: "https://hotwax.example/audio/ep20.mp3",
};

/** Records every call, so a test can assert zero spawns. */
function spy(result: AmyResult): { runner: Runner; calls: unknown[] } {
  const calls: unknown[] = [];
  const runner: Runner = async (opts) => {
    calls.push(opts);
    return result;
  };
  return { runner, calls };
}

const signedOk: AmyResult = {
  code: 0,
  stdout: "",
  stderr: "",
  json: { event: { id: "f".repeat(64), kind: 30023, tags: [] }, published: false },
};

describe("good draft", () => {
  test("validates and renders both NIP-73 i tags", () => {
    const p = prepare(podcastEpisode, good, 30023);
    expect(p.errors).toEqual([]);
    const iTags = p.tags.filter((t) => t[0] === "i").map((t) => t[1]);
    expect(iTags).toContain(`podcast:guid:${good.podcastGuid}`);
    expect(iTags).toContain(`podcast:item:guid:${good.itemGuid}`);
    expect(p.tags.find((t) => t[0] === "d")?.[1]).toBe(`episode:${good.itemGuid}`);
  });

  test("signs through the runner", async () => {
    const { runner, calls } = spy(signedOk);
    const out = await signDraft({ lane: podcastEpisode, draft: good, account: "fixture-test" }, runner);
    expect(out.ok).toBe(true);
    expect(calls.length).toBe(1);
  });
});

describe("bad drafts never reach the process", () => {
  const cases: Array<[string, Draft, string]> = [
    ["blank podcast GUID", { ...good, podcastGuid: "" }, "podcastGuid"],
    ["missing audio URL", { ...good, audioUrl: "" }, "audioUrl"],
    ["GUID that is not a UUID", { ...good, podcastGuid: "my-podcast" }, "podcastGuid"],
    ["ftp audio URL", { ...good, audioUrl: "ftp://hotwax.example/ep20.mp3" }, "audioUrl"],
    ["empty body", { ...good, body: "  " }, "body"],
  ];

  for (const [name, draft, where] of cases) {
    test(name, async () => {
      const { runner, calls } = spy(signedOk);
      const out = await signDraft({ lane: podcastEpisode, draft, account: "fixture-test" }, runner);
      expect(out.ok).toBe(false);
      expect(out.errors.some((e) => e.where === where)).toBe(true);
      expect(calls.length).toBe(0);
    });
  }

  test("a draft that somehow renders without an i tag is caught at the tag layer", () => {
    // Force the field past the field-level check to prove the tag rule is independent.
    const sneaky = { ...good, podcastGuid: "00000000-0000-0000-0000-000000000000" };
    const fields = validateDraft(podcastEpisode, sneaky);
    expect(fields.ok).toBe(true);

    const p = prepare(podcastEpisode, { ...sneaky, podcastGuid: "" }, 30023);
    const iError = p.errors.find((e) => e.where === "i");
    expect(iError?.message).toContain("NIP-73");
  });

  test("a refused amy call is reported, not swallowed", async () => {
    const failed: AmyResult = {
      code: 1,
      stdout: "",
      stderr: "error: rejected: relay said no",
      json: { error: "rejected", detail: "relay said no" },
    };
    const { runner } = spy(failed);
    const out = await signDraft({ lane: podcastEpisode, draft: good, account: "fixture-test" }, runner);
    expect(out.ok).toBe(false);
    expect(out.errors[0]?.message).toContain("rejected");
  });

  test("a result that claims to have published is treated as a bug", async () => {
    const bad: AmyResult = { code: 0, stdout: "", stderr: "", json: { ...signedOk.json, published: true } };
    const { runner } = spy(bad);
    const out = await signDraft({ lane: podcastEpisode, draft: good, account: "fixture-test" }, runner);
    expect(out.ok).toBe(false);
    expect(out.errors[0]?.message).toContain("published=true");
  });
});

describe("the lane stays data", () => {
  test("kind 1 carries no d tag, kind 30023 does", () => {
    const note = prepare(podcastEpisode, good, 1).tags;
    const article = prepare(podcastEpisode, good, 30023).tags;
    expect(note.some((t) => t[0] === "d")).toBe(false);
    expect(article.some((t) => t[0] === "d")).toBe(true);
  });

  test("podcast tags are present for both kinds — a comment must land either way", () => {
    for (const kind of [1, 30023]) {
      const tags = prepare(podcastEpisode, good, kind).tags;
      expect(tags.filter((t) => t[0] === "i").length).toBe(2);
    }
  });
});

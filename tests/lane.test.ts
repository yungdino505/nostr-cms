// The lane answers three questions: is this bundle valid, what exactly would be signed, and in
// what order. The last one matters because a note can only reference the article once the
// article's address exists.

import { describe, expect, test } from "bun:test";
import { podcastEpisode, prepareBundle, addressOf, type BundleDraft } from "../src/lane";

const HEX = "c8d4cb64dfbfacda6a4551703c560b71e370099f798397406c8e3246f4bf6c4d";

const context = {
  podcastGuid: "29d75661-fc75-4897-bf1a-1f85008266fb",
  itemGuid: "6dc7073f-16b3-4341-b10e-c90381413ab1",
  audioUrl: "https://serve.podhome.fm/episode/x/ep20.mp3",
};

function bundle(overrides: Partial<BundleDraft["events"]> = {}): BundleDraft {
  return {
    context,
    events: {
      article: { enabled: true, attach: true, fields: { title: "Detroit Starter Pack", body: "Bonus notes." } },
      note: { enabled: true, attach: true, fields: { body: "New episode is up." } },
      ...overrides,
    },
  };
}

describe("a complete bundle", () => {
  test("validates, and both events carry the two episode ids", () => {
    const b = prepareBundle(podcastEpisode, bundle(), HEX);
    expect(b.errors).toEqual([]);
    expect(b.ok).toBe(true);
    for (const event of b.events) {
      const iTags = event.tags.filter((t) => t[0] === "i").map((t) => t[1]);
      expect(iTags).toContain(`podcast:guid:${context.podcastGuid}`);
      expect(iTags).toContain(`podcast:item:guid:${context.itemGuid}`);
    }
  });

  test("the article is built before the note", () => {
    const b = prepareBundle(podcastEpisode, bundle(), HEX);
    expect(b.events.map((e) => e.id)).toEqual(["article", "note"]);
  });

  test("the note can carry the article's address, which only exists after the article", () => {
    const b = prepareBundle(
      podcastEpisode,
      bundle({ note: { enabled: true, attach: true, reference: true, fields: { body: "New episode, with notes." } } }),
      HEX,
    );
    expect(b.ok).toBe(true);
    const note = b.events.find((e) => e.id === "note")!;
    const address = addressOf(30023, HEX, `episode:${context.itemGuid}`);
    expect(note.tags.find((t) => t[0] === "a")?.[1]).toBe(address);
    expect(note.summary.join(" | ")).toContain("links to the article");
  });

  test("asking for the address when the article is excluded is an error, not a missing tag", () => {
    const b = prepareBundle(
      podcastEpisode,
      bundle({
        article: { enabled: false, attach: true, fields: { title: "x", body: "y" } },
        note: { enabled: true, attach: true, reference: true, fields: { body: "hello" } },
      }),
      HEX,
    );
    expect(b.ok).toBe(false);
    expect(b.errors.some((e) => e.where === "a")).toBe(true);
  });
});

describe("the attachment switch", () => {
  test("off means no i tags, and the preview says so", () => {
    const b = prepareBundle(
      podcastEpisode,
      bundle({ note: { enabled: true, attach: false, fields: { body: "an aside, nothing to do with the show" } } }),
      HEX,
    );
    const note = b.events.find((e) => e.id === "note")!;
    expect(note.tags.some((t) => t[0] === "i")).toBe(false);
    expect(note.summary.join(" | ")).toContain("not attached to the show");
    // The article is still attached, so the bundle as a whole is valid.
    expect(b.ok).toBe(true);
  });

  test("an attached event missing the episode ids is refused", () => {
    const b = prepareBundle(
      podcastEpisode,
      { context: { ...context, itemGuid: "" }, events: bundle().events },
      HEX,
    );
    expect(b.ok).toBe(false);
    expect(b.errors.some((e) => e.where === "itemGuid")).toBe(true);
  });
});

describe("choosing nothing", () => {
  test("a bundle with no events included says so", () => {
    const b = prepareBundle(
      podcastEpisode,
      bundle({
        article: { enabled: false, attach: true, fields: { title: "", body: "" } },
        note: { enabled: false, attach: true, fields: { body: "" } },
      }),
      HEX,
    );
    expect(b.ok).toBe(false);
    expect(b.empty).toBe(true);
    expect(b.errors[0]?.message).toContain("tick at least one event");
  });
});

describe("per-event validation", () => {
  test("a bad article body is reported against the article, not the bundle", () => {
    const b = prepareBundle(
      podcastEpisode,
      bundle({ article: { enabled: true, attach: true, fields: { title: "t", body: "  " } } }),
      HEX,
    );
    expect(b.ok).toBe(false);
    const err = b.errors.find((e) => e.where === "body")!;
    expect(err.event).toBe("article");
  });

  test("a non-UUID episode id is caught once, at the context level", () => {
    const b = prepareBundle(podcastEpisode, { context: { ...context, itemGuid: "not-a-uuid" }, events: bundle().events }, HEX);
    expect(b.ok).toBe(false);
    expect(b.errors.filter((e) => e.where === "itemGuid").length).toBe(1);
  });
});

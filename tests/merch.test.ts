// The NIP-99 listing lane: what a marketplace needs, and what it silently drops.

import { describe, expect, test } from "bun:test";
import { merchListing, prepareBundle, type BundleDraft } from "../src/lane";

const HEX = "c8d4cb64dfbfacda6a4551703c560b71e370099f798397406c8e3246f4bf6c4d";

function listing(overrides: Partial<Record<string, string>> = {}, toggles = {}): BundleDraft {
  return {
    context: {},
    events: {
      listing: {
        enabled: true,
        attach: false,
        toggles,
        fields: {
          title: "Hot Wax Club chair",
          slug: "hot-wax-chair",
          body: "A folding chair, Bitcoin only.",
          images: "https://hotwax.club/a.jpg\nhttps://hotwax.club/b.jpg",
          price: "25",
          currency: "USD",
          categories: "apparel\nmusic",
          status: "active",
          ...overrides,
        },
      },
    },
  };
}

describe("a valid listing", () => {
  test("emits the tags NIP-99 asks for", () => {
    const b = prepareBundle(merchListing, listing(), HEX);
    expect(b.errors).toEqual([]);
    const tags = b.events[0]!.tags;
    const get = (k: string) => tags.filter((t) => t[0] === k).map((t) => t[1]);

    expect(get("d")).toEqual(["hot-wax-chair"]);
    expect(get("title")).toEqual(["Hot Wax Club chair"]);
    expect(tags.find((t) => t[0] === "price")).toEqual(["price", "25", "USD"]);
    expect(get("image").length).toBe(2);
    expect(get("t")).toEqual(["apparel", "music"]);
    expect(get("status")).toEqual(["active"]);
  });

  test("two images become two tags, not one long one", () => {
    const b = prepareBundle(merchListing, listing(), HEX);
    expect(b.events[0]!.tags.filter((t) => t[0] === "image").map((t) => t[1])).toEqual([
      "https://hotwax.club/a.jpg",
      "https://hotwax.club/b.jpg",
    ]);
  });

  test("the shopstr category only appears when the switch is on", () => {
    const off = prepareBundle(merchListing, listing(), HEX).events[0]!.tags;
    expect(off.some((t) => t[0] === "t" && t[1] === "shopstr")).toBe(false);

    const on = prepareBundle(merchListing, listing({}, { shopstr: true }), HEX).events[0]!.tags;
    expect(on.some((t) => t[0] === "t" && t[1] === "shopstr")).toBe(true);
    // and it does not replace the owner's own categories
    expect(on.filter((t) => t[0] === "t" && t[1] !== "shopstr").length).toBe(2);
  });

  test("status is optional", () => {
    const b = prepareBundle(merchListing, listing({ status: "" }), HEX);
    expect(b.ok).toBe(true);
    expect(b.events[0]!.tags.some((t) => t[0] === "status")).toBe(false);
  });
});

describe("what a marketplace would quietly drop", () => {
  const cases: Array<[string, Partial<Record<string, string>>, string]> = [
    ["no image", { images: "" }, "images"],
    ["image without a scheme", { images: "hotwax.club/a.jpg" }, "images"],
    ["price with a currency symbol", { price: "$25" }, "price"],
    ["zero price", { price: "0" }, "price"],
    ["currency that is a word", { currency: "dollars" }, "currency"],
    ["no listing id", { slug: "" }, "slug"],
    ["no title", { title: " " }, "title"],
  ];

  for (const [name, overrides, where] of cases) {
    test(name, () => {
      const b = prepareBundle(merchListing, listing(overrides), HEX);
      expect(b.ok).toBe(false);
      expect(b.errors.some((e) => e.where === where)).toBe(true);
    });
  }
});

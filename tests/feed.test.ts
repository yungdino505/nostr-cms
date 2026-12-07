// The feed parser, checked against a small fixture rather than the network.

import { describe, expect, test } from "bun:test";
import { parseFeed } from "../src/feed";

const xml = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title><![CDATA[Hot Wax Club]]></title>
    <link>https://fountain.fm/show/CO1lxw2tnqYM8e06mJpJ</link>
    <podcast:guid>29d75661-fc75-4897-bf1a-1f85008266fb</podcast:guid>
    <item>
      <title>Detroit Starter Pack</title>
      <guid isPermaLink="false">6dc7073f-16b3-4341-b10e-c90381413ab1</guid>
      <pubDate>Wed, 11 Nov 2026 10:42:05 +0000</pubDate>
      <enclosure url="https://serve.podhome.fm/episode/x/ep20.mp3" length="36674036" type="audio/mpeg" />
      <itunes:duration>00:25:28</itunes:duration>
    </item>
    <item>
      <title>No enclosure, skipped</title>
      <guid>11111111-2222-3333-4444-555555555555</guid>
    </item>
  </channel>
</rss>`;

describe("parseFeed", () => {
  test("reads the channel guid and title", () => {
    const feed = parseFeed(xml);
    expect(feed.title).toBe("Hot Wax Club");
    expect(feed.podcastGuid).toBe("29d75661-fc75-4897-bf1a-1f85008266fb");
    expect(feed.link).toContain("fountain.fm");
  });

  test("reads items with an enclosure, and skips ones without", () => {
    const feed = parseFeed(xml);
    expect(feed.episodes.length).toBe(1);
    const ep = feed.episodes[0]!;
    expect(ep.title).toBe("Detroit Starter Pack");
    expect(ep.guid).toBe("6dc7073f-16b3-4341-b10e-c90381413ab1");
    expect(ep.audioUrl).toEndWith("ep20.mp3");
    expect(ep.sizeBytes).toBe(36674036);
    expect(ep.duration).toBe("00:25:28");
  });

  test("never invents a guid", () => {
    const feed = parseFeed(xml);
    expect(feed.episodes.every((e) => e.guid.length > 0)).toBe(true);
  });
});

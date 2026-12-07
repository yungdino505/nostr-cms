// The local server. Bound to 127.0.0.1 on purpose (V2 decision 1): no ports, no TLS, no
// daemon reachable from anywhere but this machine.
//
// Routes:
//   GET  /                 the compose form (plain HTML, no build step)
//   GET  /api/lane         the lane, so the form is generated from data rather than copied
//   GET  /api/drafts       recent drafts
//   POST /api/drafts       validate + save; 400 with per-field errors when invalid
//   GET  /api/drafts/:id   one draft
//   DEL  /api/drafts/:id   remove one draft
//
// The route that signs and publishes arrives in T6; nothing here knows about amy.

import { podcastEpisode, prepare, type Draft } from "./lane";
import { config, identities, type Identity } from "./config";
import { relaysFor, resolveRelays } from "./relays";
import { publishDraft } from "./publish";
import type { Runner } from "./publish";
import { fetchFeed, type Feed } from "./feed";
import {
  deleteDraft,
  getDraft,
  listDrafts,
  listPublishes,
  openDb,
  saveDraft,
  savePublish,
  type Db,
} from "./db";

const LANE = podcastEpisode;
const KIND = 30023; // the long-form companion; kind 1 arrives with the publish flow

export interface AppOptions {
  dbPath?: string;
  port?: number;
  /** Injected in tests so nothing reaches the network. */
  feed?: Feed | null;
  /** Injected in tests so nothing is signed or published for real. */
  runner?: Runner;
  /** Signing account. Defaults to the fixture account until a bunker is paired (T4). */
  account?: string;
  relays?: string[];
  /** Who can publish. Defaults to `config.identities`. */
  identities?: Identity[];
}

export function createApp(options: AppOptions = {}) {
  const db: Db = openDb(options.dbPath ?? "out/nostr-cms.db");

  const server = Bun.serve({
    port: options.port ?? 8787,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;

      if (req.method === "GET" && (path === "/" || path === "/index.html")) {
        return new Response(Bun.file(new URL("../public/index.html", import.meta.url)), {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }

      if (req.method === "GET" && path === "/theme.css") {
        return new Response(Bun.file(new URL("../public/theme.css", import.meta.url)), {
          headers: { "content-type": "text/css; charset=utf-8" },
        });
      }

      if (req.method === "GET" && path === "/api/identities") {
        const list = options.identities ?? identities;
        const out = [];
        for (const identity of list) {
          const relays = options.relays
            ? { write: [...options.relays], read: [], unknown: false }
            : await relaysFor(identity.npub, options.runner);
          out.push({
            id: identity.id,
            name: identity.name,
            npub: identity.npub,
            account: identity.account,
            note: identity.note,
            relays: resolveRelays(relays, config.relays),
            relaysFromPubkey: !relays.unknown,
          });
        }
        return json({ identities: out });
      }

      if (req.method === "GET" && path === "/api/feed") {
        const feed = options.feed !== undefined ? options.feed : await loadFeed();
        return feed
          ? json({
              title: feed.title,
              podcastGuid: feed.podcastGuid,
              episodes: feed.episodes.map((e) => ({ title: e.title, guid: e.guid, audioUrl: e.audioUrl })),
            })
          : json({ error: "feed_unavailable" }, 502);
      }

      if (req.method === "GET" && path === "/api/lane") {
        return json({
          id: LANE.id,
          title: LANE.title,
          conventionsVersion: LANE.conventionsVersion,
          kinds: LANE.kinds,
          fields: LANE.fields,
          tags: LANE.tags,
          feedUrl: config.feedUrl,
          relays: config.relays,
        });
      }

      if (path === "/api/drafts") {
        if (req.method === "GET") return json({ drafts: listDrafts(db) });

        if (req.method === "POST") {
          let body: { id?: string; fields?: Draft };
          try {
            body = (await req.json()) as { id?: string; fields?: Draft };
          } catch {
            return json({ ok: false, errors: [{ where: "body", message: "expected JSON" }] }, 400);
          }

          const fields = body.fields ?? {};
          const checked = prepare(LANE, fields, KIND);
          if (!checked.ok) return json({ ok: false, errors: checked.errors }, 400);

          const row = saveDraft(db, {
            id: body.id,
            lane: LANE.id,
            conventions: LANE.conventionsVersion,
            fields,
          });
          return json(
            { ok: true, draft: row, preview: { kind: KIND, summary: checked.summary, tags: checked.tags } },
            201,
          );
        }
      }

      const previewMatch = path.match(/^\/api\/drafts\/([\w-]+)\/preview$/);
      if (previewMatch && req.method === "GET") {
        const row = getDraft(db, previewMatch[1]!);
        if (!row) return json({ error: "not_found" }, 404);
        const checked = prepare(LANE, row.fields, KIND);
        return json({ ok: checked.ok, errors: checked.errors, preview: { kind: KIND, summary: checked.summary, tags: checked.tags } });
      }

      const publishMatch = path.match(/^\/api\/drafts\/([\w-]+)\/publish$/);
      if (publishMatch && req.method === "POST") {
        const row = getDraft(db, publishMatch[1]!);
        if (!row) return json({ error: "not_found" }, 404);

        // Publishing is irreversible, so it must be asked for explicitly rather than by a
        // stray request that happens to hit the right URL (V2 decision 8).
        let confirm = false;
        let identityId: string | undefined;
        try {
          const body = (await req.json()) as { confirm?: boolean; identity?: string } | null;
          confirm = body?.confirm === true;
          identityId = body?.identity;
        } catch {
          confirm = false;
        }
        if (!confirm) {
          return json(
            {
              ok: false,
              error: "confirm_required",
              errors: [
                {
                  where: "confirm",
                  message:
                    "publishing must be confirmed: POST {\"confirm\": true}. A signed event on a public relay cannot be unpublished.",
                },
              ],
            },
            400,
          );
        }

        const list = options.identities ?? identities;
        const identity =
          list.find((i) => i.id === identityId) ??
          list.find((i) => i.account === (options.account ?? config.fixtureAccount)) ??
          list[0]!;

        // Where this npub actually publishes, not where we feel like sending it.
        const relays = options.relays
          ? [...options.relays]
          : resolveRelays(await relaysFor(identity.npub, options.runner), config.relays);

        const outcome = await publishDraft(
          {
            lane: LANE,
            draft: row.fields,
            account: identity.account,
            relays,
            flags: identity.account === config.fixtureAccount ? ["--secret-backend", "plaintext"] : undefined,
          },
          options.runner,
        );

        if (outcome.event) {
          savePublish(db, {
            event_id: outcome.event.id,
            draft_id: row.id,
            kind: outcome.event.kind,
            published_to: outcome.published_to ?? [],
            rejected_by: outcome.rejected_by ?? [],
            eventJson: JSON.stringify(outcome.event),
          });
        }

        return json(
          {
            ok: outcome.ok,
            errors: outcome.errors,
            identity: { id: identity.id, name: identity.name, npub: identity.npub },
            relays,
            event_id: outcome.event?.id,
            published_to: outcome.published_to ?? [],
            rejected_by: outcome.rejected_by ?? [],
          },
          outcome.ok ? 201 : 502,
        );
      }

      const publishesMatch = path.match(/^\/api\/drafts\/([\w-]+)\/publishes$/);
      if (publishesMatch && req.method === "GET") {
        return json({ publishes: listPublishes(db, publishesMatch[1]!) });
      }

      const match = path.match(/^\/api\/drafts\/([\w-]+)$/);
      if (match) {
        const id = match[1]!;
        if (req.method === "GET") {
          const row = getDraft(db, id);
          return row ? json({ draft: row }) : json({ error: "not_found" }, 404);
        }
        if (req.method === "DELETE") {
          return deleteDraft(db, id) ? json({ ok: true }) : json({ error: "not_found" }, 404);
        }
      }

      return json({ error: "not_found" }, 404);
    },
  });

  return {
    server,
    db,
    lane: LANE,
    close: () => {
      server.stop(true);
      db.close();
    },
  };
}

/** Cached: the feed changes when an episode drops, not per keystroke. */
let feedCache: { at: number; feed: Feed | null } | null = null;

async function loadFeed(): Promise<Feed | null> {
  if (feedCache && Date.now() - feedCache.at < 10 * 60 * 1000) return feedCache.feed;
  try {
    const feed = await fetchFeed(config.feedUrl);
    feedCache = { at: Date.now(), feed };
    return feed;
  } catch {
    feedCache = { at: Date.now(), feed: null };
    return null;
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

if (import.meta.main) {
  const app = createApp({ dbPath: process.env.NOSTR_CMS_DB ?? "out/nostr-cms.db" });
  console.log(`nostr-cms on ${app.server.url}  (db: ${process.env.NOSTR_CMS_DB ?? "out/nostr-cms.db"})`);
}

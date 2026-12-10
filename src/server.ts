// The local server. Bound to 127.0.0.1 on purpose (V2 decision 1): no ports, no TLS, no
// daemon reachable from anywhere but this machine.
//
// Routes:
//   GET  /                        the compose form (plain HTML, no build step)
//   GET  /theme.css               the skin
//   GET  /api/lane                the lane: episode facts + the events a bundle can contain
//   GET  /api/feed                the show's real GUIDs, so nothing is retyped
//   GET  /api/identities          who can publish, and where each npub actually publishes
//   GET  /api/drafts              recent bundles
//   POST /api/drafts              validate + save a bundle; 400 with per-event errors
//   GET  /api/drafts/:id          one bundle
//   DEL  /api/drafts/:id          remove one bundle
//   POST /api/preview             validate a bundle without saving; per-event tags in English
//   GET  /api/drafts/:id/preview  the same, for a saved bundle
//   POST /api/drafts/:id/publish  sign + publish every included event (needs {"confirm":true})
//   GET  /api/drafts/:id/publishes  what actually went out

import indexHtml from "../public/index.html" with { type: "text" };
import themeCss from "../public/theme.css" with { type: "text" };
import { prepareBundle, type BundleDraft } from "./lane";
import { laneFor, lanes } from "./config";
import {
  accountName,
  loadSettings,
  saveSettings,
  setupState,
  upsertIdentity,
  type Identity,
} from "./settings";
import { relaysFor, resolveRelays } from "./relays";
import { pubkeyHexFor } from "./identity";
import { publishBundle } from "./publish";
import type { Runner } from "./publish";
import { fetchFeed, type Feed } from "./feed";
import { resolveInput, searchDirectory } from "./discover";
import { amyStatus, databasePath, dataDir } from "./paths";
import { cancelPairing, pairingQr, pairingState, startPairing } from "./pairing";
import { AMY_VERSION } from "./amyRunner";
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

// The lane is chosen per draft, not per process.
const DEFAULT_LANE = lanes[0]!.id;

export interface AppOptions {
  dbPath?: string;
  port?: number;
  /** Injected in tests so nothing reaches the network. */
  feed?: Feed | null;
  /** Injected in tests so nothing is signed or published for real. */
  runner?: Runner;
  /** Default signing account, before an identity is chosen. */
  account?: string;
  /** Fixed relay set, overriding the NIP-65 lookup. */
  relays?: string[];
  identities?: Identity[];
}

/**
 * A token minted per process and embedded in the page. Mutating routes require it, which is
 * what stops a web page the owner happens to have open from driving this server: it can send a
 * request to 127.0.0.1, but it cannot read this token.
 */
const SESSION_TOKEN = crypto.randomUUID();

/** Requests must be addressed to us by name, so DNS rebinding cannot reach the server. */
function hostAllowed(host: string | null): boolean {
  if (!host) return false;
  const bare = host.toLowerCase().split(":")[0];
  return bare === "127.0.0.1" || bare === "localhost" || bare === "[::1]";
}

function originAllowed(origin: string | null, host: string | null): boolean {
  if (!origin) return true; // curl and the app's own fetches send none in some cases
  try {
    const url = new URL(origin);
    return hostAllowed(url.host) && (!host || url.host === host);
  } catch {
    return false;
  }
}

export function createApp(options: AppOptions = {}) {
  const db: Db = openDb(options.dbPath ?? databasePath());

  async function resolveIdentity(id?: string): Promise<Identity | undefined> {
    if (identityList().length === 0) return undefined;
    return (
      identityList().find((i) => i.id === id) ??
      identityList().find((i) => i.account === (options.account ?? loadSettings().identities[0]?.account)) ??
      identityList()[0]!
    );
  }

  function identityList(): Identity[] {
    return options.identities ?? loadSettings().identities;
  }

  function fallbackRelays(): string[] {
    return options.relays ?? loadSettings().relays;
  }

  async function relaySetFor(identity: Identity): Promise<{ relays: string[]; fromPubkey: boolean }> {
    if (options.relays) return { relays: [...options.relays], fromPubkey: false };
    const list = await relaysFor(identity.npub, options.runner);
    return { relays: resolveRelays(list, fallbackRelays()), fromPubkey: !list.unknown };
  }

  const server = Bun.serve({
    port: options.port ?? 8787,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;

      if (!hostAllowed(req.headers.get("host"))) {
        return json({ error: "bad_host" }, 421);
      }
      if (!originAllowed(req.headers.get("origin"), req.headers.get("host"))) {
        return json({ error: "bad_origin" }, 403);
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        const token = req.headers.get("x-nostr-cms-token");
        if (token !== SESSION_TOKEN) return json({ error: "missing_token" }, 403);
      }

      if (req.method === "GET" && (path === "/" || path === "/index.html")) {
        return new Response(indexHtml.replace("__SESSION_TOKEN__", SESSION_TOKEN), {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }

      if (req.method === "GET" && path === "/theme.css") {
        return new Response(themeCss, { headers: { "content-type": "text/css; charset=utf-8" } });
      }

      if (path === "/api/pair") {
        if (req.method === "GET") {
          const state = pairingState();
          // A completed pairing is an identity: write it down once, when it lands.
          if (state.status === "paired" && state.npub && !loadSettings().identities.some((i) => i.npub === state.npub)) {
            const settings = loadSettings();
            const name =
              (settings.identityName ?? "").trim() ||
              (settings.identities.length === 0 ? "My account" : `Account ${settings.identities.length + 1}`);
            upsertIdentity({
              id: accountName(name, state.npub),
              name,
              npub: state.npub,
              account: state.account,
            });
            saveSettings({ identityName: undefined });
          }
          return json(state);
        }

        if (req.method === "POST") {
          const body =
            (await readJson<{ account?: string; name?: string; seconds?: number; trusted?: boolean }>(req)) ?? {};
          const account = body.account ?? loadSettings().identities[0]?.account ?? "default";
          if (!/^[a-zA-Z0-9_-]{1,64}$/.test(account)) {
            return json({ error: "bad_account", detail: "account names are letters, digits, - and _" }, 400);
          }
          const state = await startPairing(
            {
              account,
              name: body.name ?? "Hot Wax CMS",
              seconds: body.seconds ?? 300,
              trusted: body.trusted === true,
              kinds: [...new Set((options.lanes ?? lanes).flatMap((l) => l.events.map((e) => e.kind)))],
            },
            options.runner,
          );
          return json(state, 202);
        }

        if (req.method === "DELETE") {
          cancelPairing();
          return json({ status: "idle" });
        }
      }

      if (req.method === "GET" && path === "/api/pair/qr") {
        const svg = await pairingQr();
        if (!svg) return json({ error: "no_offer" }, 404);
        return new Response(svg, { headers: { "content-type": "image/svg+xml; charset=utf-8" } });
      }

      if (req.method === "GET" && path === "/api/health") {
        const amy = amyStatus(AMY_VERSION);
        return json({
          // False means every publish and every relay lookup will fail with a clear reason.
          amyUsable: amy.present,
          amy: {
            version: AMY_VERSION,
            // "path" means the user installed amy themselves and we are using theirs.
            source: amy.mode,
            location: amy.location,
            present: amy.present,
          },
          dataDir: dataDir(),
          database: databasePath(),
        });
      }

      if (req.method === "GET" && path === "/api/setup") {
        const settings = loadSettings();
        const state = setupState(settings);
        let show: { title: string; episodes: number; podcastGuid: string } | null = null;
        if (settings.feedUrl) {
          const feed = options.feed !== undefined ? options.feed : await loadFeed(settings.feedUrl);
          if (feed) show = { title: feed.title, episodes: feed.episodes.length, podcastGuid: feed.podcastGuid };
        }
        return json({
          ...state,
          feedUrl: settings.feedUrl,
          feedSkipped: settings.feedSkipped === true,
          identityName: settings.identityName ?? "",
          show,
          identities: settings.identities.map((i) => ({ id: i.id, name: i.name, npub: i.npub })),
        });
      }

      if (path === "/api/setup/resolve" && req.method === "POST") {
        const body = (await readJson<{ input?: string }>(req)) ?? {};
        const result = await resolveInput(body.input ?? "");
        if (!result.ok) {
          return json({ ok: false, errors: [{ where: "feed", message: result.reason }] }, 400);
        }
        saveSettings({ feedUrl: result.found.feedUrl, feedSkipped: false });
        feedCache = { at: Date.now(), feed: result.found.feed };
        return json({
          ok: true,
          via: result.found.via,
          feedUrl: result.found.feedUrl,
          show: {
            title: result.found.feed.title,
            episodes: result.found.feed.episodes.length,
            podcastGuid: result.found.feed.podcastGuid,
          },
        });
      }

      if (path === "/api/setup/search" && req.method === "POST") {
        const body = (await readJson<{ term?: string }>(req)) ?? {};
        const term = (body.term ?? "").trim();
        if (term.length < 3) {
          return json({ ok: false, errors: [{ where: "search", message: "Type at least three characters" }] }, 400);
        }
        try {
          const hits = await searchDirectory(term);
          return json({ ok: true, hits, note: "That search went to Apple's podcast directory." });
        } catch (err) {
          return json({ ok: false, errors: [{ where: "search", message: String(err) }] }, 502);
        }
      }

      if (path === "/api/setup/feed" && req.method === "POST") {
        const body = (await readJson<{ url?: string; skip?: boolean }>(req)) ?? {};
        if (body.skip === true) {
          saveSettings({ feedSkipped: true, feedUrl: undefined });
          return json({ ok: true, skipped: true });
        }
        const url = body.url?.trim();
        if (!url || !/^https?:\/\//i.test(url)) {
          return json({ ok: false, error: "bad_url", errors: [{ where: "feed", message: "That needs to be an http(s) RSS URL" }] }, 400);
        }
        // Prove it before saving: a feed that does not parse is worse than no feed.
        let feed;
        try {
          feed = await (options.feed !== undefined ? Promise.resolve(options.feed) : fetchFeed(url));
        } catch (err) {
          feed = null;
        }
        if (!feed || !feed.podcastGuid) {
          return json(
            { ok: false, error: "feed_unreadable", errors: [{ where: "feed", message: "Could not read that feed, or it has no podcast:guid tag" }] },
            400,
          );
        }
        saveSettings({ feedUrl: url, feedSkipped: false });
        feedCache = { at: Date.now(), feed };
        return json({ ok: true, show: { title: feed.title, episodes: feed.episodes.length, podcastGuid: feed.podcastGuid } });
      }

      if (path === "/api/setup/name" && req.method === "POST") {
        const body = (await readJson<{ name?: string }>(req)) ?? {};
        const name = (body.name ?? "").trim().slice(0, 60);
        if (!name) return json({ ok: false, error: "bad_name" }, 400);
        saveSettings({ identityName: name });
        return json({ ok: true, name });
      }

      if (req.method === "GET" && path === "/api/identities") {
        const out = [];
        for (const identity of identityList()) {
          let relays: string[] = fallbackRelays();
          let fromPubkey = false;
          let unavailable: string | undefined;
          try {
            const resolved = await relaySetFor(identity);
            relays = resolved.relays;
            fromPubkey = resolved.fromPubkey;
          } catch (err) {
            // Almost always "amy is not installed yet". Say so instead of a stack trace.
            unavailable = String((err as Error)?.message ?? err);
          }
          out.push({
            id: identity.id,
            name: identity.name,
            npub: identity.npub,
            account: identity.account,
            note: identity.note,
            relays,
            relaysFromPubkey: fromPubkey,
            unavailable,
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
              episodes: feed.episodes.map((e) => ({
                title: e.title,
                guid: e.guid,
                audioUrl: e.audioUrl,
                duration: e.duration,
                published: e.published,
              })),
            })
          : json({ error: "feed_unavailable" }, 502);
      }

      if (req.method === "GET" && path === "/api/lanes") {
        return json({
          lanes: lanes.map((l) => ({
            id: l.id,
            title: l.title,
            conventionsVersion: l.conventionsVersion,
            // Only a lane that *requires* episode facts needs a feed. Merch lists the same
            // field as optional (for attaching a listing to an episode), so it does not.
            needsFeed: l.context.some((f) => f.key === "podcastGuid" && f.required),
            events: l.events.map((e) => ({ id: e.id, kind: e.kind, label: e.label })),
          })),
          default: DEFAULT_LANE,
        });
      }

      if (req.method === "GET" && path === "/api/lane") {
        const lane = laneFor(url.searchParams.get("lane") ?? DEFAULT_LANE);
        return json({
          id: lane.id,
          title: lane.title,
          conventionsVersion: lane.conventionsVersion,
          context: lane.context,
          events: lane.events,
          feedUrl: loadSettings().feedUrl,
          relays: fallbackRelays(),
        });
      }

      if (path === "/api/preview" && req.method === "POST") {
        const body = await readJson<{ bundle?: BundleDraft; identity?: string }>(req);
        if (!body?.bundle) return json({ ok: false, errors: [{ where: "bundle", message: "expected a bundle" }] }, 400);
        const identity = await resolveIdentity(body.identity);
        if (!identity) return json(noIdentity(), 409);
        let hex = "";
        try {
          hex = await pubkeyHexFor(identity.npub, options.runner);
        } catch (err) {
          return json({ ok: false, errors: [{ where: "identity", message: String(err) }] }, 502);
        }
        const prepared = prepareBundle(laneFor(body.lane ?? DEFAULT_LANE), body.bundle, hex);
        return json({
          ok: prepared.ok,
          errors: prepared.errors,
          events: prepared.events.map((e) => ({ id: e.id, kind: e.kind, label: e.label, enabled: e.enabled, attach: e.attach, summary: e.summary, tags: e.tags })),
        });
      }

      if (path === "/api/drafts") {
        if (req.method === "GET") return json({ drafts: listDrafts(db) });

        if (req.method === "POST") {
          const body = await readJson<{ id?: string; lane?: string; bundle?: BundleDraft; identity?: string }>(req);
          if (!body?.bundle) return json({ ok: false, errors: [{ where: "bundle", message: "expected a bundle" }] }, 400);

          const identity = await resolveIdentity(body.identity);
          if (!identity) return json(noIdentity(), 409);
          let hex = "";
          try {
            hex = await pubkeyHexFor(identity.npub, options.runner);
          } catch (err) {
            return json({ ok: false, errors: [{ where: "identity", message: String(err) }] }, 502);
          }

          const lane = laneFor(body.lane ?? DEFAULT_LANE);
          const prepared = prepareBundle(lane, body.bundle, hex);
          if (!prepared.ok) return json({ ok: false, errors: prepared.errors }, 400);

          const row = saveDraft(db, {
            id: body.id,
            lane: lane.id,
            conventions: lane.conventionsVersion,
            fields: body.bundle as unknown as Record<string, unknown>,
          });
          return json({
            ok: true,
            draft: row,
            preview: prepared.events.map((e) => ({ id: e.id, kind: e.kind, summary: e.summary, tags: e.tags })),
          }, 201);
        }
      }

      const previewMatch = path.match(/^\/api\/drafts\/([\w-]+)\/preview$/);
      if (previewMatch && req.method === "GET") {
        const row = getDraft(db, previewMatch[1]!);
        if (!row) return json({ error: "not_found" }, 404);
        const identity = await resolveIdentity();
        let hex = "";
        try {
          hex = identity ? await pubkeyHexFor(identity.npub, options.runner) : "";
        } catch {
          hex = "";
        }
        const prepared = prepareBundle(laneFor(row.lane), row.fields as unknown as BundleDraft, hex);
        return json({
          ok: prepared.ok,
          errors: prepared.errors,
          events: prepared.events.map((e) => ({ id: e.id, kind: e.kind, label: e.label, enabled: e.enabled, attach: e.attach, summary: e.summary, tags: e.tags })),
        });
      }

      const publishMatch = path.match(/^\/api\/drafts\/([\w-]+)\/publish$/);
      if (publishMatch && req.method === "POST") {
        const row = getDraft(db, publishMatch[1]!);
        if (!row) return json({ error: "not_found" }, 404);

        // Publishing is irreversible, so it must be asked for explicitly rather than by a
        // stray request that happens to hit the right URL (V2 decision 8).
        const body = (await readJson<{ confirm?: boolean; identity?: string }>(req)) ?? {};
        if (body.confirm !== true) {
          return json(
            {
              ok: false,
              error: "confirm_required",
              errors: [
                {
                  where: "confirm",
                  message:
                    'publishing must be confirmed: POST {"confirm": true}. A signed event on a public relay cannot be unpublished.',
                },
              ],
            },
            400,
          );
        }

        const identity = await resolveIdentity(body.identity);
        if (!identity) return json(noIdentity(), 409);
        const { relays } = await relaySetFor(identity);

        let hex = "";
        try {
          hex = await pubkeyHexFor(identity.npub, options.runner);
        } catch (err) {
          return json({ ok: false, errors: [{ where: "identity", message: String(err) }] }, 502);
        }

        const draftLane = laneFor(row.lane);
        const outcome = await publishBundle(
          {
            lane: draftLane,
            bundle: row.fields as unknown as BundleDraft,
            account: identity.account,
            pubkeyHex: hex,
            relays,
            flags: identity.account === "fixture-test" ? ["--secret-backend", "plaintext"] : undefined,
          },
          options.runner,
        );

        for (const result of outcome.results) {
          if (!result.event_id) continue;
          savePublish(db, {
            event_id: result.event_id,
            draft_id: row.id,
            kind: result.kind,
            published_to: result.published_to,
            rejected_by: result.rejected_by,
            eventJson: JSON.stringify({ id: result.event_id, kind: result.kind }),
          });
        }

        return json(
          {
            ok: outcome.ok,
            errors: outcome.errors,
            identity: { id: identity.id, name: identity.name, npub: identity.npub },
            relays,
            results: outcome.results,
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
    lanes,
    /** For tests and for anything in-process that needs to call the API. */
    sessionToken: SESSION_TOKEN,
    close: () => {
      server.stop(true);
      db.close();
    },
  };
}

/** A draft cannot be saved until setup has produced an identity. */
function noIdentity() {
  return {
    ok: false,
    error: "no_identity",
    errors: [
      {
        where: "identity",
        message: "No identity yet — pair a signer first (or paste your npub in setup).",
      },
    ],
  };
}

async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

/** Cached: the feed changes when an episode drops, not per keystroke. */
let feedCache: { at: number; feed: Feed | null } | null = null;

async function loadFeed(url = loadSettings().feedUrl): Promise<Feed | null> {
  if (!url) return null;
  if (feedCache && Date.now() - feedCache.at < 10 * 60 * 1000) return feedCache.feed;
  try {
    const feed = await fetchFeed(url);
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
  const app = createApp();
  console.log(`nostr-cms on ${app.server.url}  (db: ${databasePath()})`);

  // One click: open it in a window that looks like an app, not a tab. Set
  // NOSTR_CMS_NO_BROWSER=1 for a headless box or a deliberate tab.
  if (process.env.NOSTR_CMS_NO_BROWSER !== "1") openBrowser(app.server.url.origin);
}

function openBrowser(url: string): void {
  const attempts =
    process.platform === "win32"
      ? [["cmd", "/c", "start", "", "msedge", `--app=${url}`], ["cmd", "/c", "start", "", url]]
      : process.platform === "darwin"
        ? [["open", "-a", "Microsoft Edge", "--args", `--app=${url}`], ["open", url]]
        : [["xdg-open", url]];

  for (const cmd of attempts) {
    try {
      const proc = Bun.spawn({ cmd, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      proc.unref?.();
      return;
    } catch {
      // try the next one
    }
  }
}

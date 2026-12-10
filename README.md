# nostr-cms

Publish your own podcast episodes, articles and merch listings to Nostr — from one small local
app, with a signer that holds the key instead of this program.

It is an **outbox**, not a feed client. Drafts live in one SQLite file; signed events are build
artifacts; publishing is a decision you make, not something the app does at you.

```
browser (plain HTML, no build step)
  → Bun server on 127.0.0.1:8787      drafts, SQLite, lane validation, relay lookup
    → amy (the Amethyst CLI)          signs and publishes
  → stored: bundle, per-event result, per-relay OK/rejection
```

## What it does

- **Episode bundles** — a long-form article (NIP-23, kind 30023) and a note (kind 1), each with
  its own text, both carrying NIP-73 `i` tags so a client can file them under your podcast and
  episode. Either can be left out; the note can link the article.
- **Merch listings** — NIP-99 classified listings (kind 30402) with price, currency, images and
  categories, plus an optional announcement note for an episode's comment thread.
- **Per-relay truth** — a publish reports which relays accepted and which refused, by name and
  reason, and stores it against the draft.
- **Relays from the identity** — targets are the publishing npub's own NIP-65 write relays, not a
  list baked into the app.
- **A signer, not a key** — pairing is a QR scan into any NIP-46 signer (Amber, Clave, nsec.app). Nothing signs unless you
  approve it, and the key never touches this machine.

## Requirements

Linux x64 or Windows x64, and **a CPU with AVX2** — amy's bundled secp256k1 library is built for
it. On older x86 chips (Pentium/Celeron-branded Kaby Lake and earlier, pre-Haswell Core) it
traps with `SIGILL` in `secp256k1_selftest_sha256` before signing anything:

```sh
grep -c avx2 /proc/cpuinfo      # 0 means amy will abort on this machine
```

If it says 0: try an older amy (`AMY_ROOT=<path to an amy checkout or unpacked release>`), or run
the app on a machine that has it. This is amy's limitation, not the app's — and it's the strongest
argument for the in-process JS signer parked in `docs/DESIGN.md`, which needs no native code.

## Install

Grab a binary from the [latest release](https://github.com/yungdino505/nostr-cms/releases/latest).
No Bun, no build step, nothing downloaded at runtime.

Install **amy** first — the app uses your copy, not one of ours:

```sh
# Linux
curl -LO https://github.com/vitorpamplona/amethyst/releases/download/v1.22.0/amy-1.22.0-linux-x64.deb
sudo dpkg -i amy-1.22.0-linux-x64.deb
```

```powershell
# Windows: from https://github.com/vitorpamplona/amethyst/releases → amy-1.22.0-windows-x64.zip
# unzip it so that vendor\amy\1.22.0\lib exists beside nostr-cms.exe
```

Then:

```sh
tar xzf nostr-cms-linux-x64.tar.gz -C nostr-cms && cd nostr-cms && chmod +x nostr-cms && ./nostr-cms
```

It opens `http://127.0.0.1:8787` itself. Set `NOSTR_CMS_NO_BROWSER=1` to stop that, and
`AMY_ROOT`, `NOSTR_CMS_DATA_DIR`, `NOSTR_CMS_RELAYS` to override amy's location, the data folder,
or the relay fallback.

## First run

1. **Pair a signer** — click the button and scan the QR with your signer: Amber (Android, desktop),
   Clave (iOS), nsec.app (web), or anything else speaking NIP-46. Tick "let your signer stop
   asking" to pre-approve the event kinds; leave it unticked and it prompts per signature instead.
2. **Pick an episode** — the podcast GUID, episode GUID and audio URL come from your RSS feed.
   Nothing to copy by hand.
3. **Write, preview, publish** — the preview says in plain English what each event would contain,
   including "not attached to the show — this stands on its own" when it isn't.

Drafts and publishes live in `~/.local/share/nostr-cms` (`%APPDATA%\nostr-cms` on Windows,
`~/Library/Application Support/nostr-cms` on macOS).

## How it fits together

| Seam | What it owns |
|---|---|
| `src/lane.ts` | lanes as data: fields, tag rules, conventions version |
| `src/publish.ts` | validate → sign every included event → publish, per relay |
| `src/amyRunner.ts` | the only place a process is spawned |
| `src/relays.ts` | where an npub publishes (NIP-65), with a labelled fallback |
| `src/verify.ts` | NIP-01 id + text check on everything before it is published |
| `src/pairing.ts` | the `nostrconnect://` offer and its QR |
| `src/db.ts`, `src/server.ts` | one SQLite file, one local HTTP server |

A lane is an object literal in `src/lane.ts` plus one entry in `config.lanes`. Adding a third
lane is data, not code.

## Security model

Three independent gates before anything is signed:

1. **A session token** minted per process and embedded in the page — another web page can send a
   request to `127.0.0.1` but cannot read the token.
2. **Origin and Host checks** — a foreign `Origin` is refused, and `Host` must be loopback so DNS
   rebinding cannot reach the server by name.
3. **`{"confirm": true}`** on publish, plus a draft that passed validation.

And behind all of that, the signer asks (or has been told not to). This program can *ask* for
signatures; it never holds a key.

## Why amy

Protocol work — signing, event construction, relay auth, the parts that fail silently — belongs
to a maintained implementation rather than to this app. `amy` is Amethyst's CLI, MIT, and speaks
a documented JSON contract.

If you install amy yourself, that's the copy used: `AMY_ROOT`, then `vendor/amy/<version>`, then
`amy` on `PATH`. The page footer says which.

## Development

```sh
bun install
bun test         # 62 tests
bun run dev      # http://127.0.0.1:8787
bun run dist     # release archives for linux-x64 and windows-x64
```

No native modules, no generated code, no build step for the app itself.

More: [`docs/DESIGN.md`](docs/DESIGN.md) for the decisions and their reasons,
[`docs/BUILD_LOG.md`](docs/BUILD_LOG.md) for what was built in what order and which amy quirks
were found the hard way.

## Licence

MIT — see [`LICENSE`](LICENSE) and [`THIRD-PARTY.md`](THIRD-PARTY.md). MIT covers the code, not
the name: fork it freely, don't call your fork Hot Wax.

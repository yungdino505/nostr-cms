# nostr-cms

A Nostr publishing CMS for one brand: outbox-shaped, not a feed client. Drafts live in one
SQLite file; signed events are build artifacts; publishing is delegated to the **amy** CLI
(Amethyst's command-line client).

Working document: `docs/DESIGN.md`
Read it before changing direction — it holds the decisions and the reasons.

## Status

- **T0 — pin the binary.** Done. amy **1.22.0**, windows-x64, vendored at
  `vendor/amy/1.22.0/` (gitignored; see [Fetching amy](#fetching-amy)).
- **T1 — sign a fixture offline.** Done. `bun run sign-fixture` signs a kind 30023 with NIP-73
  `i` tags and checks it with `amy verify`.
- **T2 — the lane validator.** Done. `src/lane.ts` holds `podcastEpisode` as data (fields,
  tag rules, conventions version); `src/publish.ts` validates before signing, so a bad draft
  never spawns a process. `bun test` covers it — including that the runner is called **zero**
  times for a bad draft.

- **T3 — publish, per relay.** Done. `bun run publish-test` signs one marked kind 1 and
  reports `published_to` / `rejected_by` per relay, then fetches it back by id. Live event:
  `1223b204…` on `relay.primal.net` and `nos.lol`.

- **T5 — drafts, server, form.** Done. `bun run dev` serves a compose form on
  `127.0.0.1:8787`; POST a draft, it validates, persists to SQLite and reloads. The form is
  generated from `GET /api/lane` — no field list is duplicated in HTML. `/?draft=<id>` opens a
  saved draft and shows what it would publish.

- **T6 — publish a bundle.** Done, against the fixture account. A bundle is one or more events
  (article + note) with independent bodies, an "attached to the show" switch each, and an
  optional note→article link. Signed in build order, published per event, reported per relay.
- **T6.5 — the encode guard.** Every signed event is re-hashed per NIP-01 and its text compared
  with what we asked for (`src/verify.ts`) before it may reach a relay. The preview panel has a
  Publish button; `POST /api/drafts/:id/publish` requires `{"confirm": true}`, signs, publishes
  to `config.relays`, and stores `published_to` / `rejected_by` per relay in SQLite. A real
  publish with the owner's identity still waits on T4.

Nothing else exists yet: no bunker pairing, and no kind 1 note (only the 30023 companion).

## The encoding trap (fixed, guarded)

amy writes its JSON using the platform default charset. On Windows that mangled non-ASCII in
the output: an em dash came back as U+FFFD, the event was signed over the mangled text, and
`amy verify` reported `id_ok: false` when the event was fed back — a silently corrupt publish.

Two layers now:
- `amyRunner` passes `-Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -Dstdin.encoding=UTF-8`.
- `src/verify.ts` recomputes the NIP-01 id and compares returned text with requested text. A
  mismatch is a refusal with a readable reason, never a publish.

`NONASCII=1 bun run sign-draft` exercises it.

## amy 1.22.0 quirks found in use

- `amy event --relay …` appears in amy's own help text and is **rejected** by its parser
  (`unknown flag: --relay`). Relay targeting lives on `publish`. The flow is always
  sign with `event`, then `publish` the signed event from stdin.
- `publish --timeout` is likewise documented in some places and rejected here; there is no
  per-command timeout flag on `publish`.
- `amy encode nevent …` returns `{"nevent":"nevent1…"}`, not a bare string.
- Worth reporting upstream once we have a second data point on a later version.

## Install

Download from the [latest release](https://github.com/yungdino505/nostr-cms/releases/latest),
then install amy — the app uses your copy, not ours:

```sh
# Linux
curl -LO https://github.com/vitorpamplona/amethyst/releases/download/v1.22.0/amy-1.22.0-linux-x64.deb
sudo dpkg -i amy-1.22.0-linux-x64.deb
tar xzf nostr-cms-linux-x64.tar.gz -C nostr-cms && cd nostr-cms && ./nostr-cms
```

Windows: unzip `nostr-cms-windows-x64.tar.gz` and unzip `amy-1.22.0-windows-x64.zip` into
`vendormy.22.0` beside the exe, then run it. It opens `127.0.0.1:8787` itself.

No Bun, no build step, nothing downloaded at runtime.

## Releases

`bun run dist` produces `out/dist/nostr-cms-linux-x64.tar.gz` and
`out/dist/nostr-cms-windows-x64.tar.gz` — one compiled binary each (~49 MB and ~52 MB), no
Bun and no build step for the person receiving it.

**Neither bundles amy.** The app prefers an `amy` the user installed (PATH on Linux, or
`vendor/amy/<version>` beside the binary), so a release contains none of Vitor's code, needs no
redistribution notice, and nobody has to trust our copy of it. On Linux that means
`dpkg -i amy-1.22.0-linux-x64.deb`; on Windows, unzip amy's release into `vendormy.22.0`.

Both binaries open the app themselves — Edge in app mode on Windows, `xdg-open` on Linux —
unless `NOSTR_CMS_NO_BROWSER=1` is set.

## Licence and building from source

MIT — see `LICENSE`; `THIRD-PARTY.md` covers amy, Bun and the (zero) fonts.

MIT covers the *code*, not the *name*. Anyone may fork and even sell a fork; they may not call
it Hot Wax, which is the part that actually protects users from being sold something that looks
official. The licence's copyright line also carries the upstream URL, because a fork has to
reproduce that notice and its readers then know where the free original is. Nothing here is
vendored except optionally amy, and an unmodified copy of it must keep Amethyst's MIT notice.

From a clean checkout:

```powershell
winget install Oven-sh.Bun          # or the macOS/Linux equivalent
git clone <repo> && cd nostr-cms
bun install
bun test                            # 57 tests, no network beyond amy's own lookups
bun run dev                         # http://127.0.0.1:8787
```

No build step, no native modules, no generated code. The only pinned thing is amy 1.22.0
(`src/amyRunner.ts`), whose JSON contract the app is written against.

## Pairing a signer

The app pairs itself — no CLI. **Pair a signer** in the header starts
`amy login --nostrconnect` and shows the offer as a QR; scan it in Amber, approve, and amy
persists a bunker account. The key never reaches this machine.

`POST /api/pair` starts one (one at a time), `GET /api/pair` reports
`idle | waiting | paired | failed`, `GET /api/pair/qr` returns the offer as SVG, `DELETE`
cancels. Reloading the page reattaches to a pairing that is still waiting rather than losing
the QR someone was about to scan.

## Which amy it uses

Resolution order, and the reason for it:

1. `AMY_ROOT` — an explicit override, always wins.
2. `vendor/amy/<version>` beside the app — the bundled copy, for one-click installs.
3. `amy` on `PATH` — a distro package (`amy-1.22.0-linux-x64.deb`) or Homebrew install.

**Their install beats ours.** If someone has amy themselves, the app runs *their* binary rather
than asking them to trust the copy we shipped. `GET /api/health` reports which one is in use,
and the page footer says so in words. A PATH install is launched directly; the bundled copy is
launched through its own JVM with `-Dstd{out,err,in}.encoding=UTF-8`.

## Platform

The app itself is platform-neutral: Bun, `bun:sqlite`, a server on `127.0.0.1`, plain HTML, no
native modules. The only OS-specific line is in `src/amyRunner.ts`, which picks `java.exe` on
Windows and `java` elsewhere from the bundled runtime.

What *is* Windows-specific is the vendored build: `vendor/amy/1.22.0` is the windows-x64 zip.
On macOS or Linux, drop the matching `amy-1.22.0-*` archive in the same place (`-macos-arm64`,
`-linux-x64`, `-linux-arm64`) and nothing else changes. amy keeps its state in `~/.amy` on
every platform.

## Fetching amy

The binary is not in git (144 MB). To restore it:

```powershell
# Windows. https://github.com/vitorpamplona/amethyst/releases  → v1.22.0
# (macOS/Linux: swap the asset name for amy-1.22.0-macos-arm64.tar.gz or amy-1.22.0-linux-x64.tar.gz)
curl -L -o "$env:TEMP\amy.zip" `
  "https://github.com/vitorpamplona/amethyst/releases/download/v1.22.0/amy-1.22.0-windows-x64.zip"
mkdir vendor\amy\1.22.0
tar -xf "$env:TEMP\amy.zip" -C vendor\amy\1.22.0 --strip-components=1
vendor\amy\1.22.0\bin\amy.bat --help
```

Or set `AMY_ROOT` to a checkout elsewhere; `src/amyRunner.ts` honours it. Do not put amy on
PATH — pinning is the point (decision 11: bump, run the fixture, commit).

## Running

```powershell
bun install                 # no deps yet; keeps the lockfile honest
bun test                    # validator + the "nothing reaches amy" guarantee
bun run sign-fixture        # T1 acceptance check
bun run sign-draft          # bundle -> validate -> sign -> verify (add NONASCII=1 to test the guard)
bun run publish-test        # T3: publishes to a real relay (idempotent; --new to mint another)
bun run feed                # print the show's real GUIDs (bun run feed <rss-url>)
bun run dev                 # T5: server + compose form on http://127.0.0.1:8787
```

Expected output ends with:

```
verify:  {"valid":true,"id_ok":true,"signature_ok":true}
PASS  signed offline, tags intact, signature verified
```

## Tags are shown in English, JSON behind a toggle

`prepare()` returns both `tags` (the real arrays) and `summary` (one line per tag, e.g.
"attached to your podcast 9173…"). The compose screen renders the summary; the JSON is in a
`<details>`. If you add a tag rule, add its `plain` text too — a person checking a publish
should not have to read Nostr.

## Themes

Six skins over one markup, chosen with `?theme=`:

**Default: `reaper-mix`** — owner's pick, 2026-12-07: reaper-green ground for large areas,
reaper-pine for buttons and the preview panel.

`press-green` — warm paper, serif, bottle-green accent.

`press` (same, rust accent) · `studio` (dark, mono labels) · `tape` (70s cream/rust) ·
`liner` (Swiss, black rules) · `cutting` (deep blue, rounded) · `broadside` (newspaper) ·
`reaper` (sampled from the owner's REAPER Default_7.0 theme: #333333 ground, #454545 panels,
light #dee0e0 text fields, transport-green accent) · `reaper-green` and `reaper-pine` (same
structure, neutrals tinted green — subtle and deep respectively).

They are token sets in `public/theme.css` (`--bg`, `--ink`, `--accent`, `--danger`, fonts,
radius). `--danger` exists so an error never looks like an action: button colour and error
colour are separate tokens on purpose. Adding
one means adding a block; nothing in the page or the server knows which theme is on.

## Two lanes

`podcast-episode` (30023 + kind 1, NIP-73 `i` tags) and `merch-listing` (NIP-99 kind 30402).
A lane is an object literal in `src/lane.ts` plus an entry in `config.lanes`; the form, the
preview and the publish path are all lane-agnostic, so a third lane is data, not code.

Merch, deliberately: no `location` yet (owner's call), image required because marketplace cards
skip listings without one, and the `["t","shopstr"]` hint is a switch rather than something
baked in.

A listing can belong to an episode. Attach it and the listing gains the episode `i` tags (so an
i-tag indexer can file it under the episode); tick the announcement note and you also get a
kind 1 carrying those `i` tags and the listing's `a` address — that note is what shows up in an
episode's comments, pointing at the item. A plain shop item has neither. `localbitcoiners.com/market` reads `data-kinds="30402,30403"` on relays we already
publish to (`nos.lol`, `relay.fountain.fm`, `nostr.mom`), which is how a listing gets found.

## Relays come from the identity, not from us

A publish targets the selected identity's kind `10002` (NIP-65) **write** relays, fetched
through amy and cached ten minutes. No list → the `config.relays` fallback, marked as such in
the UI. Publishing a note to relays its npub never writes to is how a note becomes invisible to
its own followers, which is why this is a lookup rather than a constant.

Identities live in `src/config.ts`: a name, an npub, and the amy account that signs. The form
shows a switch when there is more than one. Adding a person or a second show is one object plus
an account — nothing in the server or page assumes a single publisher.

## It cannot be driven by another page

A local web app that can ask a signer for signatures is worth more to an attacker than the
posts it writes, so three things gate every mutating call:

1. **Session token** — minted per process, embedded in the page, required in
   `x-nostr-cms-token`. Another page can send a request to 127.0.0.1 but cannot read the token.
2. **Origin check** — a request carrying someone else's `Origin` is refused.
3. **Host check** — `Host` must be `127.0.0.1`/`localhost`, so DNS rebinding cannot reach us
   by name.

On top of that, publishing needs `{"confirm": true}` and a draft that passes validation.

Pairing also asks whether Amber should **stop asking** for each publish (it passes
`--perms sign_event:1,30023,30402`). Left unticked, Amber prompts per signature, which for a
two-event bundle means two approvals. Ticked, those kinds sign silently — deletions and
anything else still prompt.

## Publishing is hard to do by accident

Three things stop a stray request from putting an event on a relay: the route requires
`{"confirm": true}`; the draft must pass the lane validator first; and `NOSTR_CMS_RELAYS`
is the only way to point it elsewhere — set it to something unreachable to rehearse a failure.

That last one exists because it was missing. A command intended for a dead relay published a
real note on primal and nos.lol instead; it was deleted, and the gap is now closed.

## Two things worth knowing before editing

**Never call amy anywhere but `src/amyRunner.ts`.** It is the single seam (AGENTS.md rule 5).
It invokes the bundled JVM directly — not `bin\amy.bat` — because the `.bat` passes `%*`
through cmd.exe, which mangles the JSON in `--tags`. An argv array never touches a shell, so
quoting is a non-problem. This is a correction to the V2 handoff's "spawn `bin\amy.bat`
through a shell" line: verified on this machine, direct JVM is both simpler and correct.

**Never parse amy's human-readable output.** `--json` only (rule 6). amy prints
`WARNING: … --enable-native-access` to stderr on every start; stderr being non-empty means
nothing. Trust the exit code: 0 ok · 1 error · 2 bad args · 124 timeout.

## The fixture account

`bun run sign-fixture` uses a throwaway account, `fixture-test`, with the `plaintext` secret
backend, created in `%USERPROFILE%\.amy\fixture-test\`. It exists only to sign offline
fixtures and is **never** the publishing account (that one pairs a NIP-46 bunker, no key on
this machine — decision 6). Remove it with:

```powershell
vendor\amy\1.22.0\bin\amy.bat --account fixture-test logoff --yes
```

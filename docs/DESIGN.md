# Design

The decisions this app is built on, and why. If you are changing direction, change this file
first — most of the oddities below are load-bearing.

## What this is

An outbox-shaped publishing tool for one brand. **Read** happens when you connect; **write**
happens only when you publish. One SQLite file holds every draft and every published event.

## Decisions

1. **Local-first.** One SQLite file; no daemons, no open ports, no TLS.
2. **Drafts are the source of truth; signed events are build artifacts.** Re-rendering under
   future conventions must not mean reverse-engineering the past.
3. **Prefer addressable kinds** (30023, 30402) so a later fix is a revision under the same `d`,
   not a duplicate.
4. **NIP-73 `i` tags are the spine** of the podcast lane. A brand is a set of external content
   ids. The merch lane uses them only when a listing is attached to an episode.
5. **No feed, ever.** Only the owner's own events and things referencing them. A feed is how this
   kind of project dies.
6. **Signing is NIP-46 through amy — never a local nsec.** Paired once by QR with any NIP-46
   signer (Amber, Clave, nsec.app). The signer must be
   reachable at publish; that failure belongs on the compose screen, not at the deadline.
7. **Platform: local web app on 127.0.0.1, Windows-first, Bun + TypeScript, one process.**
8. **Harden the seams, not the surface.** Hard blocks on signing, publishing and deleting;
   deliberately rough on layout and copy.
9. **Verify by dogfooding** — open the profile in a real client rather than building a preview.
10. **The current episode is the iteration rhythm.**
11. **amy is pinned, and `--json` is the only output parsed.** Its human output has no shape
    promises.
12. **The UI is plain HTML and small JS**, no framework, and no logic in the view: the server
    decides what is valid, the page renders what it says.
13. **Relays follow the identity** — the publishing npub's NIP-65 write set, with a labelled
    fallback. Publishing where your followers don't read is how a note becomes invisible.
14. **Merch is NIP-99 (kind 30402), not NIP-15.** NIP-15 is marked unrecommended; NIP-99 is one
    addressable event, and community markets already read `30402`.
15. **Never trust the signer's output** — every signed event is re-hashed per NIP-01 and its text
    compared with what was asked for, before it can reach a relay.
16. **Multiple identities are first-class** — a name, an npub and the amy account that signs.

## Bundles, and why order matters

A publish is one or more events, each with its own body, included or excluded individually. They
are signed in `order`, and only published once every included event has a signature — a signing
failure cannot leave half a bundle on relays.

The order exists because a note may reference the article or listing: the address is
`kind:pubkey:d` and `d` only exists after that event is signed. Ask for the link while the target
is unticked and you get a named error, not a missing tag.

## Open questions

- Does a client render an `i`-tagged kind 1 under an episode, and what does it do with an `a` link
  to a 30402 listing?
- Do community markets show a listing with no `location`?
- Does `["t","shopstr"]` remain sufficient for Shopstr's cache?
- After a second podcast lane, does `src/lane.ts` still read as data rather than a framework?

## Parked, with conditions

- **Signing with a local key instead of a bunker.** amy supports `amy login <nsec|ncryptsec>`, so
  this is UI work, not architecture — but a bunker process can only *ask* for a signature, while
  a pasted key means the process holds a key. If built: ncryptsec only (never a raw nsec in a
  form), passphrase typed per session and never stored or logged, key handed to amy and dropped,
  and the UI says plainly that the app saw the secret once. The free alternative that keeps the
  vault property is telling people to run `amy login <ncryptsec>` in their own terminal.
- **"Break glass": publish without amy.** Needs a signer interface (`sign`, `publish`) above
  `amyRunner`, with an in-process JS implementation (nostr-tools for NIP-01/schnorr, NDK for a
  NIP-46 client). The panel must name the libraries and say that relay handling — retries,
  NIP-42 auth, per-relay reporting — becomes this process's job.
- Media upload (Blossom) and NIP-92 `imeta`; `location` on listings; NIP-15 stalls; checkout
  via market-spec 30405/30406; video kinds 34235/34236; an interactions inbox; more lanes.

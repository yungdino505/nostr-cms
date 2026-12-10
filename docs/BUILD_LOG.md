# Build log

What was built, in the order it was built, and the traps found on the way. Kept because the
traps are more useful than the order.

## Order

| Step | State |
|---|---|
| Pin amy 1.22.0 | done — vendored, gitignored, version recorded |
| Sign a fixture offline | done — `bun run sign-fixture` |
| Lane validator before the process | done — became bundles, see `docs/DESIGN.md` |
| Publish, per-relay results | done — `bun run publish-test` |
| Pair a signer by QR | done — in-app, `POST /api/pair` |
| Drafts + server + form | done — `bun run dev` |
| Publish from the UI | done against a throwaway key |
| First real episode | blocked on a real identity signing |

## Traps, all found by running it

**amy writes JSON in the platform charset.** On Windows an em dash came back as U+FFFD, and the
event was signed over the mangled text — `amy verify` then reported `id_ok: false`. Two fixes:
`-Dstdout/-Dstderr/-Dstdin.encoding=UTF-8` in the runner, and `src/verify.ts` re-hashing every
event per NIP-01 and comparing the returned text to what was asked for.

**`bin\amy.bat` mangles arguments.** It passes `%*` through cmd.exe, which destroys the JSON in
`--tags`. Call the bundled `runtime\bin\java.exe` with an argv array instead.

**`event --relay` is documented and rejected.** Relay targeting lives on `publish`, so the flow
is always: sign with `event`, then `publish - --relay …` with the signed event on stdin.
`publish --timeout` is likewise documented and rejected.

**Non-empty stderr means nothing.** The bundled JVM warns about native access on every start.
Exit codes are the contract: 0 ok, 1 error, 2 bad args, 124 timeout.

**A compiled Bun binary has no working directory.** Assets must be imported as text; paths must
resolve from `process.execPath`; SQLite belongs in the per-user data folder.

**`encode nevent` returns `{"nevent": "…"}`,** not a bare string.

## Test seams worth keeping

The runner is injected everywhere, so tests can prove that an invalid draft spawns **zero**
processes, that a two-event bundle signs before it publishes, and that a note's `a` address only
exists after the article it points at. Nothing in the test suite signs or publishes for real.

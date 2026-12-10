# Third-party notices

This project is MIT (see `LICENSE`). Two things it builds on are other people's work.

## amy — the Amethyst CLI

Signing and publishing are done by `amy`, from the Amethyst project
(https://github.com/vitorpamplona/amethyst), MIT licensed, © Vitor Pamplona and contributors.

- **Preferred:** the user installs amy themselves (a release zip, a distro package, Homebrew).
  Then no redistribution happens and this notice is informational: `src/paths.ts` prefers an
  `amy` on `PATH` over anything we ship.
- **Bundled builds:** if a release zip contains `vendor/amy/`, that folder is an unmodified copy
  of the upstream release and must keep Amethyst's MIT notice with it. amy's own release
  archives ship no LICENSE file, so include one when packaging.

## Bun

Compiled binaries embed the Bun runtime (https://bun.sh), MIT licensed, © Oven.

## Fonts

Themes use system font stacks only — no font files are bundled.

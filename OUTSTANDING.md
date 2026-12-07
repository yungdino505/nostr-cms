# Outstanding

Things left in the world that need a decision or cleanup. Keep this short; delete lines when
they are settled.

## Live test event (leave up — owner's call, 2026-12-07)

- Note id: `10f5fd3ffc6cc333f30b6a54d33f7c8c0eb759513dfbf6c09ca1808b28d31811`
- Content: `spooky test` · kind 1 · no tags
- Author: throwaway `npub1yq28edpc8uh5zuhc334va309xc7gqjan5xkqdmu2vjvmgp5mptxsq5605m`
- On: relay.primal.net, nos.lol
- Why it exists: T3 evidence for per-relay publishing.
- To remove:
  `vendor\amy\1.22.0\bin\amy.bat --account fixture-test delete <id> --relay "wss://relay.primal.net/,wss://nos.lol/"`

An earlier note (`1223b204…`) was deleted this way and both relays returned count 0 afterwards,
so the process works. A third (`776803f5…`, kind 30023, published by mistake while testing T6)
was deleted the same way on 2026-12-07; both relays returned count 0.

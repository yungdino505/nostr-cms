nostr-cms — Linux x64
=====================

0. Your CPU needs AVX2 - amy's crypto library is built for it. Check with:

     grep -c avx2 /proc/cpuinfo     # 0 means amy will abort with SIGILL on this machine

1. You need amy (the Amethyst CLI). This build does NOT bundle it, on purpose: use the copy
   from Vitor's own release so you never have to trust ours.

     https://github.com/vitorpamplona/amethyst/releases  ->  v1.22.0
     amy-1.22.0-linux-x64.deb      (sudo dpkg -i ...)  -> puts `amy` on PATH
     amy-1.22.0-linux-x64.tar.gz   (unpack, add amy/bin to PATH)

   The app prefers an `amy` on PATH over any bundled copy, and says which one it is using
   in the footer of the page.

2. Run it:

     ./nostr-cms
     # if that says "Permission denied": chmod +x nostr-cms

   It opens http://127.0.0.1:8787 in your browser (set NOSTR_CMS_NO_BROWSER=1 to stop that).

3. Pair a signer: click "Pair a signer" and scan the QR with any NIP-46 signer (Amber, Clave,
   nsec.app). The key stays in the signer; this program only ever asks it to sign.

Your drafts live in ~/.local/share/nostr-cms/nostr-cms.db (or $XDG_DATA_HOME). Nothing is sent
anywhere except to the relays you publish to.

MIT licence — see LICENSE and THIRD-PARTY.md.

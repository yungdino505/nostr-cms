#!/bin/sh
# Build the two release archives. Needs bun; amy is NOT bundled - the app prefers a copy the
# user installed, and a binary-only archive keeps distribution honest.
set -e
OUT=out/dist
rm -rf "$OUT"
mkdir -p "$OUT/linux" "$OUT/win"

echo "==> linux x64"
bun build --compile --target=bun-linux-x64 ./src/server.ts --outfile "$OUT/linux/nostr-cms"
echo "==> windows x64"
bun build --compile --target=bun-windows-x64 ./src/server.ts --outfile "$OUT/win/nostr-cms.exe"

for d in linux win; do
  cp LICENSE THIRD-PARTY.md README.md "$OUT/$d/"
done
cp packaging/README-FIRST-linux.txt "$OUT/linux/README-FIRST.txt" 2>/dev/null || true
printf '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./nostr-cms "$@"\n' > "$OUT/linux/start.sh"
chmod +x "$OUT/linux/start.sh" 2>/dev/null || true

echo "==> archives"
# Windows cannot store unix permission bits, so set them in the archive: without this the
# extracted binary is 0644 and Linux answers "Permission denied".
tar -czf "$OUT/nostr-cms-linux-x64.tar.gz" --mode='a+x' -C "$OUT/linux" .
chmod +x "$OUT/linux/nostr-cms" 2>/dev/null || true
tar -czf "$OUT/nostr-cms-windows-x64.tar.gz" -C "$OUT/win" .
ls -la "$OUT"/*.tar.gz | awk '{printf "%s %.1f MB\n", $9, $5/1048576}'
sha256sum "$OUT"/*.tar.gz

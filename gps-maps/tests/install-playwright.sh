#!/usr/bin/env bash
# Installs Playwright and one browser for the CI browser tests:
#   bash install-playwright.sh chromium|webkit
# The browser itself comes from Playwright's CDN (fast). System libraries are installed with
# apt only if the browser cannot start without them; the .deb files are kept in
# $PW_DEB_CACHE (restored by actions/cache) because the runner's apt mirror is sometimes very
# slow (a 26-minute install once made the live test time out).
set -euo pipefail
B="${1:-chromium}"
cd "$(dirname "$0")"
npm install --no-save --no-audit --no-fund playwright@1 >/dev/null
npx playwright --version
npx playwright install "$B"
starts() { node -e "require('playwright')['$B'].launch().then((b) => b.close()).then(() => console.log('$B starts'))" 2>/dev/null; }
if starts; then exit 0; fi
echo "== $B needs system libraries"
CACHE="${PW_DEB_CACHE:-$HOME/pw-debs}"
mkdir -p "$CACHE"
echo 'Binary::apt::APT::Keep-Downloaded-Packages "true"; APT::Keep-Downloaded-Packages "true";' | sudo tee /etc/apt/apt.conf.d/99keep-debs >/dev/null
if ls "$CACHE"/*.deb >/dev/null 2>&1; then
  echo "using $(ls "$CACHE"/*.deb | wc -l) cached .deb files"
  sudo cp "$CACHE"/*.deb /var/cache/apt/archives/
fi
for attempt in 1 2; do
  if sudo env "PATH=$PATH" timeout 1200 npx playwright install-deps "$B"; then break; fi
  echo "install-deps attempt $attempt failed"
done
cp /var/cache/apt/archives/*.deb "$CACHE"/ 2>/dev/null || true
starts || { echo "::error::$B does not start"; exit 1; }

#!/usr/bin/env bash
# install.sh <folder>: Playwright's Chromium, with the Ubuntu packages saved in the folder. Where they are missing or
# damaged, or do not install, Playwright downloads them as usual, and they are saved for the next run.
set -euo pipefail
debs=$1
if [ -f "$debs/SHA256SUMS" ] && (cd "$debs" && sha256sum --check --strict --quiet SHA256SUMS) && sudo dpkg --install "$debs"/*.deb; then
  echo "Ubuntu packages: $(wc -l < "$debs/SHA256SUMS") saved ones installed, nothing downloaded"
  exec npx playwright install chromium
fi
echo 'Ubuntu packages: no usable saved copy, downloading them'
rm -rf "$debs" && mkdir -p "$debs"
sudo apt-get clean
sudo dpkg --configure --pending || true # What a failed install above left half done.
npx playwright install --with-deps chromium
if cp /var/cache/apt/archives/*.deb "$debs"; then (cd "$debs" && sha256sum -- *.deb > SHA256SUMS); fi

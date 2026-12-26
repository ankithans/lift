#!/usr/bin/env bash
# install.sh <folder>: Playwright's Chromium, with the Ubuntu packages saved in the folder. Where Playwright then still
# misses one, or the saved files are gone, damaged or refused by apt, it downloads them as usual and saves them.
set -euo pipefail
debs=$1

# apt says first whether the saved files install, and nothing but them; left to install them itself, it would download
# them again. The last word is Playwright's, on whether everything it needs is there.
install_saved() {
  local files plan
  [ -f "$debs/SHA256SUMS" ] && (cd "$debs" && sha256sum --check --strict --quiet SHA256SUMS) || return 1
  mapfile -t files < <(sed -E "s|^[0-9a-f]{64} [ *]|$debs/|" "$debs/SHA256SUMS")
  plan=$(apt-get install --simulate --no-install-recommends "${files[@]}") || return 1
  [ "$(grep -c '^Inst ' <<< "$plan")" = "${#files[@]}" ] || return 1
  sudo dpkg --install "${files[@]}" && npx playwright install-deps --dry-run chromium
}

if install_saved; then
  echo "Ubuntu packages: $(wc -l < "$debs/SHA256SUMS") saved ones installed, nothing downloaded"
  exec npx playwright install chromium
fi
echo 'Ubuntu packages: no usable saved copy, downloading them'
rm -rf "$debs"
sudo apt-get clean
npx playwright install --with-deps chromium
# Saved whole or not at all, and never a reason to fail: the browser is installed.
new=$(mktemp -d)
if cp /var/cache/apt/archives/*.deb "$new" && (cd "$new" && sha256sum -- *.deb > SHA256SUMS); then
  mkdir -p "$(dirname "$debs")" && mv "$new" "$debs" || rm -rf "$debs"
fi

#!/usr/bin/env bash
# Provision a Debian/Ubuntu VM to run the Sandbag indexer and resolver.
# Usage (as root): bash setup-vm.sh /path/to/sandbag-source.tar.gz
set -euo pipefail
SRC="${1:?source tarball}"

apt-get update -y
apt-get install -y curl ca-certificates git
if ! command -v node >/dev/null || ! node --version | grep -q '^v24'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
corepack enable
corepack prepare pnpm@9.15.0 --activate

id sandbag >/dev/null 2>&1 || useradd --system --create-home --home-dir /opt/sandbag-home sandbag
# Dependencies (and their install scripts) are installed by an unprivileged build user, never by root.
id sandbag-build >/dev/null 2>&1 || useradd --system --create-home --home-dir /opt/sandbag-build-home sandbag-build
mkdir -p /opt/sandbag /etc/sandbag
chown sandbag-build:sandbag-build /opt/sandbag
sudo -u sandbag-build tar -xzf "$SRC" -C /opt/sandbag
cd /opt/sandbag && sudo -u sandbag-build env HOME=/opt/sandbag-build-home pnpm install --frozen-lockfile
# Then the code becomes root-owned and read-only to the service; it may write only its data and cache directories.
chown -R root:root /opt/sandbag
chmod -R go-w /opt/sandbag
for d in indexer/.ponder indexer/generated agent/.cache; do
  mkdir -p "/opt/sandbag/$d"
  chown -R sandbag:sandbag "/opt/sandbag/$d"
done

install -m 0644 /opt/sandbag/ops/systemd/sandbag-indexer.service /etc/systemd/system/
install -m 0644 /opt/sandbag/ops/systemd/sandbag-resolver.service /etc/systemd/system/
for f in indexer resolver; do
  [ -f /etc/sandbag/$f.env ] || { echo "missing /etc/sandbag/$f.env (see ops/env.example)"; exit 1; }
  chmod 0600 /etc/sandbag/$f.env
  chown sandbag:sandbag /etc/sandbag/$f.env
done
systemctl daemon-reload
systemctl enable --now sandbag-indexer sandbag-resolver
systemctl --no-pager status sandbag-indexer sandbag-resolver | head -20

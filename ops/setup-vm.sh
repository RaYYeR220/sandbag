#!/usr/bin/env bash
# Provision a Debian/Ubuntu VM to run the Sandbag indexer and resolver.
# Usage (as root): bash setup-vm.sh /path/to/sandbag-source.tar.gz
#
# Trust boundaries:
# - the source tree is extracted by root and is never writable by any other account;
# - dependencies are installed by an unprivileged build account in a throwaway copy, inside a transient systemd
#   scope that is torn down (every process killed) when the install finishes;
# - only node_modules is copied back into the root-owned tree, with ownership reset;
# - systemd units come from the root-owned tree; the build account is locked afterwards;
# - the service account can write only its data and cache directories.
set -euo pipefail
SRC="${1:?source tarball}"
APP=/opt/sandbag
STAGE=/var/tmp/sandbag-stage

apt-get update -y
apt-get install -y curl ca-certificates git rsync
if ! command -v node >/dev/null || ! node --version | grep -q '^v24'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
corepack enable
corepack prepare pnpm@9.15.0 --activate

id sandbag >/dev/null 2>&1 || useradd --system --create-home --home-dir /opt/sandbag-home --shell /usr/sbin/nologin sandbag
id sandbag-build >/dev/null 2>&1 || useradd --system --create-home --home-dir /opt/sandbag-build-home --shell /usr/sbin/nologin sandbag-build
usermod -U sandbag-build 2>/dev/null || true

# 1. trusted tree, root only
rm -rf "$APP" && mkdir -p "$APP" /etc/sandbag
tar -xzf "$SRC" -C "$APP" --no-same-owner
chown -R root:root "$APP"
chmod -R go-w "$APP"

# 2. disposable build copy
rm -rf "$STAGE" && mkdir -p "$STAGE"
rsync -a --exclude node_modules "$APP"/ "$STAGE"/
chown -R sandbag-build:sandbag-build "$STAGE"
systemd-run --wait --pipe --collect --uid=sandbag-build --gid=sandbag-build \
  -p KillMode=control-group -p WorkingDirectory="$STAGE" \
  --setenv=HOME=/opt/sandbag-build-home \
  pnpm install --frozen-lockfile
pkill -KILL -u sandbag-build 2>/dev/null || true
if pgrep -u sandbag-build >/dev/null; then echo "build account still has processes"; exit 1; fi
usermod -L -s /usr/sbin/nologin sandbag-build

# 3. copy dependencies back into the root tree with ownership reset, discard the stage
while IFS= read -r -d '' nm; do
  rel="${nm#"$STAGE"/}"
  mkdir -p "$APP/$rel"
  cp -a --no-preserve=ownership "$nm"/. "$APP/$rel"/
done < <(find "$STAGE" -type d -name node_modules -prune -print0)
rm -rf "$STAGE"
chown -R root:root "$APP"
chmod -R go-w "$APP"

# 4. service account: data and cache directories only
for d in indexer/.ponder indexer/generated agent/.cache; do
  mkdir -p "$APP/$d"
  chown -R sandbag:sandbag "$APP/$d"
done

# Ponder rewrites its generated type file on start
touch "$APP/indexer/ponder-env.d.ts" && chown sandbag:sandbag "$APP/indexer/ponder-env.d.ts"

# 5. template units from the root-owned tree (regular files only); one instance per network env file:
#    /etc/sandbag/indexer-<net>.env + /etc/sandbag/resolver-<net>.env  ->  sandbag-indexer@<net>, sandbag-resolver@<net>
for u in sandbag-indexer@ sandbag-resolver@; do
  f="$APP/ops/systemd/$u.service"
  [ -f "$f" ] && [ ! -L "$f" ] || { echo "unit $f missing or not a regular file"; exit 1; }
  install -m 0644 -o root -g root "$f" /etc/systemd/system/
done
systemctl daemon-reload
nets=0
for env in /etc/sandbag/indexer-*.env; do
  [ -f "$env" ] || continue
  net="${env#/etc/sandbag/indexer-}"; net="${net%.env}"
  [ -f "/etc/sandbag/resolver-$net.env" ] || { echo "missing /etc/sandbag/resolver-$net.env (see ops/env.example)"; exit 1; }
  for f in "$env" "/etc/sandbag/resolver-$net.env"; do chmod 0600 "$f"; chown sandbag:sandbag "$f"; done
  mkdir -p "$APP/indexer/.ponder/$net" && chown sandbag:sandbag "$APP/indexer/.ponder/$net"
  systemctl enable "sandbag-indexer@$net" "sandbag-resolver@$net"
  systemctl restart "sandbag-indexer@$net" "sandbag-resolver@$net"
  nets=$((nets + 1))
done
[ "$nets" -gt 0 ] || { echo "no /etc/sandbag/indexer-<net>.env found (see ops/env.example)"; exit 1; }
systemctl --no-pager status 'sandbag-*' | head -40

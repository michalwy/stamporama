#!/bin/sh
# The production image's entrypoint (#2745): the app runs as the unprivileged `node` user, not root.
#
# The container starts as root for exactly one reason — an install that predates #2745 has a data
# directory (photos, scan uploads) written by root, which `node` could not write to. So, before the
# app starts, everything under the data directory that `node` does not own is handed to it, and the
# command is then run as `node` with `su-exec`. That makes the upgrade need no step on the host.
#
# If the data directory still is not writable by `node` afterwards — a mount whose ownership cannot
# be changed from inside a container — the command runs as root, as it did before #2745, with a
# warning in the log: an app that cannot store photos is worse than one that is not yet unprivileged.
set -eu

APP_USER=node

if [ "$(id -u)" != "0" ]; then
  # Started with `--user` already: nothing to hand over and no privileges to drop.
  exec "$@"
fi

data="${STAMPORAMA_DATA_DIR:-/data}"
mkdir -p "$data" 2>/dev/null || true
if [ -d "$data" ]; then
  # Only what is not already `node`'s, so a restart of an upgraded install touches nothing.
  find "$data" \( ! -user "$APP_USER" -o ! -group "$APP_USER" \) -exec chown -h "$APP_USER:$APP_USER" {} + 2>/dev/null || true
fi

if su-exec "$APP_USER" test -w "$data"; then
  exec su-exec "$APP_USER" "$@"
fi

echo "stamporama: the data directory is not writable by the '$APP_USER' user and its ownership could not be changed; running as root. Give it to uid $(id -u "$APP_USER") on the host to run unprivileged." >&2
exec "$@"

#!/bin/sh
# Fix data/backup ownership on existing volumes, then run the app as the
# unprivileged "node" user. Gosu preserves PID 1 and forwards signals.
set -eu

if [ "$(id -u)" = "0" ]; then
  mkdir -p /data
  chown -R node:node /data
  if [ -d /backups ]; then
    # Only the directory itself: old backups stay readable, new ones are
    # created by the node user.
    chown node:node /backups 2>/dev/null || true
  fi
  exec gosu node "$@"
fi

exec "$@"

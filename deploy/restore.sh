#!/usr/bin/env sh
# Restore from ./backups/<name>. Stops the app, restores, then starts it again.
set -eu
cd "$(dirname "$0")/.."
NAME=${1:-}
if [ -z "$NAME" ]; then
  echo "用法: deploy/restore.sh <backups 下的时间目录，例如 20260101-030000>"
  exit 2
fi
if [ ! -d "backups/$NAME" ]; then
  echo "找不到 backups/$NAME"
  exit 1
fi
docker compose --env-file .env.production -f docker-compose.prod.yml stop yuntu
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --user node yuntu \
  node server/restore.js "/backups/$NAME" --yes
docker compose --env-file .env.production -f docker-compose.prod.yml start yuntu

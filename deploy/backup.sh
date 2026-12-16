#!/usr/bin/env sh
# Daily backup: writes to ./backups/<timestamp> on the host and keeps 14 days.
set -eu
cd "$(dirname "$0")/.."
STAMP=$(date +%Y%m%d-%H%M%S)
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T --user node yuntu \
  node server/backup.js "/backups/$STAMP"
find "$(pwd)/backups" -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +

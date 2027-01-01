#!/usr/bin/env sh
# Daily backup: writes to ./backups/<timestamp> on the host.
# By default removes snapshots older than 14 days. Set BACKUP_KEEP to keep
# only the newest N snapshots instead (for example BACKUP_KEEP=2).
set -eu
cd "$(dirname "$0")/.."
STAMP=$(date +%Y%m%d-%H%M%S)
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T --user node lantu \
  node server/backup.js "/backups/$STAMP"

BACKUP_ROOT="$(pwd)/backups"
if [ -z "${BACKUP_KEEP:-}" ] && [ -f .env.production ]; then
  BACKUP_KEEP=$(sed -n 's/^[[:space:]]*BACKUP_KEEP[[:space:]]*=[[:space:]]*//p' .env.production | tail -n 1 | tr -d '"\r')
fi

if [ -n "${BACKUP_KEEP:-}" ]; then
  case "$BACKUP_KEEP" in
    ''|*[!0-9]*)
      echo "BACKUP_KEEP 必须是正整数" >&2
      exit 2
      ;;
  esac
  if [ "$BACKUP_KEEP" -lt 1 ]; then
    echo "BACKUP_KEEP 必须大于等于 1" >&2
    exit 2
  fi
  find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d | sort -r | tail -n +"$((BACKUP_KEEP + 1))" | while IFS= read -r old; do
    rm -rf -- "$old"
  done
else
  find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +
fi

#!/usr/bin/env sh
# Weekly public-beta reset: take a fresh backup, then wipe only the app data
# volume and recreate the app container. Caddy's certificate volumes and
# deploy/certs are left untouched.
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" != "--yes" ]; then
  echo "用法: deploy/reset-data.sh --yes" >&2
  echo "这会删除应用数据卷 yuntu_yuntu-data 中的全部蓝兔数据；Caddy 证书不受影响。" >&2
  exit 2
fi

# Make sure the app is running so the backup can exec into it.
docker compose --env-file .env.production -f docker-compose.prod.yml up -d yuntu

# Abort the reset if the pre-reset backup fails.
deploy/backup.sh

# Remove only the app container and its data volume.
docker compose --env-file .env.production -f docker-compose.prod.yml rm -sf yuntu
docker volume rm yuntu_yuntu-data

# Recreate the app with a fresh data volume.
docker compose --env-file .env.production -f docker-compose.prod.yml up -d yuntu

# Wait for the fresh app to answer its health check.
i=0
until docker compose --env-file .env.production -f docker-compose.prod.yml exec -T yuntu \
  node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 30 ]; then
    echo "重置后蓝兔服务未在 60 秒内恢复健康，请检查日志" >&2
    exit 1
  fi
  sleep 2
done

echo "蓝兔应用数据已重置，Caddy 证书卷未改动。"

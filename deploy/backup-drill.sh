#!/usr/bin/env sh
# Backup + restore drill on this host. It takes one fresh backup and restores
# it into a temporary directory/container, without touching live /data.
# Usage: deploy/backup-drill.sh --yes
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" != "--yes" ]; then
  echo "用法: deploy/backup-drill.sh --yes" >&2
  echo "会先创建一份备份，再在临时容器中恢复并校验；不会修改线上 /data 数据。" >&2
  exit 2
fi
if [ ! -f .env.production ]; then
  echo "找不到 .env.production，请先完成部署配置" >&2
  exit 1
fi

COMPOSE="docker compose --env-file .env.production -f docker-compose.prod.yml"
STAMP=$(date +%Y%m%d-%H%M%S)
NAME="drill-$STAMP"
BACKUP_DIR="$(pwd)/backups/$NAME"

echo "1/4 创建备份 /backups/$NAME ..."
$COMPOSE exec -T --user node lantu node server/backup.js "/backups/$NAME"
if [ ! -f "$BACKUP_DIR/manifest.json" ]; then
  echo "备份缺少 manifest.json，停止演练" >&2
  exit 1
fi
if [ ! -f "$BACKUP_DIR/lantu.sqlite" ]; then
  if [ -f "$BACKUP_DIR/lantu.dump" ]; then
    echo "这是一个 PostgreSQL 备份（lantu.dump）。自动演练只覆盖 SQLite；" >&2
    echo "PostgreSQL 请用 pg_restore 恢复到临时数据库后核对，步骤见 RELEASE.md。" >&2
  else
    echo "备份里没有数据库文件，停止演练" >&2
  fi
  exit 1
fi

TMP_HOST="$(mktemp -d "${TMPDIR:-/tmp}/lantu-backup-drill.XXXXXX")"
cleanup() { rm -rf "$TMP_HOST"; }
trap cleanup EXIT INT TERM
mkdir -p "$TMP_HOST/drill"
chmod 0777 "$TMP_HOST/drill"

echo "2/4 在临时容器中恢复备份 ..."
$COMPOSE run --rm --no-deps --user node \
  -v "$TMP_HOST/drill:/drill" \
  -e DATA_DIR=/drill -e DB_PATH=/drill/lantu.sqlite -e STORAGE_DIR=/drill/files \
  lantu node server/restore.js "/backups/$NAME" --yes

echo "3/4 校验恢复结果与线上计数 ..."
CHECK_RESTORED_JS='const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/drill/lantu.sqlite",{readonly:true});const integrity=db.prepare("PRAGMA integrity_check").all();const mig=db.prepare("SELECT id FROM schema_migrations ORDER BY id").all().map(r=>r.id);const tables=["users","projects","comments","designs"];const counts=tables.map(t=>db.prepare("SELECT COUNT(*) AS c FROM "+t).get().c);console.log(JSON.stringify({integrity:integrity[0]&&integrity[0].integrity_check,migrations:mig.length,counts}));if(!(integrity[0]&&integrity[0].integrity_check==="ok")||!mig.length){process.exit(1)}'
CHECK_LIVE_JS='const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync(process.env.DB_PATH||"/data/lantu.sqlite",{readonly:true});const integrity=db.prepare("PRAGMA integrity_check").all();const mig=db.prepare("SELECT id FROM schema_migrations ORDER BY id").all().map(r=>r.id);const tables=["users","projects","comments","designs"];const counts=tables.map(t=>db.prepare("SELECT COUNT(*) AS c FROM "+t).get().c);console.log(JSON.stringify({integrity:integrity[0]&&integrity[0].integrity_check,migrations:mig.length,counts}));if(!(integrity[0]&&integrity[0].integrity_check==="ok")||!mig.length){process.exit(1)}'
RESTORED_SUMMARY=$($COMPOSE run --rm --no-deps --user node \
  -v "$TMP_HOST/drill:/drill" lantu \
  node --no-warnings -e "$CHECK_RESTORED_JS" 2>/dev/null | tail -n 1)
LIVE_SUMMARY=$($COMPOSE exec -T --user node lantu node --no-warnings -e "$CHECK_LIVE_JS" 2>/dev/null | tail -n 1)
if [ -z "$RESTORED_SUMMARY" ] || [ "$RESTORED_SUMMARY" != "$LIVE_SUMMARY" ]; then
  echo "恢复后的完整性校验/迁移/计数与线上不一致" >&2
  echo "  live:     $LIVE_SUMMARY" >&2
  echo "  restored: $RESTORED_SUMMARY" >&2
  exit 1
fi

echo "4/4 演练通过"
echo "  备份: $BACKUP_DIR"
echo "  恢复校验: $RESTORED_SUMMARY"
echo "  临时恢复目录已清理；备份文件保留，确认后可手动删除 backups/$NAME。"

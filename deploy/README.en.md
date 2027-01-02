[简体中文](README.md) | English

# Deployment (Docker + Caddy + HTTPS)

This guide puts Lantu on a publicly accessible server. Caddy handles automatic HTTPS certificate issuance and renewal, while the app only listens on `8787` inside the container network and is not exposed directly.

## 0. Local rehearsal

If you want to try it locally before touching a server, use the normal compose setup (HTTP, no Caddy):

```bash
docker compose up -d --build
# open http://localhost:8787
```

Local compose shares the same compose project name and data volume (the compose key is `data` and the actual Docker volume name is `lantu_data`) as production below, but does not set `COOKIE_SECURE`/`CORS_ORIGIN` to the production domain, which is useful for checking pages and APIs; use production compose below for real deployment.

## 0.1 Headless slicing and image size

The production image does **not** include Chromium by default, keeping it small and the first build fast; plate cropping (Lanhu/Figma previews/bitmaps) and the CLI all work, while `renderMode=full` on pure-vector artboards returns `501 renderer_unavailable`. Component library bitmap previews also depend on headless rendering: `/api/components/preview/:key` renders the representative artboard and crops the candidate area; without Chromium the page falls back to SVG structure previews, without affecting candidate mining, confirmation, or export.

To enable headless redraw, set in `.env.production`:

```bash
WITH_CHROMIUM=1
# servers in mainland China can switch the mirror to speed up the first build
APT_MIRROR=mirrors.aliyun.com
```

Then rebuild:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Chromium dependencies take about 800 MB after installation, the unpacked image is about 1.5 GB, and the first build downloads about 200 MB; at least 2 cores and 2 GB RAM is recommended. After the build, `renderer.available` should be `true`; public requests to `/api/health` only see `ok`, `service`, and `version`, so read the full status inside the container:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T lantu \
  node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>r.json()).then(h=>console.log(h.renderer))"
```

If Chromium is already installed on the server, you can keep `WITH_CHROMIUM=0` and manually add `RENDER_ENABLED=1` and `CHROME_PATH=/usr/bin/chromium` to the compose `environment`.

## 0.2 Webhook outbound traffic

- The container must be able to reach the webhook URL (Feishu/WeCom/DingTalk HTTPS domains, or internal CI addresses);
- Loopback/private/link-local/cloud metadata addresses are rejected by default; internal receivers need:

```bash
WEBHOOK_ALLOW_PRIVATE=1
```

- Compose sets `PUBLIC_BASE_URL` to `https://${DOMAIN}`; project links in webhook text messages use it;
- Timeout `WEBHOOK_TIMEOUT_MS` (default 5000), retry base `WEBHOOK_RETRY_MS` (default 2000, up to 3 attempts).

## 0.3 Figma plugin

- Figma desktop → Plugins → Development → Import plugin from manifest, and select `figma-plugin/manifest.json`;
- Create a token with “allow write” under project settings → Developer;
- The plugin exports selected artboards as PNG + text/shape layers and sends them to `/api/plugin/designs`;
- After validating the token, the plugin calls `GET /api/plugin/designs` to list existing designs in the project; choosing one overwrites it, and the old version automatically goes into version history;
- `/api/plugin/*` returns `Access-Control-Allow-Origin: *` to the plugin iframe and accepts only Bearer tokens, not login cookies; no extra `CORS_ORIGIN` change is needed;
- At most 20 artboards at a time, and at most 500 layers per artboard.

## 0.4 CI

- `ci/relay-github.js` is a small standalone service: it verifies the Lantu HMAC and then calls GitHub `repository_dispatch`;
- The GitHub token lives only in the relay, never in Lantu;
- Jenkins can use a Generic Webhook Trigger token URL directly;
- `lantu pull` in CI uses a read-only/download token and does not need write permission;
- See `ci/README.en.md` for details.

## 1. Preparation

- A Linux server (2 cores / 2 GB RAM minimum) with Docker and the Compose plugin installed.
- A domain name, for example `design.example.com`.
- DNS: add an `A` record (and `AAAA` if IPv6 is available) pointing to the server's public IP.
- Firewall/security group: allow **80** and **443** (80 is used for certificate validation and redirects).

## 2. First deployment

Put the project at `/srv/lantu` (or any directory) on the server, then:

```bash
cd /srv/lantu
cp .env.production.example .env.production
# edit .env.production and set at least DOMAIN to your domain
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Check status:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f lantu
```

`lantu` should be `healthy` and `caddy` should be `running`. The first certificate issuance takes a few dozen seconds; on failure, check `logs caddy` (usually DNS not propagated or ports 80/443 unreachable).

Open `https://your-domain` and register the **first account** with email + password. This account becomes the team owner; registration is closed afterwards by default, and others join by invitation.

## 3. Data and backups

By default all data lives in the Docker volume `data` (actual volume name `lantu_data`, mounted at `/data` in the container): the SQLite database plus locally uploaded original files. When `DATABASE_URL` is set, the database is an external PostgreSQL server and the volume only holds local files and caches. The backup directory is mounted at `./backups` on the host.

Manual backup:

```bash
cd /srv/lantu
STAMP=$(date +%Y%m%d-%H%M%S)
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T --user node lantu \
  node server/backup.js "/backups/$STAMP"
```

This produces `backups/<time>/lantu.sqlite`, `files/`, and `manifest.json`. Backups are online SQLite snapshots, safe while the server is running; with PostgreSQL the database file is `lantu.dump` (`pg_dump --format=custom`) and restore uses `pg_restore`. The latest backup status is also written to `/data/backup-status.json` for `/api/health` and `/metrics`.

Restore drill without touching live data:

```bash
deploy/backup-drill.sh --yes
```

It creates a `backups/drill-<time>` backup, restores the SQLite backup in a temporary container/directory via `server/restore.js`, checks `PRAGMA integrity_check`, migrations and user/project/comment/design counts against live data, then removes the temporary directory (PostgreSQL backups ask you to verify with `pg_restore` into a temporary database).

Backups are unencrypted by default and contain accounts, password hashes, comments and original design files: keep `./backups` on an encrypted disk with restricted read permissions, and enable server-side encryption and access control when uploading to an S3-compatible bucket. You can also set `BACKUP_ENCRYPTION_KEY` in `.env.production` to encrypt backups with AES-256-GCM; restoring requires the same passphrase. See “Backup and restore” in [`SERVER.en.md`](../SERVER.en.md).

### Off-site backup (S3-compatible)

Set in `.env.production`:

```bash
BACKUP_S3_BUCKET=lantu-backups
BACKUP_S3_REGION=oss-cn-hangzhou
BACKUP_S3_ENDPOINT=https://oss-cn-hangzhou.aliyuncs.com
BACKUP_S3_ACCESS_KEY=...
BACKUP_S3_SECRET_KEY=...
BACKUP_S3_PREFIX=lantu-backups/
BACKUP_REMOTE_KEEP=30
```

Afterwards each `backup.sh` run uploads the entire backup to `s3://bucket/prefix/<time>/`, with the manifest uploaded last; only the latest 30 copies are kept remotely. S3 credentials are given only to the backup process and are not logged.

### Restoring from off-site backup

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml stop lantu
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --user node \
  -e BACKUP_RESTORE_DIR=/backups/remote-restore lantu \
  node server/restore-remote.js --yes
docker compose --env-file .env.production -f docker-compose.prod.yml start lantu
```

You can also specify a snapshot: `node server/restore-remote.js 2026-11-24T03-00-00-000Z --yes`. The script downloads the latest or specified snapshot to `BACKUP_RESTORE_DIR`, then calls the normal restore flow.

Scheduled backup (daily at 03:00):

```bash
chmod +x deploy/backup.sh deploy/reset-data.sh
cat > /etc/cron.d/lantu-backup <<'EOF'
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 3 * * * root /srv/lantu/deploy/backup.sh >> /var/log/lantu-backup.log 2>&1
EOF
```

By default `deploy/backup.sh` removes local snapshots older than 14 days. Set `BACKUP_KEEP=2` in `.env.production` to keep only the newest 2 local snapshots instead; this is recommended for a low-cost public beta together with a weekly reset:

```bash
BACKUP_KEEP=2
```

### Weekly public-beta reset

To clear trial data regularly, enable `deploy/reset-data.sh`. It takes a fresh full backup first, then removes the app data volume `lantu_data` and recreates the app container. Caddy's certificate volumes and `deploy/certs/` are left untouched. The reset aborts if the pre-reset backup fails.

```bash
cat > /etc/cron.d/lantu-reset <<'EOF'
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 4 * * 1 root /srv/lantu/deploy/reset-data.sh --yes >> /var/log/lantu-reset.log 2>&1
EOF
```

The example runs every Monday at 04:00. The script requires an explicit `--yes` to avoid accidental runs; local backup retention is controlled by `BACKUP_KEEP`.

### Restore

Stop the app first (Caddy can keep running), run the restore, then start:

```bash
cd /srv/lantu
docker compose --env-file .env.production -f docker-compose.prod.yml stop lantu
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --user node lantu \
  node server/restore.js "/backups/20260101-030000" --yes
docker compose --env-file .env.production -f docker-compose.prod.yml start lantu
```

Restore renames the current database and file directory to `.pre-restore-<time>` and keeps them; delete them once verified.

If `STORAGE_DRIVER=s3` is used, backups contain only the database; enable versioning/cross-region replication on object storage and restore from bucket snapshots.

### PostgreSQL and multiple instances

For multiple instances or larger data sets, configure external PostgreSQL and Redis in `.env.production`; the production compose file already passes `DATABASE_URL`, `REDIS_URL`, and `REDIS_PREFIX` to the container:

```bash
DATABASE_URL=postgres://lantu:change-me@postgres:5432/lantu
REDIS_URL=redis://redis:6379/0
REDIS_PREFIX=lantu:
```

- Every replica must share one PostgreSQL database, one Redis, and object storage (`STORAGE_DRIVER=s3`) or a shared `data` volume on the same host; put a load balancer or reverse proxy in front to distribute requests.
- Migrations run at startup; when several replicas start together, a PostgreSQL advisory lock serialises them.
- To run several app containers on one host, `docker compose ... up -d --build --scale lantu=2` works, but Caddy's default upstream is the `lantu` service name; configure explicit upstreams or an external load balancer if you need more.
- Keep Redis on a private network with authentication. If Redis is temporarily unreachable, the server falls back to per-instance limiting and delivery and keeps serving.

## 4. Routine maintenance

```bash
# status
docker compose --env-file .env.production -f docker-compose.prod.yml ps

# app logs (each API request is one JSON line: time/level/msg/id/method/path/status/ms/ip)
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f lantu

# Caddy access logs
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f caddy
```

### Monitoring

When signed in (or when reading from the server's own address), `/api/health` returns database counts, storage, headless renderer, and last backup status; unauthenticated visitors only get `ok`, `service`, and `version`. `/metrics` outputs Prometheus text format:

- `lantu_up`, `lantu_uptime_seconds`
- `lantu_users / projects / files / comments`
- `lantu_database_size_bytes`, `lantu_storage_size_bytes`
- process RSS / heap
- `lantu_renderer_available`
- `lantu_backup_ok`, `lantu_backup_age_seconds`, `lantu_backup_last_success_timestamp_seconds`
- `lantu_http_requests_total{method,status}`, `lantu_http_5xx_total`

When `METRICS_TOKEN=...` is set in `.env.production`, `/metrics` only accepts `Authorization: Bearer <token>`; when unset, it only allows direct reads from the server's own address — both the peer and client address must be loopback, for example accessing `127.0.0.1:8787` inside the container. Requests proxied through Caddy are rejected, and spoofing `X-Forwarded-For: 127.0.0.1` from an internal client does not count, preventing public exposure.

The repository includes an optional Prometheus + Alertmanager setup and startup guide in [`deploy/monitoring/README.en.md`](monitoring/README.en.md). Rules cover instance down, HTTP 5xx, backup failure/staleness and missing headless renderer. You can also connect an existing Prometheus, for example:

```yaml
scrape_configs:
  - job_name: lantu
    metrics_path: /metrics
    authorization:
      credentials: change-me-metrics-token
    static_configs:
      - targets: ["design.example.com"]
```

Suggested alerts:

- `up == 0`: service unreachable;
- `lantu_backup_age_seconds > 129600`: no successful backup for over 36 hours;
- `lantu_backup_ok == 0`: latest backup failed;
- `increase(lantu_http_5xx_total[5m]) > 0`: 5xx responses;
- `lantu_renderer_available == 0`: when pure-vector headless slicing is needed.

Logs go to stdout by default, and Docker limits them to 5 × 10 MB; connect Loki/ELK on the host if needed. Request logs are one JSON line each with time/level/method/path/status/ms/ip and never record tokens, passwords, or design content.

Upgrade:

```bash
cd /srv/lantu
git pull            # or re-upload the code
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Database migrations run automatically at startup. Take a backup before upgrading. See [`RELEASE.en.md`](../RELEASE.en.md) for the pre-release checklist and post-ICP cutover/rollback steps.

## 5. Secure defaults

- The app does not publish ports directly; only Caddy is public.
- `COOKIE_SECURE=1`, so session cookies travel only over HTTPS.
- `CORS_ORIGIN` is fixed to `https://your-domain` and no longer reflects arbitrary origins.
- Registration is closed by default; the first account creates the team and the rest join by invitation.
- Same-origin real-time notifications use HttpOnly cookies and never put session tokens in SSE URLs.
- Login sessions and API tokens are stored in the database only as SHA-256 hashes, so database or backups cannot be used to sign in directly; backups are unencrypted by default and encrypted when `BACKUP_ENCRYPTION_KEY` is set, see “Data and backups”.
- Share password failures lock for 60 seconds after 5 consecutive failures; uploaded active content such as HTML/SVG is forced to download, and only PNG/JPG/WebP/GIF/AVIF may display inline.
- Write endpoints are rate-limited by IP bucket: login/register 20/min, comments 60, uploads/shares/project creation 30, designs 120, other writes 180; exceeding returns 429 with `Retry-After`.
- The container entrypoint fixes ownership of `/data` and `/backups`, then runs the main process as `node` (uid 1000) via `gosu`; backup/restore commands explicitly pass `--user node`.
- Container logs rotate at 10 MB × 5 files.

## 6. FAQ

- **Certificate issuance fails**: confirm the domain resolves to this machine, ports 80/443 are open, and no other program is using 80/443. If ports 80/443 cannot be used for HTTP-01 validation, use DNS-01 instead (for example `acme.sh` + Tencent Cloud DNS), mount the certificate into Caddy, and restart Caddy after renewal.
- **Large uploads fail**: check `MAX_UPLOAD_BYTES` in `.env.production` and any request body limits in the reverse proxy or cloud provider. The page message “File exceeds server limit” (413) means `MAX_UPLOAD_BYTES` was exceeded. Also check volume space: files are streamed to `/data/upload-tmp/` before being stored (with object storage they are also written to disk first and then uploaded to the bucket), so they do not use memory but need enough disk space for the file.
- **Backup directory permissions**: backup and restore commands run as the `node` user (uid 1000) inside the container, so `backups/` is written by that user; mind directory permissions when host cron jobs read or clean it.
- **Changing domains**: change `DOMAIN` in `.env.production` and restart; certificates are re-issued and existing data is unaffected.

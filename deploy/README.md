简体中文 | [English](README.en.md)

# 部署（Docker + Caddy + HTTPS）

这份说明把蓝兔放到一台可公网访问的服务器上。Caddy 负责自动申请/续期 HTTPS 证书，应用只监听容器内网 `8787`，不直接暴露。

## 0. 本机预演

不想先碰服务器时，可以在本机用普通 compose（HTTP，不加 Caddy）：

```bash
docker compose up -d --build
# 打开 http://localhost:8787
```

本机 compose 与下面的正式编排共用同一个 compose 项目名和数据卷（compose 里的卷键为 `data`，Docker 里的实际卷名是 `lantu_data`），但不会设置 `COOKIE_SECURE`/`CORS_ORIGIN` 到正式域名，适合验收页面和接口；正式上线仍用下面的 prod compose。

## 0.1 Headless 切图与镜像大小

生产镜像默认 **不带** Chromium，镜像小、首次构建快；底板裁剪（蓝湖/Figma 预览/位图）和 CLI 全部可用，纯矢量画板的 `renderMode=full` 会返回 `501 renderer_unavailable`。组件库的卡片真实位图预览也依赖 Headless：`/api/components/preview/:key` 会渲染代表画板并裁剪候选区域；没有 Chromium 时页面自动回退到 SVG 结构预览，不影响候选挖掘、确认和导出。

需要 Headless 重绘时，在 `.env.production` 里设置：

```bash
WITH_CHROMIUM=1
# 国内服务器可以换镜像源，明显加快首次构建
APT_MIRROR=mirrors.aliyun.com
```

然后重新构建：

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Chromium 依赖安装后约 800 MB，镜像解压后约 1.5 GB，首次构建需要下载约 200 MB；服务器建议至少 2 核 2 GB。构建完成后 `renderer.available` 应为 `true`；从公网访问 `/api/health` 只得到 `ok`、`service`、`version`，完整状态要在容器里读：

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T lantu \
  node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>r.json()).then(h=>console.log(h.renderer))"
```

如果服务器已经装了 Chromium，可以保持 `WITH_CHROMIUM=0`，并在 compose 的 `environment` 里手动加 `RENDER_ENABLED=1` 和 `CHROME_PATH=/usr/bin/chromium`。

## 0.2 Webhook 出站

- 容器需要能访问 Webhook URL（飞书/企微/钉钉的 HTTPS 域名，或内网 CI 地址）；
- 默认拒绝回环/内网/链路本地/云元数据地址；内网接收器需要：

```bash
WEBHOOK_ALLOW_PRIVATE=1
```

- compose 会把 `PUBLIC_BASE_URL` 设为 `https://${DOMAIN}`，Webhook 文本消息里的项目链接用它；
- 超时 `WEBHOOK_TIMEOUT_MS`（默认 5000），重试基数 `WEBHOOK_RETRY_MS`（默认 2000，最多 3 次）。

## 0.3 Figma 插件

- Figma 桌面版 → Plugins → Development → Import plugin from manifest，选择 `figma-plugin/manifest.json`；
- 在项目设置 → 开发者创建带「允许写入」的 Token；
- 插件把选中的画板导出为 PNG + 文字/形状图层，发送到 `/api/plugin/designs`；
- 验证 Token 后插件调用 `GET /api/plugin/designs` 列出项目现有设计稿；选择其中一个即覆盖更新，旧版自动进入版本历史；
- `/api/plugin/*` 对插件 iframe 返回 `Access-Control-Allow-Origin: *`，只接受 Bearer Token，不接受登录 Cookie；不需要额外改 `CORS_ORIGIN`；
- 一次最多 20 张画板，每张最多 500 个图层。

## 0.4 CI

- `ci/relay-github.js` 是独立的小服务：校验 Lantu HMAC，然后调用 GitHub `repository_dispatch`；
- GitHub Token 只放在 relay，不要放进 Lantu；
- Jenkins 可以直接用 Generic Webhook Trigger 的 token URL；
- CI 里的 `lantu pull` 用只读/下载 Token，不需要写入权限；
- 具体配置见 `ci/README.md`。

## 1. 准备

- 一台 Linux 服务器（2 核 2 GB 起步），已安装 Docker 与 Compose 插件。
- 一个域名，例如 `design.example.com`。
- DNS：给域名添加 `A` 记录（有 IPv6 再加 `AAAA`）指向服务器公网 IP。
- 防火墙/安全组放行 **80** 和 **443**（80 用于证书验证和跳转）。

## 2. 第一次部署

在服务器上把项目放到 `/srv/lantu`（或任意目录），然后：

```bash
cd /srv/lantu
cp .env.production.example .env.production
# 编辑 .env.production，至少把 DOMAIN 改成你的域名
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

查看状态：

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f lantu
```

`lantu` 应为 `healthy`，`caddy` 为 `running`。证书首次签发需要几十秒，失败时看 `logs caddy`（通常是 DNS 未生效或 80/443 不通）。

打开 `https://你的域名`，用邮箱 + 密码注册**第一个账号**。这个账号会成为团队所有者；之后默认关闭注册，靠邀请加入。

## 3. 数据与备份

默认数据都在 Docker 卷 `data`（实际卷名 `lantu_data`，挂载到容器内 `/data`）：SQLite 数据库 + 本地上传的原始文件。备份目录映射到宿主机的 `./backups`。设置 `DATABASE_URL` 后数据库放在外部 PostgreSQL，卷里只保留本地文件与缓存。

手动备份：

```bash
cd /srv/lantu
STAMP=$(date +%Y%m%d-%H%M%S)
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T --user node lantu \
  node server/backup.js "/backups/$STAMP"
```

会得到 `backups/<时间>/lantu.sqlite`、`files/` 和 `manifest.json`。备份是 SQLite 在线快照，服务运行时也可以做；使用 PostgreSQL 时得到 `lantu.dump`（`pg_dump --format=custom`），恢复脚本使用 `pg_restore`。同时会在 `/data/backup-status.json` 写入最近一次备份状态，供 `/api/health` 和 `/metrics` 读取。

不修改线上数据的恢复演练：

```bash
deploy/backup-drill.sh --yes
```

它会创建一份 `backups/drill-<时间>` 备份，在临时容器/临时目录里用 `server/restore.js` 恢复 SQLite 备份，校验 `PRAGMA integrity_check`、迁移记录以及账号/项目/评论/设计稿计数是否与线上一致，结束后清理临时目录（PostgreSQL 备份会提示改用 `pg_restore` 临时库核对）。

备份默认不加密，里面有账号、密码哈希、评论和原始设计文件：`./backups` 请放在加密的磁盘上并限制读取权限，上传到 S3 兼容桶时给桶开服务端加密和访问控制。也可以在 `.env.production` 设置 `BACKUP_ENCRYPTION_KEY` 让备份用 AES-256-GCM 加密，恢复时必须设置同一个口令。详见 [`SERVER.md`](../SERVER.md)「备份与恢复」。

### 异地备份（S3 兼容）

在 `.env.production` 填：

```bash
BACKUP_S3_BUCKET=lantu-backups
BACKUP_S3_REGION=oss-cn-hangzhou
BACKUP_S3_ENDPOINT=https://oss-cn-hangzhou.aliyuncs.com
BACKUP_S3_ACCESS_KEY=...
BACKUP_S3_SECRET_KEY=...
BACKUP_S3_PREFIX=lantu-backups/
BACKUP_REMOTE_KEEP=30
```

之后每次 `backup.sh` 会自动把整份备份上传到 `s3://bucket/prefix/<时间>/`，manifest 最后上传；远端只保留最近 30 份。S3 凭据只给备份进程，不写日志。

### 从异地恢复

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml stop lantu
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --user node \
  -e BACKUP_RESTORE_DIR=/backups/remote-restore lantu \
  node server/restore-remote.js --yes
docker compose --env-file .env.production -f docker-compose.prod.yml start lantu
```

也可以指定某一版：`node server/restore-remote.js 2026-11-24T03-00-00-000Z --yes`。脚本会下载最新/指定快照到 `BACKUP_RESTORE_DIR`，再调用正常恢复流程。

定时备份（每天 03:00）：

```bash
chmod +x deploy/backup.sh deploy/reset-data.sh
cat > /etc/cron.d/lantu-backup <<'EOF'
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 3 * * * root /srv/lantu/deploy/backup.sh >> /var/log/lantu-backup.log 2>&1
EOF
```

`deploy/backup.sh` 默认清理 14 天前的本机快照；在 `.env.production` 设置 `BACKUP_KEEP=2` 后，改为只保留最近 2 份本机快照。低成本公测体验站建议配合每周重置使用较小的值，例如：

```bash
BACKUP_KEEP=2
```

### 公测每周重置数据

需要定期清空体验数据时，可以启用 `deploy/reset-data.sh`。它会先做一次完整备份，再删除应用数据卷 `lantu_data` 并重新创建应用容器；Caddy 的证书卷和 `deploy/certs/` 不会被删除。重置前备份失败会中止重置。

```bash
cat > /etc/cron.d/lantu-reset <<'EOF'
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 4 * * 1 root /srv/lantu/deploy/reset-data.sh --yes >> /var/log/lantu-reset.log 2>&1
EOF
```

上面的例子是每周一 04:00 重置。脚本要求显式传入 `--yes`，避免误执行；本机备份保留数量由 `BACKUP_KEEP` 控制。

### 恢复

先停应用（Caddy 可以继续跑），执行恢复，再启动：

```bash
cd /srv/lantu
docker compose --env-file .env.production -f docker-compose.prod.yml stop lantu
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --user node lantu \
  node server/restore.js "/backups/20260101-030000" --yes
docker compose --env-file .env.production -f docker-compose.prod.yml start lantu
```

恢复会把当前数据库和文件目录改名成 `.pre-restore-<时间>` 保留下来，确认无误后可自行删除。

如果使用 `STORAGE_DRIVER=s3`，备份只包含数据库；对象存储请开启版本控制/跨区域复制，恢复时用桶的快照。

### PostgreSQL 与多实例

需要多实例或更大数据量时，在 `.env.production` 配置外部 PostgreSQL 和 Redis，并把 `docker-compose.prod.yml` 中的环境变量原样传进容器（已支持 `DATABASE_URL`、`REDIS_URL`、`REDIS_PREFIX`）：

```bash
DATABASE_URL=postgres://lantu:change-me@postgres:5432/lantu
REDIS_URL=redis://redis:6379/0
REDIS_PREFIX=lantu:
```

- 所有实例共享同一个 PostgreSQL 数据库、同一个 Redis，以及对象存储（`STORAGE_DRIVER=s3`）或同一台主机上的共享 `data` 卷；前面用负载均衡/反向代理分发请求。
- 启动时自动执行迁移；多个实例同时启动会用 PostgreSQL advisory lock 串行执行。
- 需要在同一台主机上运行多个应用容器时，可以 `docker compose ... up -d --build --scale lantu=2`，但 Caddy 默认只连 `lantu` 服务名，按需改成显式上游或使用外部负载均衡。
- Redis 只放在内网并启用认证；Redis 不可达时服务回退为单实例限流与推送，仍可继续服务。

## 4. 日常维护

```bash
# 状态
docker compose --env-file .env.production -f docker-compose.prod.yml ps

# 应用日志（每条 API 请求是一行 JSON：time/level/msg/id/method/path/status/ms/ip）
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f lantu

# Caddy 访问日志
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f caddy
```

### 监控

登录后（或从服务器自己的地址读取时），`/api/health` 返回数据库计数、存储、Headless 渲染器和最近一次备份状态；未登录的访客只得到 `ok`、`service`、`version`。`/metrics` 输出 Prometheus 文本格式：

- `lantu_up`、`lantu_uptime_seconds`
- `lantu_users / projects / files / comments`
- `lantu_database_size_bytes`、`lantu_storage_size_bytes`
- 进程 RSS / heap
- `lantu_renderer_available`
- `lantu_backup_ok`、`lantu_backup_age_seconds`、`lantu_backup_last_success_timestamp_seconds`
- `lantu_http_requests_total{method,status}`、`lantu_http_5xx_total`

在 `.env.production` 设置 `METRICS_TOKEN=...` 后，`/metrics` 只接受 `Authorization: Bearer <token>`；不设置时只允许从服务器自己的地址直接读取——连接对端和客户端地址都得是回环，例如在容器里访问 `127.0.0.1:8787`；经过 Caddy 反代的请求会被拒绝，内网客户端伪造 `X-Forwarded-For: 127.0.0.1` 也不算，避免公网裸奔。

仓库自带可选的 Prometheus + Alertmanager 配置与一键启动说明，见 [`deploy/monitoring/README.md`](monitoring/README.md)。告警规则包含实例不可达、HTTP 5xx、备份失败/过期和 Headless 渲染器缺失。也可以自行接入已有 Prometheus，示例：

```yaml
scrape_configs:
  - job_name: lantu
    metrics_path: /metrics
    authorization:
      credentials: change-me-metrics-token
    static_configs:
      - targets: ["design.example.com"]
```

建议告警：

- `up == 0`：服务不可达；
- `lantu_backup_age_seconds > 129600`：超过 36 小时没有成功备份；
- `lantu_backup_ok == 0`：最近一次备份失败；
- `increase(lantu_http_5xx_total[5m]) > 0`：出现 5xx；
- `lantu_renderer_available == 0`：如果需要纯矢量 Headless 切图。

日志默认写到 stdout，Docker 已限制为 5 × 10MB；宿主机可再接 Loki/ELK。请求日志每条一行 JSON，包含 time/level/method/path/status/ms/ip，不记录 token、密码和设计稿内容。

升级：

```bash
cd /srv/lantu
git pull            # 或重新上传代码
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

数据库迁移在启动时自动执行。升级前建议先做一次备份。公网开放前的检查清单与备案通过后的切换、回滚步骤见 [`RELEASE.md`](../RELEASE.md)。

## 5. 安全默认值

- 应用不直接发布端口，只由 Caddy 反代。
- `COOKIE_SECURE=1`，会话 Cookie 只走 HTTPS。
- `CORS_ORIGIN` 固定为 `https://你的域名`，不再反射任意来源。
- 注册默认关闭，第一个账号创建团队，其余靠邀请。
- 同源实时通知使用 HttpOnly Cookie，不把会话 token 放进 SSE URL。
- 登录会话和 API 令牌在数据库里只存 SHA-256 哈希，拿到数据库或备份也登录不了；备份默认不加密；设置 `BACKUP_ENCRYPTION_KEY` 后加密，见「数据与备份」。
- 分享密码连续失败 5 次锁定 60 秒；上传的 HTML/SVG 等主动内容强制下载，只有 PNG/JPG/WebP/GIF/AVIF 允许内联预览。
- 写接口按 IP 分桶限流：登录/注册 20 次/分，评论 60，上传/分享/建项目 30，设计稿 120，其他写接口 180；超限返回 429 + `Retry-After`。
- 容器入口先修正 `/data`、`/backups` 归属，再用 `gosu` 以 `node`（uid 1000）运行主进程；备份/恢复命令显式加 `--user node`。
- 容器日志按 10 MB × 5 份轮转。

## 6. 常见问题

- **证书签发失败**：确认域名解析到本机、80/443 放行、没有别的程序占用 80/443。如果 80/443 无法用于 HTTP-01 验证，可以改用 DNS-01 申请证书（例如 `acme.sh` + 腾讯云 DNS），把证书挂载给 Caddy，并在续期后重启 Caddy。
- **上传大文件失败**：检查 `.env.production` 的 `MAX_UPLOAD_BYTES`，以及反代/云厂商是否有请求体上限。页面提示“文件超过服务端上限”（413）就是超过了 `MAX_UPLOAD_BYTES`。另外看数据卷的空间：文件是边收边写到 `/data/upload-tmp/` 再存起来的（用对象存储时也是先落盘再传到桶里），不占内存，但要占得下这个文件的磁盘空间。
- **备份目录权限**：备份和恢复命令以容器内 `node` 用户（uid 1000）运行，`backups/` 由该用户写入；宿主机定时任务读取/清理时注意目录权限。
- **换域名**：改 `.env.production` 的 `DOMAIN` 后重启；证书会重新签发，原有数据不受影响。

# 部署（Docker + Caddy + HTTPS）

这份说明把蓝兔放到一台可公网访问的服务器上。Caddy 负责自动申请/续期 HTTPS 证书，应用只监听容器内网 `8787`，不直接暴露。

## 0. 本机预演

不想先碰服务器时，可以在本机用普通 compose（HTTP，不加 Caddy）：

```bash
docker compose up -d --build
# 打开 http://localhost:8787
```

本机 compose 与下面的正式编排共用同一个 compose 项目名和数据卷（`yuntu-data`），但不会设置 `COOKIE_SECURE`/`CORS_ORIGIN` 到正式域名，适合验收页面和接口；正式上线仍用下面的 prod compose。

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
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T yuntu \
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

## 0.5 可选 AI 命名

默认关闭。下面的变量写进 `.env.production`，编排会把它们传进容器。推荐先接一个 OpenAI-compatible 端点：

```bash
AI_NAMING_URL=https://api.openai.com/v1/chat/completions
AI_NAMING_KEY=...
AI_NAMING_MODEL=gpt-4.1-mini
```

也可以使用 Anthropic：

```bash
ANTHROPIC_API_KEY=...
ANTHROPIC_MODEL=...
```

开启后组件库工具栏会出现「AI 命名」，按批为候选生成名称并缓存到 `component_ai_names`。只发送候选名、路径、尺寸和 token，不发送设计图片或文件内容；单次最多 24 个候选。未配置时入口自动隐藏。

## 1. 准备

- 一台 Linux 服务器（2 核 2 GB 起步），已安装 Docker 与 Compose 插件。
- 一个域名，例如 `design.example.com`。
- DNS：给域名添加 `A` 记录（有 IPv6 再加 `AAAA`）指向服务器公网 IP。
- 防火墙/安全组放行 **80** 和 **443**（80 用于证书验证和跳转）。

## 2. 第一次部署

在服务器上把项目放到 `/srv/lanhu`（或任意目录），然后：

```bash
cd /srv/lanhu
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

数据都在 Docker 卷 `yuntu-data`（`/data`）：SQLite 数据库 + 本地上传的原始文件。备份目录映射到宿主机的 `./backups`。

手动备份：

```bash
cd /srv/lanhu
STAMP=$(date +%Y%m%d-%H%M%S)
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T --user node yuntu \
  node server/backup.js "/backups/$STAMP"
```

会得到 `backups/<时间>/yuntu.sqlite`、`files/` 和 `manifest.json`。备份是 SQLite 在线快照，服务运行时也可以做；同时会在 `/data/backup-status.json` 写入最近一次备份状态，供 `/api/health` 和 `/metrics` 读取。

备份没有加密，里面有账号、密码哈希、评论和原始设计文件：`./backups` 请放在加密的磁盘上并限制读取权限，上传到 S3 兼容桶时给桶开服务端加密和访问控制。详见 [`SERVER.md`](../SERVER.md)「备份与恢复」。

### 异地备份（S3 兼容）

在 `.env.production` 填：

```bash
BACKUP_S3_BUCKET=yuntu-backups
BACKUP_S3_REGION=oss-cn-hangzhou
BACKUP_S3_ENDPOINT=https://oss-cn-hangzhou.aliyuncs.com
BACKUP_S3_ACCESS_KEY=...
BACKUP_S3_SECRET_KEY=...
BACKUP_S3_PREFIX=yuntu-backups/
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

定时备份（每天 03:00，保留 14 天本机副本）：

```bash
chmod +x deploy/backup.sh
echo '0 3 * * * root /srv/lanhu/deploy/backup.sh' > /etc/cron.d/yuntu-backup
```

### 恢复

先停应用（Caddy 可以继续跑），执行恢复，再启动：

```bash
cd /srv/lanhu
docker compose --env-file .env.production -f docker-compose.prod.yml stop lantu
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --user node yuntu \
  node server/restore.js "/backups/20260101-030000" --yes
docker compose --env-file .env.production -f docker-compose.prod.yml start lantu
```

恢复会把当前数据库和文件目录改名成 `.pre-restore-<时间>` 保留下来（文件名以 `lantu.pre-restore-` 开头；改名之前的版本写的是 `yuntu.pre-restore-`），确认无误后可自行删除。

如果使用 `STORAGE_DRIVER=s3`，备份只包含数据库；对象存储请开启版本控制/跨区域复制，恢复时用桶的快照。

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

在 `.env.production` 设置 `METRICS_TOKEN=...` 后，`/metrics` 只接受 `Authorization: Bearer <token>`；不设置时只允许从服务器自己的地址直接读取——连接对端和客户端地址都得是回环，例如在容器里访问 `127.0.0.1:8787`；经过 Caddy 反代的请求会被拒绝，内网客户端伪造 `X-Forwarded-For: 127.0.0.1` 也不算，避免公网裸奔。

Prometheus 示例：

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
- `lantu_renderer_available == 0`：如果需要纯矢量 Headless 切图。

日志默认写到 stdout，Docker 已限制为 5 × 10MB；宿主机可再接 Loki/ELK。请求日志每条一行 JSON，包含 time/level/method/path/status/ms/ip，不记录 token、密码和设计稿内容。

升级：

```bash
cd /srv/lanhu
git pull            # 或重新上传代码
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

数据库迁移在启动时自动执行。升级前建议先做一次备份。

会话令牌改为只存哈希的那次升级，会在服务启动时清掉之前的全部会话，每个人重新登录一次（只有这一次升级需要）。

## 5. 安全默认值

- 应用不直接发布端口，只由 Caddy 反代。
- `COOKIE_SECURE=1`，会话 Cookie 只走 HTTPS。
- `CORS_ORIGIN` 固定为 `https://你的域名`，不再反射任意来源。
- 注册默认关闭，第一个账号创建团队，其余靠邀请。
- 旧的免密设备登录关闭（`AUTH_ALLOW_DEVICE=0`）。
- 同源实时通知使用 HttpOnly Cookie，不把会话 token 放进 SSE URL。
- 登录会话和 API 令牌在数据库里只存 SHA-256 哈希，拿到数据库或备份也登录不了；备份文件本身没有加密，见「数据与备份」。
- 分享密码连续失败 5 次锁定 60 秒；上传的 HTML/SVG 等主动内容强制下载，只有 PNG/JPG/WebP/GIF/AVIF 允许内联预览。
- 写接口按 IP 分桶限流：登录/注册 20 次/分，评论 60，上传/分享/建项目 30，设计稿 120，其他写接口 180；超限返回 429 + `Retry-After`。
- 容器入口先修正 `/data`、`/backups` 归属，再用 `gosu` 以 `node`（uid 1000）运行主进程；备份/恢复命令显式加 `--user node`。
- 容器日志按 10 MB × 5 份轮转。

## 6. 常见问题

- **证书签发失败**：确认域名解析到本机、80/443 放行、没有别的程序占用 80/443。
- **上传大文件失败**：检查 `.env.production` 的 `MAX_UPLOAD_BYTES`，以及反代/云厂商是否有请求体上限。页面提示“文件超过服务端上限”（413）就是超过了 `MAX_UPLOAD_BYTES`。另外看数据卷的空间：文件是边收边写到 `/data/upload-tmp/` 再存起来的（用对象存储时也是先落盘再传到桶里），不占内存，但要占得下这个文件的磁盘空间。
- **备份目录权限**：`backups/` 由容器内 root 写入，宿主机定时任务读取/清理时注意权限。
- **换域名**：改 `.env.production` 的 `DOMAIN` 后重启；证书会重新签发，原有数据不受影响。

## 7. 本机演练记录（2026-11-22）

- 备份：`node server/backup.js R:\Temp\p4-backup` 生成 SQLite 在线快照 + files + manifest。
- 恢复：连续执行两次 `node server/restore.js <备份> --yes`，第二次正确生成 `lantu.pre-restore-<时间>.sqlite` 和 `files.pre-restore-<时间>`。
- 恢复后校验：users/projects/designs/comments/events/shares 数量与源库一致。
- 恢复后启动：`127.0.0.1:8791` health=200，owner 会话 `/api/me` 正常，项目列表返回 1 个项目。
- 生产镜像（`WITH_CHROMIUM=0`）：约 555 MB；容器 healthy，`renderer.available=false`；底板切图、缓存、download 权限和 CLI 在容器内通过。
- 生产镜像（`WITH_CHROMIUM=1`，`APT_MIRROR=mirrors.huaweicloud.com`）：镜像约 1.5 GB（压缩层约 400 MB），容器内 Chromium 156 / WQY 中文字体；`renderer.available=true`；纯矢量 `renderMode=full` 输出 750×1624，中文、卡片、圆角和边框正常。
- 容器启动：`/api/health` 200、首页 200、开放注册时 `/api/auth/register` 成功创建账号。
- compose：`docker compose --env-file .env.production.example -f docker-compose.prod.yml config` 通过；`FIGMA_CACHE_BYTES`、`SLICE_CACHE_BYTES` 已加入生产环境变量，`WITH_CHROMIUM`、`APT_MIRROR` 已加入构建参数。
- Headless 切图：纯矢量画板 `renderMode=full` 输出 750×1624，文字、卡片、圆角和边框正常；底板模式 1x/2x/3x、缓存命中、download 权限和 CLI 全部通过。
- 像素对比：同一画板的浏览器 PNG 导出 vs 服务端 Headless 2x 截图，750×1624 同尺寸，平均差 0.12/255，差值 >16 的像素 0.22%。
- 核心云端链路（2026-11-24）：真实注册/登录 → 新建项目 → 一次上传 `medium-complex.fig` + `login.sketch` → 共 6 张画板、标注模式打开 → 云端 2 份设计稿和 2 个原文件落库 → 生成分享链接；`cloud-flow` 全部通过。`.fig` 本地文件上传已开放；云端项目上传时会等待服务端确认设计稿保存完成再关闭弹窗，提示“已保存在本机和云端”，避免关页丢同步。重新上传同名文件会复用原设计稿 id：设计稿仍为 2 份、原评论保留、画板恢复为 6 张，不会在云端多出一份重复稿。删除设计稿时会同时清理它的评论和归档版本，其他设计稿的评论保留；彻底删除项目时，通知里指向该项目的死链也会一起清理。超过 30 天的回收站项目会在服务启动、每 6 小时后台任务或打开回收站时自动彻底删除，文件 blob 同步移除。项目进回收站后，它的通知和未读数暂时隐藏；恢复项目后原通知重新出现。恢复一致性：回收站期间项目/设计/文件/评论/分享/Token/Webhook/搜索全部不可用；恢复后全部回来，收藏仍在；彻底删除后分享 404、Token 401、搜索为空。审计：删除/恢复事件在项目恢复后仍可查，手动彻底删除保留操作人，30 天自动清理记为 `project.auto_purged` 且无操作人。彻底删除后检查 projects/project_members/project_stars/files/designs/design_versions/design_search/comments/shares/notifications/api_tokens/webhooks/webhook_deliveries 全部为 0，blob 为 0，只保留 events 审计。
- 云端同 id 更新（2026-11-25）：本机已缓存的设计稿在服务端被 CLI 或另一台机器更新后，重新打开项目会提示「已从云端更新 1 个设计稿」并拉取新文字/颜色；版本对比和交付看板随即读到新内容，不再停留在本机旧缓存。服务端删除的设计稿会同步从本机缓存移除（只处理带云端时间戳的副本），纯本地未上传稿保留。
- 多人实时刷新（2026-11-25）：两个账号、两个浏览器打开同一真实项目；同事保存新版本、发评论、恢复版本后，另一个已打开的项目无需刷新即更新画布和评论标记，正在看的画板保持不变；刷新后评论仍只有 1 条，没有临时 id 造成的重复。
- 审批与交付看板（2026-11-25）：负责人打开交付看板时显示「评论待处理 1 / 已通过 0」；验收人在另一端通过评论后，看板自动变为「评论待处理 0 / 已通过 1」，卡片显示「评论已清 1」，切到「有未处理评论」筛选后列表为空，不需要关闭重开。
- 版本并发（2026-11-25）：12 次并发恢复、20 次并发保存全部返回 200；版本号连续且无重复，保存的 20 个版本内容全部保留，当前设计为其中一次写入；两个浏览器同时恢复不同版本后，画布和版本列表收敛到同一状态，当前画板不跳转。
- 资源与交付联动（2026-11-25）：真实 5 板 `.fig` 中设计内资源库为 12 色/6 种字体，团队资源库按项目筛选后同为 12/6，来源都指向该项目和设计稿；把一层填充改成 `#FF00AA` 后下一次资源读取立即出现，并保留来源。项目删除进回收站后资源库和交付接口都不可见，恢复后资源、颜色来源和交付清单一起回来。
- 团队资源缓存（2026-11-25）：100 个设计稿/601 个颜色的临时项目首次汇总 26ms、168KB，第二次命中缓存 4ms 且 `generatedAt` 不变；修改其中一个设计稿后修订号变化，下一次请求 `cached=false`，新颜色立即出现。真实团队资源测试同时验证首次 `cached=false`、重复读取 `cached=true`、保存后 `cached=false` 再回到 `cached=true`，搜索/项目筛选/来源跳转/导出不受影响。
- 登录与批量导入（2026-11-27）：密码登录页直接调用服务端登录，`member@example.com` 登录后 `online=true`、云端 token 写入、工作台只显示该账号有权限的 1 个项目，团队资源和组件库正常打开且不再提示需要登录；批量导入弹窗可加入蓝湖项目链接，`login.sketch` 通过队列解析并创建项目（1 个画板），导入成功后测试项目已删除；蓝湖 `teams` / `team-projects` 接口用 mock 数据验证通过，未登录/无 Cookie 返回 400/401。
- 组件候选库（2026-11-25）：真实 72 板/21,708 图层 Ant Design Kit 在线导入后，从 `designs.payload` 扫描 3,032 个组合，得到 383 个候选（高 21 / 中 176 / 低 186），约 0.15 秒；`/api/components` 第二次命中缓存并写入 `component_snapshots`，服务重启后仍返回 `cached=true` 和同一 `generatedAt`。页面默认显示 21 个高置信，按同名同尺寸展示合并为 16 组；切换中置信变 197 个候选、138 组；搜索「下拉菜单」得到 2 个，项目筛选和来源跳转正常，勾选「隐藏嵌套」可隐藏 7 个高置信嵌套项；卡片按真实宽高比用图层几何生成 SVG 结构预览；忽略一个候选后卡片从 16 变 15，开启「显示已忽略」可恢复，恢复后回到 16，忽略状态写入 `component_feedback`；点卡片打开详情，能看到图层几何预览、样式 token、变体、全部来源，并可复制候选 JSON；勾选两张卡片合并为「合并测试组件」后卡片从 16 变 15，卡片显示「手动合并 4」，拆分后回到 16，分组写入团队共享的 `component_shared_groups` / `component_shared_group_members`，服务重启后仍存在；点「确认组件」后显示「已确认」，勾选「只看已确认」只剩该组，取消后回到 16 组，确认状态写入团队共享的 `component_shared_confirmations`，忽略不会撤销团队确认；勾选「只看已确认」后导出 JSON / Markdown，JSON 含组件名称、尺寸、token、变体和来源，Markdown 含汇总表格和逐组件来源，未确认时导出会提示先确认；卡片从 `/api/components/preview/:key` 拉取真实 PNG，首个 112×22 预览返回 `naturalWidth=112`，其余图片按需懒加载，失败时回退 SVG；候选展示名已去掉「备份」等复制后缀和句末标点，例如「源列表备份」显示为「源列表」；详情里的变体显示「默认/配色/字体」标签和「判定依据」（语义名、复用次数、结构簇、嵌套）；第二个账号通过邀请加入团队并加入项目后，能看到同一确认和分组，该账号忽略候选不影响负责人视图，团队确认仍在；viewer 的 `canEdit=false`，确认/合并/建议合并/拆分均返回 403，忽略仍可用；owner 的确认、合并、拆分、建议合并、AI 命名都写入团队审计；只读态 UI 隐藏复选框、确认和建议合并按钮，保留详情、导出和个人忽略；迁移 `033_component_shared` 会尽力回填旧的按用户数据；Esc 先关详情再关组件库，桌面打开聚焦搜索、移动端聚焦关闭按钮，关闭后焦点回到触发位置，390px 工具栏会换行不横向溢出；组件库 JSON 1.3MB 在 gzip 后约 85KB，响应带 `Vary: Accept-Encoding`；点「应用建议合并」持久化 4 组高置信同名分组并清理成功，分组 `source=auto`；AI 命名用本地 mock provider 验证 3 个候选，名称变为「AI Button/Primary」，真实环境未配置 provider 时入口隐藏；项目 API 返回 1 个已确认组件，设计交付 JSON `componentsCount=1`，交付 ZIP 为 `application/zip` 且包含组件清单，CLI `components` 可直接查看。合成 API 测试验证未登录 401、候选 high 4 次使用/2 个变体、修订号缓存、分组创建/读取/拆分、确认/取消确认、双账号团队共享和个人忽略隔离、建议合并持久化、AI 命名、交付组件清单和 gzip 压缩；真实浏览器 390px 无横向溢出。
- 回收站与审批（2026-11-25）：项目开启评论审批并带「待审批 + 已通过」两条评论，删除进回收站后项目/设计/分享/Token/搜索/资源/交付全部不可用；恢复后审批开关仍为开，两条评论状态仍为 `open`/`approved`，交付清单 `ok` 和 2 条评论恢复，资源库颜色数与删除前一致。
- 插件导入联动（2026-11-25）：用插件写入 Token 通过 `/api/plugin/designs` 导入 1 板/3 图层设计，颜色 `#2878FF`、`#1F2126` 和字体 `Inter 22` 立即进入团队资源库并保留项目/设计来源；交付接口返回 1 板/3 图层、`checklist.ok=true`，看板显示「可以交付」。同 id 再导入一次只新增 1 个版本，新颜色 `#FF00AA` 也能被资源库读到。
- 审批分享页（2026-11-25）：项目开启审批后生成分享链接，访客页同时显示「待审批」和「已通过」两条评论，分别带 `is-open` / `is-approved` 徽标和验收人姓名；只显示成员名，不暴露登录账号。
- 分享生命周期（2026-11-25）：密码 + 允许下载 + 历史版本 + 水印 + 一条待审批/一条已通过的分享，项目进回收站后无密码和有密码访问都返回 404，资源库同步隐藏；恢复后密码、下载、版本、水印、审批状态、历史版本和资源来源全部保留，访客页可切到版本 1 查看只读历史且水印仍在；彻底删除后分享链接 404、资源库不再出现该项目和颜色。
- 权限收紧（2026-11-25）：成员以 manager 身份创建的写 Token 在降为 viewer 后，读取和交付仍 200，但设计稿写入与插件导入均为 403；批量移出项目后 Token 立即 401、资源库隐藏、交付不可用，而公开分享链接和负责人的 Webhook/Token/交付保持正常；重新批量加入为 viewer 后只读恢复、写入仍 403；移出团队后 Token 也立即 401。
- 成员变更通知（2026-11-25）：项目成员被 @ 和指派审批时会收到 `comment.mentioned`/`comment.review`；被移出项目后，项目通知和未读数变为 0，旧的 @/审批通知隐藏，本人审批返回 403，负责人仍可通过；Webhook 是项目配置，移除成员后新的评论和审批仍正常投递，累计 4 条记录全部成功。
- 批量权限与搜索（2026-11-25）：项目访问矩阵可批量调整/移出，CSV 导出保留当前筛选和最新角色；成员被移出项目或团队后搜索不再返回该项目/设计稿，重新加入为 viewer 后搜索结果恢复，但仍不能写入。
- 项目复制第一版（2026-11-25）：源项目 2 稿/1 原始文件/1 条评论/1 个分享/1 个 Webhook/1 个 Token/审批开/已收藏，复制后新项目 2 稿/1 文件，设计稿 id 全部换新，正文取自最新版本；评论 0、分享/Webhook 为空、Token 0、审批关闭、收藏 false，成员只有复制人。副本搜索和资源库来源指向新项目；原始文件字节一致且复用同一 blob。关闭 `includeFiles` 时新项目 0 文件、仍有 2 稿。源项目彻底删除后副本文件仍可下载，副本再彻底删除后 blob 才清零。真实浏览器项目页菜单和工作台卡片菜单各复制一次，均约 163ms 跳到/刷新到副本，2 张画板正常渲染，无控制台错误。
- 团队级系统审计（2026-11-25）：两个团队各自创建项目，团队 A 管理员查看审计只出现 A 的事件，不出现 B 的项目；普通成员访问 A 审计返回 403，A 管理员访问 B 审计返回 404，未登录 401。A 的源项目删除并彻底删除后，`project.purged` 仍留在团队审计里，按 `kind=project.purged`、`project=audit-source`、`actor` 和未来日期筛选结果正确；分页 2/2 条、`hasMore` 正常。真实浏览器 `#/admin/audit` 显示 43 条历史事件、54 种操作选项，按「更新设计稿」筛选后 20 条全部同类，未来日期显示空态，无控制台错误。迁移 `027_event_team` 已在本地库回填项目事件；单团队部署会把无法归属的历史事件归到唯一团队。
- 搜索分页（2026-11-25）：同一项目 23 个「翻页」设计稿，设计稿分页 10/10/3 条，第三页 `designHasMore=false`，三页合并去重后正好 23 条；项目分页 `projectLimit=1` 时两页各 1 条、`projectTotal=2`；真实浏览器搜索面板首屏 20 条，点「加载更多」后变成 23 条、按钮消失，无重复结果，原有搜索、收藏筛选、键盘打开和跳转全部回归通过。
- 移动端标注（2026-11-25）：390×844 真实视口打开标注页，顶栏 52px、评论/图层入口可见，评论模式点画板后弹层宽 374px（左右各 8px）、输入框 16px、发布按钮 64×40px，发布后自动退出模式并留下评论点；历史评论在刷新后能正常显示，修复了评论列表比设计树先返回导致历史评论被跳过的问题。图层抽屉搜索 16px、行高 44px；768px 宽度同样保留评论入口且不横向滚动。真实 `.fig` 的 `fig-menu` 回归也加入了同一套手机评论断言。
- 删除单稿联动（2026-11-25）：项目内 A/B 两稿，删除 A 后 A 的设计稿/版本/评论/搜索/资源颜色/分享入口/交付接口全部移除，B 的评论、资源颜色、分享入口和交付仍正常；A 的分享历史版本接口也从 200 空列表改为 404。删除 B 后项目仍在，分享页设计稿列表为 0，资源库只剩另一个项目的同名稿。
- 同名设计稿区分（2026-11-25）：两个项目各有一份「同名设计稿」，搜索结果同时返回两条并带各自 `projectId`/`designId`；资源库颜色按项目/设计稿来源分开，删除其中一个项目的同名稿不会影响另一个。
- 彻底删除可见性（2026-11-25）：项目彻底删除后项目/审计/Webhook 投递/分享都 404，搜索为 0，资源库不再出现项目或颜色来源；13 张项目表和 blob 均为 0，`events` 仍保留 `project.purged` 等审计历史，团队管理员可在后台「系统审计」追溯。
- 跨项目重传（2026-11-25）：项目甲、乙分别上传同名 `login.sketch`，得到两个不同设计稿 id；重传甲项目后甲仍是原 id 且评论保留，乙设计和评论完全不变；资源库来源分别指向 `cross-a:甲id` 和 `cross-b:乙id`，没有串项目。
- Webhook 记录与回收站（2026-11-25）：恢复前有 `webhook.test`、`comment.created` 2 条投递；项目进回收站后 Webhook、投递记录和审计接口都 404；恢复后配置启用、原 2 条记录和审计回来，再测试投递变成 3 条；彻底删除后投递记录 404。项目复制默认只复制内容和文件，评论/版本/分享/Token/Webhook/收藏和成员都不暗带。
- Webhook 失败与重试（2026-11-25）：失败端点连续 3 次 500，投递记录为失败并产生 `webhook.failed` 通知；项目进回收站后通知隐藏，恢复后通知回来、`notifyFailures` 仍开，把地址改成成功端点后重发原失败记录成功。另一个项目第一次投递返回 500、重试返回 200，在重试等待期间把项目移进回收站，重试仍完成并记录 2 次尝试成功，恢复后交付记录可见。
- 清理幂等（2026-11-25）：过期项目同时触发 6 次打开回收站和 6 次手动彻底删除，所有请求均无 5xx，项目/文件行和 blob 为 0，只写 1 条 `project.auto_purged`（或手动 `project.purged`）和 1 条 `project.deleted`；非过期项目的 6 次并发手动删除也只真正清理一次。
- 多页导入默认视图（2026-11-25）：29MB/72 板 Sketch 导入后不再落在 1 张封面，而是打开 10 板的「典型页面」、7% 适配；54 板图标总表不会被选中。完整真实 `.fig` 流程（上传→标注→审批→版本对比→密码分享/水印→交付→回收站）约 9 秒；72 板上传/解析约 2.2 秒，GC 后内存约 23–34MB。
- 交付 ZIP 与 CLI（2026-11-25）：真实 5 板 `.fig` 的 `package?files=1&assets=1` 与 `lantu pull --delivery --files` 导出的设计稿、交付清单、清单 JSON 完全一致（5 板/78 图层/1 条评论），原始 `.fig` 下载后 SHA-256 与上传文件相同。
- Webhook：保存配置、测试消息、HMAC 签名、设计稿/评论事件、评论解决/重新打开事件、投递记录、手动重发、500 重试、关闭后不投递、飞书格式、非法协议和内网 SSRF 拦截全部通过；项目设置「关联」能显示未配置状态并进入集成页，测试消息会出现在最近投递列表，可按成功/失败和事件筛选，清空后列表为空，重发后接收端再收到一次；连续失败 3 次后项目管理员收到站内通知，关闭失败提醒后不再通知但记录保留，通知里的「重发」能让接收端再次收到事件。
- Figma 插件：mock Figma 生成 1 板/2 图层，`/api/plugin/designs` 返回 201，CORS `*`，Cookie-only 401，只读 Token 403；`GET /api/plugin/designs` 能列出已有设计稿，按 id 再发一次会覆盖同一份并新增版本。
- CI relay：正确签名 → 202 + `repository_dispatch`；错误签名 401；事件/项目白名单忽略；GitHub 500 → 502；`lantu pull --delivery` 拉取 6 个设计稿和 6 份交付 JSON。
- 蓝湖迁移：差异显示「变化 1 · 未变 1」，默认只勾选变化；导入后合并回同一蓝湖设计稿（2 板），取消导入保留旧设计。
- 评论审批：默认关闭，未启用时指派验收人返回 `approval_disabled`；项目设置打开后，待处理 → 已通过；非验收人编辑 403，项目管理员可通过；重新打开清空审批；作者/验收人通知和审计事件正常。
- 版本对比：同一设计稿 2 板 → 3 板，差异清单显示文字变化和新增画板，并排/叠加视图正常；真实 5 板 `.fig` 修改一段文字和一个填充色后，历史面板显示「变化图层 2」、旧文 → 新文和颜色变化，差异清单同步显示 ~2 / 文字 1。
- 分享页：默认不开放历史版本，开启后访客可切换版本（旧版本隐藏评论锚点），画布水印已绘制。
- 交付检查：缺口设计稿报出颜色/字体/切图/标注错误与提醒，修正后 `checklist.ok=true`；交付 ZIP 内含 `checklist.json`。
- 交付看板：2 份设计稿 1 份阻塞、1 份可交付；评论待处理/已通过计数正确，筛选、搜索、打开设计和进入单稿检查均正常。
- 整理助手：缺口稿自动整理 6 项（默认名、重名切图、字体/字重/文字色/行高），提醒 5 → 0，剩余 1 个缺源图片错误保持不变；服务端已保存新版本。
- 代码草稿：首页 375×812 生成 HTML/CSS/React 三份代码，颜色、字体、圆角、阴影与图层一致，图片用 assets 占位，切换标签和复制/下载正常。
- 切图标记：形状图层「按钮」标记为切图并改名「主按钮」，勾选 @1x/@3x 后写回设计稿；「所有切图」只显示已标记项，取消标记也同步保存。
- 标记切图 API/CLI：`mode=marked` 生成 3 张切图（封面图 @1x/@2x、标题文字 @3x）；`lantu slices --marked` 无浏览器导出同名 ZIP。
- 缩略图/封面：项目树画板出现真实缩略图；右键「设置为项目封面」后项目封面存为 JPEG，工作台卡片显示同一张图；非法格式和超大封面被服务端拒绝。
- 多选与批量：Shift 连选 3 张、Ctrl 加选 2 张，底部批量条出现；批量复制、移动至另一分组、删除 2 张均成功，删除后可 Ctrl Z 撤销。
- 项目收藏：卡片星标和右键菜单都能收藏，顶部「收藏」只显示收藏项目；取消收藏后从列表移除，刷新后服务端状态仍保留，未登录调用 `star` 返回 401。
- 全团队搜索：输入「登录」命中另一项目的设计稿，图层名「提交按钮」、文字「立即登录」和颜色 `2878ff` 都能命中并显示所在行；保存新文字后旧文字立即搜不到；输入项目名列出两个项目；↑/↓ 选中结果、Enter 打开、Esc 关闭；「只看收藏」把 2 个设计稿过滤为收藏项目中的 1 个，关闭后恢复；大小写不敏感、无结果为空、`limit=1` 生效、未登录 401。已有设计稿重启后自动回填，搜索图层名命中 20 条。
- 资源库：项目汇总 5 个颜色、1 种字体、圆角 8px、阴影 1 条；搜索 `#1F2126` 只剩 1 个颜色，复制 CSS 变量成功。团队资源跨 2 个项目汇总 2 份设计稿，蓝色出现 2 次并保留两个来源；项目下拉筛选和项目名搜索都只显示对应来源，点来源跳到设计稿；复制 CSS 变量、导出 JSON（3 个颜色、含蓝色）和 SCSS（`$color-1`、`$radius-1`）成功。团队资源只保留内部查看和导出；外部评审继续使用项目分享链接，不再生成团队级公开设计规范页。
- XD 插件：mock 场景图转换成 4 个图层（分组、文字、形状、图片填充），相对坐标、字重、字距、透明度、描边、圆角、阴影和旋转正确；覆盖目标字段和设计稿列表已接入 `/api/plugin/designs`；插件文件语法和 manifest 通过校验。真实 XD + UDT 尚未测试。
- 异地备份：本地 S3 mock 连续上传 3 份快照，远端只保留最新 2 份；`restore:remote --yes` 下载最新快照并恢复出数据库标记。
- 监控：从容器内读取的 `/api/health` 返回备份 `ok/ageSeconds`；`/metrics` 返回 `lantu_up 1`、`lantu_backup_ok 1`、数据库/存储/进程指标。
- 非 root 镜像：入口修正 `/data`、`/backups` 归属后用 `gosu node` 运行；容器 healthy，注册写库成功，SQLite 文件属主为 `node`。
- 负载冒烟：API 200 请求 / 20 并发 0 错误；无头 Chrome 5 标签同时打开同一项目 2.1–2.9 秒完成、无异常。
- 200 板切换：7 个分组全部切过，41 板/6494 图层约 385ms，117 板分组约 342ms，无异常。
- 画布虚拟化：41 板分组只建 10 个画板/1685 图层，117 板图标组只建 1 个画板/10 图层，其余保留占位。
- 500 板压测：首开 202ms；fit 总览 0 个完整画板 + 500 个占位；50% 缩放 27 个画板/216 图层，内存 14–23MB。
- 设计稿搜索：200 板项目中搜索画板名约 300ms，命中 2 个画板并自动展开分组；清空恢复 200 板。
- Figma 缓存：30 次请求全部命中，p50 314ms、p95 490ms。
- 批量导入：Sketch + PSD + PNG 三个文件解析并保存约 0.5 秒。
- 跨刷新续传：上传队列 File 对象存 IndexedDB，刷新后重新打开导入恢复 1 个待解析文件。
- 并发写入：两个客户端 40 个并发写请求（20 设计稿 + 20 评论）全部落库，84ms，无 5xx。

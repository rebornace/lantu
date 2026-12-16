# 服务端（可选）

整套站点默认是纯静态的：账号、项目和导入的设计稿保存在浏览器（localStorage + IndexedDB）。
把 `server/` 跑起来以后，同一套页面会自动切换到服务端模式：账号、项目、**原始设计文件**、评论和分享链接都写进 SQLite 数据库，文件进本机磁盘或 OSS / S3 兼容的对象存储。

服务端是 **TypeScript + Fastify + Kysely(better-sqlite3)**，源码在 `server/src/`：
`server/index.js` 只是启动器，源码比 `server/build` 新时会自动 `tsc`；SQL 只写在 `server/src/repositories/`，以后换 Postgres 只动这一层和 `db.ts` 的 client。

## 启动

```bash
cd app
npm install
npm run build
npm run serve
# http://127.0.0.1:8787
```

`npm run serve` 会同时提供 `dist/` 静态文件和 `/api/*` 接口，所以浏览器打开的就是重建后的站点，不需要另外起前端服务。

如果先打开的是 Craft Anything 的静态预览，右上角会出现“本地”小标签。点它，把服务端地址填进去（比如 `http://127.0.0.1:8787`），连接后标签变成“云端”，账号和项目会与数据库同步。

## 数据库

SQLite（Node 22 内置的 `node:sqlite`，不需要编译原生模块），文件默认在 `server/data/yuntu.sqlite`。
表结构在 `server/db.js` 里，首次启动自动建表：

| 表 | 用途 |
| --- | --- |
| `users` | 账号（邮箱 / 手机号）、显示名、最后登录时间 |
| `sessions` | 登录令牌与过期时间 |
| `teams` / `team_members` | 团队与成员角色 |
| `projects` | 项目（名称、类型、所属文件夹 id、画布自定义分组 `canvas_json`、封面、创建人、更新时间、软删除） |
| `folders` | 团队文件夹（名称、`parent_id` 父子关系、`sort_order` 顺序、创建时间） |
| `files` | 上传的原始设计文件：文件名、类型、字节数、SHA-256、存储键、画板数、元数据 |
| `comments` | 画布评论：项目、设计稿、画板序号、百分比坐标、正文、作者 |
| `shares` | 分享链接令牌与所属项目 |
| `events` | 账号、项目、上传、评论等操作日志 |
| `design_search` | 每个设计稿一行搜索索引：设计稿/画板/图层名、文字和颜色；保存时增量更新，旧数据启动时回填 |
| `webhook_deliveries` | Webhook 投递记录：事件、状态码、尝试次数、耗时、失败原因、原始请求体；项目保留最近 100 条 |

查看数据：

```bash
node --no-warnings -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('server/data/yuntu.sqlite');console.log(db.prepare('select id,name,updated_at from projects').all())"
```

## 文件存储

上传的原始文件按内容寻址保存：`blobs/<sha前2位>/<sha3-4位>/<sha256>.<ext>`，同一份文件重复上传不会存两份。

- `STORAGE_DRIVER=local`（默认）：写在 `STORAGE_DIR`，由服务端流式返回。
- `STORAGE_DRIVER=s3`：任何 S3 兼容对象存储，包括 AWS S3、阿里云 OSS（S3 兼容端点）、MinIO、Cloudflare R2。服务端用 SigV4 签名上传，下载时返回 15 分钟有效的预签名地址，文件不经过应用服务器。
- 也支持 `S3_PUBLIC_BASE`（CDN 域名），配置后上传结果直接带公开地址。

```bash
STORAGE_DRIVER=s3 \
S3_BUCKET=yuntu-designs \
S3_REGION=oss-cn-hangzhou \
S3_ENDPOINT=https://oss-cn-hangzhou.aliyuncs.com \
S3_ACCESS_KEY=... \
S3_SECRET_KEY=... \
npm run serve
```

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 服务、数据库、存储、Headless 渲染器和最近备份状态（页面顶部的“云端”标签用它探测） |
| GET | `/metrics` | Prometheus 文本指标（项目/文件/评论、DB/存储大小、内存、备份状态）；设置 `METRICS_TOKEN` 后需要 Bearer，未设置只允许直连 loopback |
| POST | `/api/auth/register` | 注册：**空服务器上的第一个账号**创建团队；之后默认关闭，需邀请或 `OPEN_REGISTRATION=1` |
| POST | `/api/auth/login` | 账号 + 密码登录，返回令牌并写 `yt_session` cookie；同账号 5 次失败锁 15 分钟 |
| POST | `/api/auth/password` | 登录后改密码（需要当前密码），其它会话失效 |
| POST | `/api/auth/logout` | 注销 |
| POST | `/api/auth/device` | **旧的免密登录，默认关闭**（410）；仅本地演示可设 `AUTH_ALLOW_DEVICE=1` |
| GET | `/api/me` | 当前账号与团队 |
| GET / POST | `/api/projects` | 列出 / 新建项目 |
| GET | `/api/search?q=登录` | 跨项目搜索项目名、设计稿名、画板/图层名、文字和颜色；结果带命中行；`starred=1` 只搜收藏项目（只查当前账号有权限的项目，设计稿 `limit` 默认 20、最大 50，`offset` 分页；项目 `projectLimit` 默认 8、`projectOffset` 分页） |
| GET | `/api/resources` | 团队资源：跨项目汇总真实颜色、字体、圆角、阴影、使用次数与来源项目/设计稿（只读当前账号可访问的项目；按项目+设计稿修订号缓存，返回 `cached`） |
| GET | `/api/components` | 组件候选：只扫描现有 `designs.payload` 的图层组合，按结构指纹聚类；返回置信度、使用次数、变体、来源、`shared`（是否团队共享）和缓存状态；快照持久化到 `component_snapshots`，不读原始文件 |
| GET | `/api/components/preview/:key` | 组件真实预览：按代表来源画板渲染并裁剪候选区域，返回 PNG；按设计稿修订号和区域缓存；渲染器不可用时返回错误，页面回退 SVG |
| POST | `/api/components/feedback` | 忽略/恢复组件候选：`key` + `ignored`，按当前用户保存到 `component_feedback`，只影响自己 |
| POST | `/api/components/confirm` | 确认/取消确认组件候选：`key` + `confirmed`，保存到团队共享的 `component_shared_confirmations`；确认会清掉当前用户的忽略，忽略不会撤销团队确认 |
| POST | `/api/components/groups` | 手动合并候选：`keys` + 可选 `name`，保存到团队共享的 `component_shared_groups` / `component_shared_group_members`；只记录候选 key，不改候选 |
| POST | `/api/components/groups/suggested` | 持久化同名同尺寸建议合并：只处理尚未分组的候选，写入 `source=auto` 的团队分组；已有分组不会被覆盖 |
| POST | `/api/components/ai-names` | 可选 AI 命名：需配置 `AI_NAMING_URL`/`AI_NAMING_MODEL` 或 `ANTHROPIC_API_KEY`/`ANTHROPIC_MODEL`；按批生成并缓存到 `component_ai_names` |
| GET | `/api/components/code-maps` | 当前团队的组件代码映射列表，附 `canEdit`、`shared` |
| GET | `/api/components/code-maps/export` | 导出全部映射的 Code Connect 文件与 `component-map.json`（ZIP） |
| PUT | `/api/components/code-maps/:structureHash` | 新增或更新一条映射（组件名、导入路径、props 规则、可选 Code Connect 原文）；需要组件库编辑权限 |
| DELETE | `/api/components/code-maps/:structureHash` | 删除一条映射；viewer 返回 403 |
| POST | `/api/components/code-maps/import` | 解析 Code Connect 文件（只解析不落库）：`{ files: [{ name, text }] }` → `{ parsed, unparsed, errors }` |
| DELETE | `/api/components/groups/:key` | 拆分团队手动分组，恢复自动同名合并；viewer 返回 403 |
| GET | `/api/projects/:id` | 单个项目（名称、类型、封面、分类、创建人、团队、`starred`、画布分组 `canvas`） |
| PUT / DELETE | `/api/projects/:id/star` | 收藏 / 取消收藏当前项目（按登录账号，幂等） |
| PATCH / DELETE | `/api/projects/:id` | 改名 / 改分类（`category`: mobile / web）/ 改封面（预设值或 `data:image/png|jpeg|webp;base64,...`，最大 300KB）/ 开关评论验收（`approvalEnabled`）/ 更新画布分组（`canvas: { groups, designGroups }`，最多 200 个分组和 1000 条设计稿归属）/ 软删除 |
| GET | `/api/folders` | 当前团队文件夹列表，返回 `parentId`、`sortOrder` 和直接项目数 |
| POST / PATCH / DELETE | `/api/folders[/:id]` | 新建父子文件夹 / 重命名或移动 / 删除；移动禁止循环，删除时直接包含的项目和子文件夹上移一层 |
| POST | `/api/projects/:id/copy` | 复制项目：设计内容和原始文件；`name` 默认「原项目 副本」，`includeFiles` 默认 true，`includeMembers` 默认 false；评论/版本/分享/Token/Webhook/收藏/审批状态不复制；画布自定义分组一并复制，设计稿归属按新设计稿 id 重映射 |
| GET / POST | `/api/projects/:id/members` | 项目成员与项目角色（manager / editor / viewer）/ 添加已在团队里的成员 |
| POST | `/api/projects/:id/members/batch` | 批量添加项目成员：`userIds` + `role` |
| POST | `/api/projects/:id/members/remove` | 批量移出项目成员：`userIds`（创建者会被跳过） |
| PATCH / DELETE | `/api/projects/:id/members/:userId` | 改项目角色 / 移出项目（创建者不可移除，也不能失去 manager） |
| GET / POST | `/api/projects/:id/files` | 列出 / 上传原始设计文件（原始字节 + `x-file-*` 头） |
| GET | `/api/files/:id/content` | 下载原始文件（S3 模式为重定向到预签名地址） |
| GET / POST | `/api/projects/:id/comments` | 画布评论 |
| GET | `/api/projects/:id/designs` | 设计稿列表（只返回元数据：名称、格式、画板数、图层数、大小） |
| GET | `/api/projects/:id/designs/:designId` | 一份设计稿的完整解析结果（画板 + 图层树） |
| PUT | `/api/projects/:id/designs/:designId` | 上传解析结果；服务端 gzip 后存库，同 id 覆盖（被替换的旧内容自动进版本历史） |
| DELETE | `/api/projects/:id/designs/:designId` | 删除一份设计稿，同时清理它的评论和归档版本 |
| GET | `/api/projects/:id/designs/:designId/versions` | 版本列表（只回元数据，新的在前） |
| GET | `/api/projects/:id/designs/:designId/versions/:versionNo` | 某个版本的完整解析结果 |
| POST | `/api/projects/:id/designs/:designId/versions/:versionNo/restore` | 把某个版本恢复为当前（当前内容会先归档） |
| GET / PUT / DELETE | `/api/projects/:id/webhook` | 读取 / 保存 / 删除项目 Webhook（项目管理员） |
| POST | `/api/projects/:id/webhook/test` | 发送 Webhook 测试消息 |
| GET | `/api/projects/:id/webhook/deliveries?limit=20&event=design.saved&ok=0` | 最近 Webhook 投递记录，可按事件和成功/失败筛选（项目管理员） |
| DELETE | `/api/projects/:id/webhook/deliveries` | 清空当前项目投递记录（项目管理员，不影响配置） |
| POST | `/api/projects/:id/webhook/deliveries/:deliveryId/resend` | 按原事件内容重发一条投递（项目管理员；自动投递关闭时也可用） |
| GET | `/api/figma/image` | Figma 高清图缓存：`key`/`node`/`scale`/`format`；`202` 表示服务端正在下载，`200` 返回图片；需要 `x-figma-token`（已缓存时不需要） |
| GET | `/api/figma/cache` | Figma 高清图缓存：文件数、总字节数、上限 |
| DELETE | `/api/figma/cache` | 清空 Figma 高清图缓存 |
| POST | `/api/projects/:id/share` | 创建或修改分享链接：`expiresInDays`（0/省略 = 永久）、`password`（空串 = 取消密码）、`allowDownload`、`allowVersions`（访客可看历史版本，默认关）、`watermark`（画布叠加水印，默认关）；响应里 `webPath` 是给访客的页面地址 |
| GET | `/api/projects/:id/share` | 链接设置与统计（访问次数、最后访问、是否有密码、是否允许下载/历史版本/水印） |
| GET | `/api/share/:token` | 访客读取：项目、设计稿元数据、原始文件、评论；有密码时要 `x-share-password` 头或 `?password=`；成功后记一次访问（只有这个接口计访问，设计稿与文件下载不计） |
| GET | `/api/share/:token/designs/:designId` | 访客读取一份设计稿的完整解析结果（画板 + 图层树），用于分享页的画布查看 |
| GET | `/api/share/:token/designs/:designId/versions` | 访客列出历史版本（链接需开启 `allowVersions`，否则 403 `versions_disabled`） |
| GET | `/api/share/:token/designs/:designId/versions/:versionNo` | 访客读取某一历史版本的设计稿 JSON，用于只读查看 |
| GET | `/api/share/:token/files/:fileId` | 访客下载原始文件（链接关闭下载时 403） |
| GET | `/api/trash` | 回收站列表：名称、文件/画板数、删除时间、操作人、剩余天数；超过 30 天的项目会在读取时自动彻底删除 |
| POST | `/api/trash/:id/restore` | 把项目从回收站恢复（回到项目列表） |
| DELETE | `/api/trash/:id` | 彻底删除：数据库级联删文件/设计稿/版本/评论/分享/搜索索引/通知，并移除对象存储里的文件 |
| GET | `/api/teams/:id/members` | 成员列表（姓名、账号、角色、最后活跃、加入时间、所属用户组） |
| POST | `/api/teams/:id/members` | 邀请成员：已有账号直接加入，未注册的留下待接受邀请（对方注册时自动入队并按邀请角色） |
| PATCH | `/api/teams/:id/members/:userId` | 改角色（admin / member / viewer；所有者不可改） |
| DELETE | `/api/teams/:id/members/:userId` | 移除成员（所有者不可移除，且团队至少保留 1 位所有者） |
| PUT | `/api/teams/:id/members/:userId/groups` | 设置某位成员的完整用户组列表（`groupIds`） |
| GET / DELETE | `/api/teams/:id/invites[/:inviteId]` | 待接受的邀请列表 / 撤销邀请 |
| GET | `/api/teams/:id/access` | 项目访问审计（管理员）：成员列表 + 每个项目的成员角色 |
| GET | `/api/teams/:id/audit` | 团队级只读审计（管理员）：`actor` / `project` / `kind` / `from` / `to` 筛选，`limit` / `offset` 分页；项目彻底删除后事件仍可查 |
| GET | `/api/teams/:id` | 团队信息：名称、所有者、加入审核开关、协作席位上限、我的角色 |
| PATCH | `/api/teams/:id` | 团队设置：`name`、`joinApproval`；`ownerId` 表示移交（仅所有者） |
| GET / POST | `/api/teams/:id/groups` | 用户组列表（带成员数）/ 新建（管理员） |
| PATCH / DELETE | `/api/teams/:id/groups/:groupId` | 重命名 / 删除用户组（管理员） |
| POST | `/api/teams/:id/join` | 当前账号申请加入：未开审核直接入队，开着则生成待审批申请 |
| GET | `/api/teams/:id/requests?status=pending` | 加入申请列表（管理员；也支持 `approved`） |
| POST | `/api/teams/:id/requests/:requestId/approve` | 同意申请并把对方加入团队（管理员） |
| POST | `/api/teams/:id/requests/:requestId/reject` | 拒绝申请（管理员） |
| GET | `/api/notifications` | 我的通知（新的在前，含未读数）；回收站项目对应的通知暂不返回，恢复后重新出现 |
| POST | `/api/notifications/read` | 标记已读（`ids` 省略则全部） |
| GET | `/api/events` | **SSE 实时通道**：评论、上传新版本、恢复版本时推送；登录态可用 cookie 或 `?token=` |

`/api/components`、`/api/resources`、搜索等大型 JSON 在请求带 `Accept-Encoding: gzip` 时自动压缩，并带 `Vary: Accept-Encoding`；不支持 gzip 的脚本客户端仍收到普通 JSON。真实 72 板组件库响应约 1.3MB，gzip 后约 85KB。

AI 命名是可选能力，默认关闭；只发送候选名、路径、尺寸和 token，不发送设计图片或文件内容；单次最多 24 个候选，结果缓存在 `component_ai_names`。未配置时 `GET /api/components` 返回 `aiAvailable=false`，页面隐藏「AI 命名」。

组件库共享写操作要求团队角色为 owner/admin/member；team viewer 只读，仍可导出和设置个人忽略。确认、合并、拆分、建议合并、AI 命名都会写入团队审计（`component.confirmed`、`component.unconfirmed`、`component.grouped`、`component.group_split`、`component.groups_suggested`、`component.ai_named`）。

交付组件清单：`GET /api/v1/projects/:id/components` 返回项目已确认组件（名称、尺寸、token、变体、来源）；设计交付 `GET /api/v1/projects/:id/designs/:designId/delivery` 的 `delivery.components` / `componentsCount` 同步；`package` ZIP 增加 `components.json` 和 `components.md`。

登录与批量导入：登录页账号/手机号 + 密码调用 `POST /api/auth/login`；首次部署或受邀加入调用 `POST /api/auth/register`；团队邀请走 `POST /api/teams/:id/members`。蓝湖批量导入新增 `POST /api/lanhu/teams`（Cookie → 团队列表）和 `POST /api/lanhu/team-projects`（teamId + Cookie → 设计项目列表），单项目/设计图仍走 `/api/lanhu/project` 和 `/api/lanhu/design`。

项目接口按项目权限校验：团队 owner/admin 可访问全部项目；其他成员必须被加入项目才能打开，`manager` 可管项目设置/成员/分享，`editor` 可上传文件、设计稿和评论，`viewer` 只读。工作台 `GET /api/projects` 与回收站列表也只返回有权限的项目。

密码用 scrypt（N=16384, r=8, p=1）+ 每用户 16 字节随机盐，`timingSafeEqual` 比较；哈希只存在服务端。
早期版本创建、没有密码的账号不能自助领取，由管理员重设：

```bash
node server/reset-password.js someone@example.com 'new password'
```

## 部署

生产推荐用仓库里的 Docker Compose + Caddy（自动 HTTPS）：

```bash
cp .env.production.example .env.production   # 改 DOMAIN
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

完整步骤（DNS、首次账号、日志、备份、恢复、升级、故障排查）见 [`deploy/README.md`](deploy/README.md)。

只在本机试跑：

```bash
docker build -t yuntu -f server/Dockerfile .
docker run -p 8787:8787 \
  -v yuntu-data:/data \
  -e DATA_DIR=/data \
  -e STORAGE_DIR=/data/files \
  yuntu
```

镜像分两段：构建阶段装 devDependencies 跑 `npm run build && npm run server:build`，运行阶段只留生产依赖，`node server/index.js` 直接加载 `server/build`。

`docker-compose.yml` 里已经写好同样的挂载与环境变量；把 `S3_*` 填上就改用对象存储。

环境变量都在 `.env.example` 里：`PORT`、`HOST`、`DATA_DIR`、`DB_PATH`、`STORAGE_DRIVER`、`STORAGE_DIR`、`S3_*`、`SESSION_DAYS`、`MAX_UPLOAD_BYTES`、`MAX_DESIGN_BYTES`、`FIGMA_CACHE_BYTES`、`OPEN_REGISTRATION`、`AUTH_ALLOW_DEVICE`、`ACCESS_LOG`、`CORS_ORIGIN`、`COOKIE_SECURE`。

Figma 高清图缓存在 `DATA_DIR/figma-cache/`，默认上限 2GB；超过后自动删最旧的文件。`GET /api/figma/cache` 查看文件数与占用，`DELETE /api/figma/cache` 清空。缓存命中不需要 Figma 令牌，首次生成才需要。

上公网前必须：`AUTH_ALLOW_DEVICE` 保持默认（关闭）、`COOKIE_SECURE=1`、`CORS_ORIGIN` 固定为正式域名、反代加 HTTPS、确认 `OPEN_REGISTRATION` 是否需要（默认第一个账号之后关闭注册）。

### 日志

每条 API 请求输出一行 JSON 到 stdout：`time`、`level`、`msg`、`id`、`method`、`path`、`status`、`ms`、`ip`；5xx 另外输出 `request_error` 和堆栈到 stderr。`ACCESS_LOG=0` 可关闭请求日志。容器日志按 10 MB × 5 份轮转。

### 备份与恢复

```bash
npm run backup -- backups/2026-11-19
npm run restore -- backups/2026-11-19 --yes
```

`backup.js` 用 better-sqlite3 在线备份数据库，并把本地 `files/` 一起复制；`restore.js` 会先把当前数据库和文件目录改名成 `.pre-restore-<时间>`，再覆盖恢复。对象存储只备份数据库，桶请用版本控制/复制。配置 `BACKUP_S3_*` 后备份会自动上传到 S3 兼容桶并按份数清理旧快照，`restore-remote.js` 可下载最新/指定快照后恢复；结果写入 `DATA_DIR/backup-status.json`，供 `/api/health` 和 `/metrics` 读取。Docker 下的完整命令见 `deploy/README.md`。

## 测试

```bash
npm run test:server
```

会在临时目录里启动真实服务，依次验证：健康检查、账号登录、建项目、上传文件（写入磁盘并校验 SHA-256 路径）、下载比对字节、写评论、创建公开分享、未登录被拒、静态首页、SQLite 行数，最后关闭服务并清理临时目录。

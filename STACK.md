# 蓝湖类设计协作平台：完整技术栈建议

这份说明面向后续接手服务端的 Agent。前端已经在 `app/` 完成，`server/` 里有一套可直接演示的轻量服务端；下面的方案是把它做成可上线产品的推荐路线。

## 1. 原站是怎么做的（从录制证据推断）

- 前端：Vue 2 单页应用，webpack 打包，路由使用 hash（`/dashboard/#/item`），组件带有 `data-v-*` 作用域样式。
- 登录：独立的 SSO 站点（`sso-cdn.lanhuapp.com`），按需加载 `about` 分块；接口走同域 `/api/*`，未登录返回 401。
- 资源：静态资源走 CDN，设计稿图片、头像、切图都适合对象存储 + CDN。
- 实时能力：评论、协作光标、通知需要长连接；原站至少有轮询/长连接类接口。
- 结论：前端没有必须照搬的服务端框架。下面按“设计协作 SaaS”的真实需求选型。

## 2. 推荐的生产级技术栈

| 层 | 推荐 | 说明 |
| --- | --- | --- |
| 接入层 | Nginx / OpenResty + CDN | 静态资源、TLS、限流、灰度；HTML 不缓存，带 hash 的资源长缓存。 |
| API 服务 | Node.js 22 + NestJS（TypeScript） | 与前端同语言，文件解析生态最好；模块化、依赖注入、WebSocket 网关、OpenAPI 都齐全。团队更偏 Go 时可用 Go + Gin/Kratos，接口契约不变。 |
| 数据库 | PostgreSQL 16 | 用户、团队、项目、文件、评论、分享、审计日志；JSONB 存设计稿元数据；行级权限或多租户 `team_id` 隔离。 |
| 缓存 / 队列 | Redis 7 + BullMQ | 会话、验证码、限流、热点项目缓存；上传后的解析、缩略图、切图、导出都走异步队列。 |
| 对象存储 | 阿里云 OSS / AWS S3 / MinIO | 原始设计文件、图片、切图、导出包；前端用预签名 URL 直传，下载走 CDN 或 15 分钟预签名地址。 |
| 实时协作 | Socket.IO（WebSocket）+ Redis Pub/Sub；进阶用 Yjs（CRDT） | 在线成员、光标、评论、通知；多实例时用 Redis 适配器广播。设计稿二进制仍走对象存储或 P2P，避免大文件过 API。 |
| 设计文件解析 | 独立 Worker（Node）：openfig-core、Sketch ZIP/JSON、ag-psd、sharp | 解析 Figma/Sketch/PSD、生成缩略图、提取文本/颜色/切图；CPU 密集，不能阻塞 API 进程。 |
| 搜索 | PostgreSQL 全文检索；数据量大时 OpenSearch | 项目、设计稿、评论、成员搜索。 |
| 鉴权 | JWT（短期 access + refresh）+ 短信/邮箱验证码；OAuth：微信、钉钉、飞书；企业 SSO：SAML 2.0 / OIDC | 密码用 Argon2id；刷新令牌可撤销；团队级 SSO 配置。 |
| 消息 / 邮件 | 阿里云短信、邮件推送；站内通知表 + WebSocket 推送 | 验证码、邀请、评论提醒、到期提醒。 |
| 可观测性 | OpenTelemetry + Prometheus + Grafana + Loki + Sentry | 请求链路、队列积压、解析耗时、前端错误。 |
| 部署 | Docker + Kubernetes（或 ECS + Docker Compose 起步）；GitHub Actions/GitLab CI | API 与 Worker 分开扩缩容；数据库用托管 RDS，Redis 用托管版。 |
| 安全 | WAF、对象存储私有读、签名 URL、上传类型/大小校验、病毒扫描、审计日志、备份 | 设计稿是客户资产，默认私有；分享链接使用不可猜测 token，可设置有效期和密码。 |

## 3. 核心数据模型

- `users`：账号、手机号/邮箱、密码哈希、头像、状态、最后登录。
- `teams` / `team_members`：团队、成员、角色（owner/admin/member/guest）、席位与到期时间。
- `projects`：名称、封面、类型、所属团队、创建人、归档/软删除、排序。
- `project_members`：项目级权限（可见、可评论、可编辑、可分享）。
- `files`：原始设计文件、SHA-256、大小、格式、存储键、解析状态、画板数、版本。
- `artboards`：文件内的画板/页面、缩略图、尺寸、排序、解析元数据。
- `comments`：项目、画板、归一化坐标、正文、作者、解决状态、@成员。
- `shares`：分享 token、范围、权限、过期时间、密码哈希、访问次数。
- `activities` / `notifications`：操作审计、站内通知、已读状态。
- `team_invites`、`seats`：邀请与席位计费。

## 4. 关键接口（REST + WebSocket）

- `POST /api/auth/code`、`POST /api/auth/login`、`POST /api/auth/refresh`、`POST /api/auth/logout`
- `GET/POST /api/projects`、`PATCH/DELETE /api/projects/:id`
- `POST /api/projects/:id/files/presign`、`POST /api/projects/:id/files/:fileId/complete`
- `GET /api/files/:id`、`GET /api/files/:id/artboards`、`GET /api/artboards/:id/thumbnail`
- `GET/POST /api/projects/:id/comments`、`PATCH /api/comments/:id`
- `POST /api/projects/:id/share`、`GET /api/share/:token`
- `GET /api/teams/:id/members`、`POST /api/teams/:id/invites`
- WebSocket 事件：`presence.join/leave`、`cursor.move`、`comment.created`、`board.updated`、`notification.new`

## 5. 文件处理流水线

1. 前端申请预签名地址，直传 OSS/S3（分片上传大文件）。
2. 上传完成回调 API，写入 `files` 记录，状态 `pending`。
3. 队列 Worker 下载原文件，按格式解析（Figma / Sketch / PSD / 图片），生成画板、缩略图、切图和文本元数据。
4. 结果写回数据库与对象存储，状态变 `ready`；失败可重试并记录原因。
5. 前端收到 WebSocket 通知或轮询状态，加载画板。
6. 导出（PNG/ZIP/组合图）也走 Worker，生成临时文件后给预签名下载地址。

## 6. 分阶段落地

- 第 1 阶段（已有）：静态前端 + Node 单进程 + SQLite + 本地磁盘/S3，适合同机演示和小团队。
- 第 2 阶段：把 SQLite 换成 PostgreSQL，文件全部进 OSS，API 与 Worker 拆分，加 Redis 队列和短信验证码。
- 第 3 阶段：多实例部署、WebSocket 广播、团队/席位/权限、分享链接、审计与监控。
- 第 4 阶段：企业 SSO、私有部署镜像、搜索、数据迁移与备份策略。

## 7. 给下一个 Agent 的边界

- 前端接口集中在 `public/` 的 `cloud.js` 与 `app.js`，默认探测 `/api/health` 后切换云端模式；新增接口请保持同源 `/api/*`。
- 现有 `server/` 的表结构和接口是可运行的基线，可以直接迁移到 NestJS + PostgreSQL，不必改前端调用方式。
- 不要把 Figma/Sketch 解析放到 API 主进程；大文件解析放 Worker，并设置超时、重试和资源上限。
- 设计稿默认私有，禁止把客户文件放到公开桶；分享只暴露 token 对应的只读内容。

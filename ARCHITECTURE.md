# 蓝兔私有部署架构（v1 草案）

目标：把一个团队每天要用的「设计稿交付 + 标注 + 评论 + 分享 + 版本」搬到自建服务器上，数据自持；已经在蓝湖里的项目可以用「蓝湖项目导入」整组迁进来。
蓝兔是独立项目，不是蓝湖的全功能复刻，也不做设计稿在线编辑。

## 1. 边界

**做**：单团队、账号登录、项目/设计稿、标注与切图数据、评论与 @、分享链接（密码/有效期）、版本历史、通知、搜索、成员与角色、回收站。
**不做**：设计稿在线编辑、同屏光标与实时拖拽、公网多租户 SaaS、第三方登录（后续可选）。

依据：蓝湖在设计稿上没有同屏光标，它的「协作」是评论、标注、分享、权限、版本历史、通知。我们按这套对齐。

## 2. 现状（已经在仓库里的）

| 层 | 现状 |
|---|---|
| 服务端 | **Fastify 5 + TypeScript**（`server/src/`）；`server/index.js` 只是启动器，源码比构建新时会自动 `tsc` |
| 数据库 | SQLite（**Kysely + better-sqlite3**，不再是实验性的 `node:sqlite`）；迁移在 `server/src/db.ts`，`schema_migrations` 记录版本 |
| 查询 | 全部收敛在 `server/src/repositories/`；路由和 service 里没有 SQL |
| 存储 | **AWS SDK v3**（S3 / OSS / MinIO / R2 通用）+ 本地盘驱动，内容寻址（sha256） |
| 表 | users / sessions / teams / team_members / projects / files / comments / shares / events + schema_migrations |
| 鉴权 | 邮箱 + 密码：scrypt + 每用户盐、会话 cookie、5 次失败锁 15 分钟、改密、管理员重设 |
| 前端 | 本地模式（localStorage + IndexedDB）与云端模式（`public/cloud.js`）并存 |
| 解析 | 浏览器内解析 Sketch / PSD / Figma / SVG / 图片（服务端只存原始文件） |

目录：

```
server/
  index.js           启动器（tsc 按需编译后加载 build/index.js）
  launch.js          编译判定 + 加载
  src/config.ts      环境变量
  src/db.ts          knex 实例 + 迁移（幂等，可跑在旧库上）
  src/repositories/  唯一写 SQL 的地方
  src/services/      业务规则（auth）
  src/routes/        路由（薄）
  src/storage.ts     本地盘 / S3 驱动
  src/app.ts         Fastify 装配（CORS、cookie、上传解析、静态兜底）
```

## 3. 目标形状

```
浏览器 ──HTTPS──> 反向代理(Caddy) ──> Node 进程 ──> SQLite(WAL)
                                        │
                                        └──> 对象存储（本地盘 / OSS / S3）
```

- 单进程足够一个团队；SQLite 单文件便于备份（拷贝 + WAL checkpoint）。
- 反向代理负责 TLS 与静态文件缓存；Node 只跑 `/api`。
- 实时用 **SSE**（`GET /api/events`）推送评论、标注、版本与在线成员，不做 WebRTC 信令。

**换 Postgres 时改什么**：`server/src/db.ts` 的 knex client 与迁移里的少量方言（自增、JSON、字符串比较）；`repositories/` 里的查询大多不用动；路由、service、前端不动。遵守「SQL 只在 repositories」这条，换库就是 1–3 天的事。

## 4. 领域模型（现有 + 新增）

现有表保持；新增：

```sql
designs      (id, project_id, file_id, name, format, parser_version,
              artboards, layers, bytes, payload BLOB, created_at, updated_at)
              -- payload 是 gzip 过的设计 JSON；(project_id, id) 为主键，重复导入即替换
design_versions (project_id, design_id, version_no, name, format, parser_version,
              artboards, layers, bytes, payload BLOB, created_at, archived_at)
              -- 每次被替换的旧内容在这里留一份；version_no 只增不减
versions     (id, file_id, version_no, sha256, storage_key, size,
              created_by, created_at, note)                 -- 待做：原始文件的版本
notifications(id, user_id, kind, project_id, payload_json, read_at, created_at)  -- 待做
shares  +=   (password_hash, password_salt, allow_download, visits)   -- 待做
projects +=  (deleted_at 已有 → 回收站保留 30 天)
files   +=   (version_no)                                    -- 待做
```

标注数据目前不单独建表：标注页展示的字段（位置/大小/字体/颜色/间距）都是由设计稿的图层派生出来的，已经随 `designs.payload` 一起存到服务端；等做「图层级评论/测量快照」时再加 `annotations`。

设计稿解析结果由浏览器产出后 PUT 上来，服务端只校验大小与结构，不重新解析。
`parser_version` 变化时前端可重新上传，服务端按同一个 id 覆盖。

## 5. 权限矩阵

| 操作 | owner | admin | member | viewer |
|---|---|---|---|---|
| 团队设置 / 邀请 / 移除成员 | ✅ | ✅ | — | — |
| 建/删项目 | ✅ | ✅ | ✅ | — |
| 上传设计稿 / 改版本 | ✅ | ✅ | ✅ | — |
| 写评论 / 标注 | ✅ | ✅ | ✅ | 仅评论 |
| 分享项目 | ✅ | ✅ | ✅ | 仅只读链接 |
| 查看项目 | ✅ | ✅ | ✅ | ✅ |
| 删除团队 | ✅ | — | — | — |

实现：`team_members.role` 已有；每个 `/api` 写入路径先用 `ownsProject()` 校验成员身份，再按角色判断。

## 6. API 面（REST，全部 `/api` 前缀）

```
POST /auth/register     首个账号建团队；之后需邀请或 OPEN_REGISTRATION=1
POST /auth/login        {account,password} → cookie + token
POST /auth/logout
POST /auth/password     {currentPassword,nextPassword}（登录后）
GET  /me
GET  /projects          ?folder=&q=
POST /projects
PATCH /projects/:id     (rename/move/cover)
DELETE /projects/:id    → deleted_at（回收站）
GET  /projects/:id/files
POST /projects/:id/files            原始文件（已有，内容寻址）
GET  /files/:id/download
GET  /files/:id/versions
POST /files/:id/versions            新版本
GET  /designs/:id                   解析结果
PUT  /designs/:id                   浏览器解析结果回填
GET  /designs/:id/annotations       标注数据（随设计稿 payload 一起存）
GET  /comments?project=&file=
POST /comments
POST /shares            {projectId, expiresAt?, password?, allowDownload?}
GET  /share/:token      （公开读，带密码时先 POST 校验）
GET  /events            SSE：comment.created / annotation.updated / version.created / member.online
GET  /notifications
POST /notifications/read
```

## 7. 前端存储抽象

`public/storage.js`（待建）定义同一组方法，两个实现：

- `local`：现在的 localStorage + IndexedDB（离线可用、单机）
- `remote`：`/api`（多端一致）

`cloud.js` 已有连接与同步雏形；迁移时把「项目列表 / 设计稿 / 评论 / 分享」四类读写收敛到这一层，页面代码不再直接碰 localStorage。
本地 → 云端迁移：一次「上传到团队」把 `yt_projects` + 各项目设计稿 POST 上去；反向导出就是现有的备份 JSON。

## 8. 安全

- 密码：scrypt(N=16384,r=8,p=1) + 16 字节随机盐，逐用户；`timingSafeEqual` 比较。
- 限流：同账号 5 次失败锁 15 分钟（内存表，重启清零）；生产可换 SQLite 表。
- 会话：HttpOnly + SameSite=Lax；上 HTTPS 后加 `Secure`。
- 上传：大小上限、扩展名白名单、内容哈希、路径穿越防护（已有）。
- 分享：token 为 32 字节随机；带密码的分享用同样 scrypt。
- 备份：`data/yuntu.sqlite` + 存储桶快照；恢复演练写进运维手册。
- 审计：`events` 表记录登录、上传、分享、改密。

## 9. 部署（等架构定稿后再做）

`docker compose`：`app`（Node）+ `caddy`（TLS、静态文件）；卷挂 `data/`。
环境变量：`PORT HOST DB_PATH DATA_DIR STORAGE_DRIVER STORAGE_DIR S3_* SESSION_DAYS MAX_UPLOAD_BYTES OPEN_REGISTRATION AUTH_ALLOW_DEVICE`。
国内服务器需域名 ICP 备案；海外/香港不需要。

## 10. 里程碑

代号只是排序，正文写清楚每一步做什么、你能看到什么变化：

| 阶段 | 做什么 | 完成后你会看到 | 状态 |
|---|---|---|---|
| 服务端重建 | 换成 Fastify + TypeScript + Kysely + better-sqlite3 + 官方 S3 SDK | 代码可维护、类型有保护；接口行为不变 | ✅ 完成（5 个测试套件全绿） |
| 账号密码 | 邮箱 + 密码注册登录、限流、改密、管理员重设 | 服务器不再是"填邮箱就进"，能放到公网 | ✅ 完成（`test/auth-test.js` 7 项） |
| 云端登录接入 | 面板里填账号密码；空服务器可创建第一个账号 | 点"连接"真的登进自己的服务器 | ✅ 完成（`test/cloud-auth-test.js` 6 项） |
| **设计稿与标注上云** | 新表 `designs`（画板/图层树，gzip 后存库）；导入完成自动上传；打开项目优先读服务端并缓存到本机 | **换一台电脑打开同一项目，不用重新上传就能看到同样的画板和标注** | ✅ 完成（`test/designs-test.js` 8 项 + `test/cloud-designs-test.js` 5 项） |
| 版本历史与回收站 | `design_versions` 表 + 三个接口；标注页「历史版本」抽屉可看可恢复；项目软删除进回收站（记录操作人、保留 30 天），可恢复或彻底删除（连带清掉对象存储里的文件） | 传错了能回到上一版，删错了能找回 | ✅ 完成（`designs-test` 12 项、`versions-panel-test` 6 项、`trash-test` 8 项） |
| **回收站页面** | 工作台左侧「回收站」进入：按名称搜索、按删除日期筛选，列出类型、备注、删除时间、永久删除倒计时、操作人；可逐个恢复或彻底删除；窄屏变卡片、不横向滚动 | 点侧栏就能看到删掉的项目并找回，不用连数据库 | ✅ 完成（`trash-page-test` 8 项，1440/390 截图验收） |
| 通知与实时刷新 | `notifications` 表 + `GET /api/events`（SSE）：评论、上传新版本、恢复版本时推给同团队其他人，收到即弹提示；未读可标记 | 别人评论/传新版本，你这边不刷新也能看到 | 服务端 + 客户端都完成（`sse-test` 7 项、`cloud-auth-test` 7 项含通道连通） |
| 分享链接增强 | 分享密码、有效期、访问统计、是否允许下载；访客可按链接下载文件 | 给外部的人看，可控、可撤 | ✅ 完成（`share-test` 8 项 + `project-settings-test` 11 项） |
| **项目设置 + 分享弹窗** | 项目「更多 → 项目设置」进入成员设置/其他设置：项目成员（可管理/可编辑/可查看、添加、移除）、改名、分类、删除进回收站、退出项目；分享弹窗改成右上角浮层，可改有效期、访问密码、是否允许下载、看访问次数，并通过账号邀请加入项目 | 项目里谁能改、链接给谁看、到期和密码都能在界面上管 | ✅ 完成（`project-settings-test` 11 项；1440/390 截图验收） |
| **访客分享页** | `#/share/<token>`：未登录也能打开，有密码先输密码；显示项目摘要、设计稿元数据、原始文件（可下载时）、评论，底部显示访问次数与到期时间；点设计稿进入只读画布，可用真实图层树看所有画板、缩放/适应、看评论标记；点图层显示只读标注（位置/大小、到画板四边距离、填充/描边/圆角/阴影、文本字体字号字重行高对齐与颜色）；选中图层后悬停另一个图层显示两者间距（包含/嵌套时显示四边间距）；填充色、文字色、字号、行高、圆角、字体可一键复制；过期/取消/不存在有明确提示 | 把链接发给外部的人，对方不用注册就能看设计画布、标注和层间距，并能复制颜色字号 | ✅ 完成（`share-page-test` 14 项；1440/390 截图验收） |
| 成员与权限界面 | 邀请、角色（管理员/成员/只读）、移除；邀请未注册账号时，对方注册即入队 | 团队里谁能改、谁只能看，界面上管 | ✅ 完成（`members-test` 9 项） |
| **项目级访问控制** | 团队 owner/admin 可见全部项目；其他成员只看到自己加入的项目；项目角色 manager 可管设置/成员/分享，editor 可传文件/设计稿/评论，viewer 只读；项目列表随权限自动增删；项目设置支持批量添加/移出成员，管理后台「项目访问」用矩阵列出每位成员在每个项目里的角色，点单元格可改角色/移出，支持多选单元格批量调整、按角色筛选与导出 CSV | 没拉进项目的同事看不到这个项目，项目成员按角色各管各的，管理员能一眼审计并直接调整权限 | ✅ 完成（`project-access-test` 10 项、`admin-pages-test` 17 项含审计编辑/批量/筛选/CSV） |
| **管理后台七页** | `#/admin/*` 独立外壳：成员管理（搜索、筛选、角色、移除、邀请、待接受邀请）、用户组管理（增删改查、成员数）、席位管理（席位上限与占用）、成员加入审批（同意/拒绝、批量）、团队设置（改名、加入审核、移交）、项目访问（成员 × 项目权限矩阵，可点单元格改角色/移出，可多选批量调整，按角色筛选，导出 CSV）、系统审计（团队级只读事件流，按成员/项目/操作/日期筛选，分页与 CSV；彻底删除项目的事件仍可查） | 从账号菜单或「更多 → 团队管理」进入，用真实成员和设置，不再是演示数据 | ✅ 完成（`admin-api-test` 15 项、`admin-pages-test` 17 项、`team-audit-test` 9 项；1440/390 截图验收） |
| 部署与验收 | Docker 两段构建 + Caddy 自动 HTTPS + JSON 请求日志 + 备份/恢复脚本；两台设备同时用 | 手机和电脑同时打开同一项目，各自操作互相可见 | 部署文件与备份恢复演练**已完成**（`backup-restore-test` 6 项、`ops-test` 5 项）；等域名/服务器后实际上线 |

## 11. 本地怎么验

```bash
npm run build          # 前端
npm run server:build   # 服务端 TypeScript（node server/index.js 也会按需自动编译）
node test/auth-test.js       # 注册/登录/锁定/改密/退出/旧设备登录关闭
node test/cloud-auth-test.js # 云端面板：账号密码登录、空服务器创建首个账号
node test/server-test.js     # 项目/上传/评论/分享 全链路
node test/trash-page-test.js # 回收站页面：列表、搜索、日期筛选、恢复、彻底删除
node test/admin-api-test.js  # 团队管理接口：用户组、加入申请、设置、移交
node test/admin-pages-test.js # 后台七页：真实成员、角色、邀请、用户组、审批、设置、项目访问、系统审计
node test/team-audit-test.js   # 团队审计：跨项目/跨团队隔离、彻底删除后事件保留、筛选与分页
node test/component-spike.js   # 组件库解析 spike：Sketch/Figma 主件、实例、重名和空引用
node test/component-miner-test.js # 组件候选挖掘：重复结构、变体、背景过滤、置信度
node test/component-library-test.js # 组件候选 API：权限、项目列表、候选、缓存
node test/component-scan.js --db <path> # 存量 designs.payload 候选扫描报告
node test/project-settings-test.js # 项目设置 + 分享弹窗：成员角色、改名、分类、删除、链接选项
node test/share-page-test.js # 访客分享页：密码、项目摘要、设计稿/文件/评论、下载、失效链接
node test/project-access-test.js # 项目级权限：列表过滤、读写/管理分级、团队管理员放行
node test/backup-restore-test.js # 备份恢复演练：在线快照、文件字节、评论、回滚
node test/ops-test.js       # 部署行为：JSON 日志、request id、Secure Cookie、固定 CORS
npm run serve                # http://127.0.0.1:8787
node server/reset-password.js someone@example.com 'new password'
```

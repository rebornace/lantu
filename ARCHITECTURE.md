简体中文 | [English](ARCHITECTURE.en.md)

# 架构

蓝兔是一套可私有部署的设计交付工作台：同一套前端既能在浏览器本地模式下独立使用，也能连接 Node 服务端切换到云端模式。

## 目标与边界

- **数据自持**：账号、项目、设计稿、原始文件、评论、版本和审计记录保存在自己的 SQLite 或 PostgreSQL 数据库与存储中。
- **单团队自部署优先**：单进程 + SQLite 足够支撑一个团队的日常交付；存储可切换为本地磁盘或 S3 兼容对象存储。
- **一套渲染路径**：不同来源的设计稿统一落到「底板 + 可选中图层」的数据结构，由同一个查看器负责缩放、标注和切图。
- **凭据只留在浏览器**：蓝湖 Cookie 与 Figma 访问令牌不写库、不进日志，服务端只按请求转发需要用到的数据。
- **实时用 SSE**：评论、版本、通知和在线成员通过服务端事件流刷新；不做设计稿在线编辑和 CRDT 协同。

## 技术栈

| 层 | 技术与说明 |
| --- | --- |
| 页面 | `public/` 下的原生 JavaScript 与手写 CSS，不依赖前端框架；`app.js` 负责工作台，`project.js` 负责项目页、标注与代码工作台，`cloud.js` 负责服务端通信 |
| 设计稿解析 | 浏览器内解析，源码在 `src/`；Sketch 读取 ZIP/JSON，PSD/PSB 使用 `ag-psd`，Figma 使用 `openfig-core` 与 kiwi 解释器，SVG/图片按几何与像素生成图层；`build.js` 用 esbuild 打包到 `dist/vendor/` |
| 服务端 | `server/src/`：Fastify 5 + TypeScript；`server/index.js` 只是启动器，源码比构建新时自动编译 |
| 数据库 | SQLite（`better-sqlite3`）或 PostgreSQL（`pg`）+ Kysely；迁移集中在 `server/src/db.ts`，`schema_migrations` 记录版本；查询集中在 `server/src/repositories/` |
| 文件存储 | 本地磁盘或任意 S3 兼容对象存储（AWS SDK v3：AWS S3、阿里云 OSS、MinIO、R2 等）；原始文件按内容寻址（SHA-256） |
| 实时更新 | 服务端事件流 `GET /api/events`（SSE），用于评论、版本、通知和页面刷新；可选 Redis Pub/Sub 在多实例间转发事件，未配置时使用进程内广播 |
| 鉴权 | 邮箱/手机号 + 密码；scrypt 每用户盐；会话 Cookie 与 API Token 在数据库中只存 SHA-256 哈希 |
| 命令行、插件与 MCP | `cli/lantu.js` 只依赖 Node.js 内置模块；`mcp/` 提供 MCP 工具层（本地 stdio 与服务端 `/mcp` 共用，写工具需要 write 权限 Token）；`figma-plugin/` 与 `xd-plugin/` 使用项目写入 Token 调用 `/api/plugin/*` |
| 部署 | Docker 两段构建 + Docker Compose + Caddy 自动 HTTPS；支持 PostgreSQL + Redis 多实例；备份脚本支持 SQLite 在线快照 / PostgreSQL `pg_dump`、本地文件与 S3 异地备份 |
| 测试 | Node 测试脚本 + 无头 Chrome/Edge（经 `test/browser.js` 探测），GitHub Actions 在 Linux 上运行完整套件 |

### 为什么同时使用 JavaScript 和 TypeScript？

这是有意的取舍，不是遗漏：

- **服务端用 TypeScript**：数据库模型、接口参数、权限和业务规则较多，Kysely 与 Fastify 的类型检查能在编译期发现错误；服务端有独立的构建步骤（`tsc`），适合使用类型系统。
- **页面保持原生 JavaScript**：`public/` 不引入前端框架和打包器，浏览器可以直接加载源码，部署简单、调试直接，也延续了项目现有的 ES5 风格写法。只有 `src/` 里的设计稿解析器需要 esbuild 打包。
- **CLI 与插件保持 JavaScript**：CLI 需要零依赖、能被直接复制到 CI 仓库运行；插件运行在设计工具提供的沙箱环境中，同样不适合引入额外构建链。

如果未来要统一为 TypeScript，前端需要引入编译步骤并改造大量原生页面脚本，收益主要是类型提示；目前优先保持部署简单与页面直接可运行。

## 项目目录结构

```text
.
├── public/                     # 前端页面与样式（原生 JS + CSS）
│   ├── index.html              # 单页入口
│   ├── app.js                  # 工作台：项目/文件夹/团队管理入口
│   ├── project.js              # 项目页、标注、代码工作台、组件库界面
│   ├── cloud.js                # 服务端通信、登录态与同步
│   ├── design-import.js        # 浏览器端导入与画布渲染辅助
│   ├── code-map-ui.js          # 组件代码映射界面
│   └── styles/                 # theme.css、project.css、workbench.css 等
├── src/                        # 设计稿解析器（Sketch / PSD / Figma / SVG / 图片）
├── server/
│   ├── index.js、launch.js     # 启动器与按需编译
│   ├── src/
│   │   ├── config.ts           # 环境变量
│   │   ├── app.ts              # Fastify 装配（CORS、Cookie、上传、静态兜底）
│   │   ├── db.ts               # 表结构与迁移
│   │   ├── storage.ts          # 本地盘 / S3 驱动
│   │   ├── routes/             # HTTP 路由（薄）
│   │   ├── repositories/       # 数据库查询（唯一写 SQL 的地方）
│   │   └── services/           # 鉴权、代码生成、切图、组件挖掘等业务规则
│   ├── backup.js               # 备份脚本
│   ├── restore.js              # 本地恢复脚本
│   ├── restore-remote.js       # 从 S3 兼容桶恢复
│   └── Dockerfile              # 服务端镜像
├── cli/lantu.js                # 命令行工具（零依赖）
├── mcp/                        # MCP 工具层与本地 stdio 入口
├── figma-plugin/               # Figma 插件
├── xd-plugin/                  # Adobe XD 插件
├── ci/                         # GitHub Actions / Jenkins 与 Webhook relay 示例
├── examples/                   # React、Vue、Storybook 与 Token 文件接入示例
├── deploy/                     # Caddyfile、backup.sh、restore.sh、reset-data.sh
├── test/                       # Node/无头浏览器测试脚本
├── build.js                    # 页面复制与解析器打包
├── package.json
├── docker-compose.yml          # 本机/开发编排
├── docker-compose.prod.yml     # 生产编排（Caddy + 应用）
├── .env.example                # 本地环境变量示例
├── .env.production.example     # 生产环境变量示例
└── *.md                        # 项目文档
```

`dist/` 是 `npm run build` 的产物，`server/data/` 是运行时数据库与上传文件目录，两者都不提交到仓库。

## 总体结构

```text
浏览器（静态页面 + 本地解析）
  │  HTTPS
  ▼
Caddy（TLS、静态文件与反向代理）
  │
  ▼
Node 进程（Fastify API）
  ├── SQLite（WAL）或 PostgreSQL：账号、项目、设计稿 JSON、评论、版本、审计等
  ├── 本地磁盘或 S3 兼容存储：原始设计文件与缓存
  └── 可选 Headless Chromium：纯矢量画板切图与组件位图预览
```

本地模式不需要 Node 服务端：页面把项目与解析结果保存在 localStorage + IndexedDB，设计稿在浏览器内解析。连接服务端后，页面自动切换到云端模式，项目、设计稿、评论、分享和版本以服务端为准。

## 数据流

1. **导入**：Sketch/PSD/`.fig`/SVG/图片在浏览器解析；Figma 链接与蓝湖链接由服务端代理第三方接口后交给浏览器整理；插件直接把画板与图层发送到 `/api/plugin/designs`。
2. **保存**：原始文件按内容哈希存入本地磁盘或对象存储；解析结果（画板、图层树、标注字段）gzip 后存入 `designs` 表，重传同名文件时更新原设计稿并把旧内容放入 `design_versions`。评论、分享、搜索索引和资源统计围绕设计稿组织。
3. **查看与标注**：页面读取底板和图层树，渲染统一画布；标注、切图、颜色/字体/圆角/阴影提取都在前端完成，写操作按项目角色校验后提交服务端。
4. **实时更新**：评论、审批、版本恢复和成员变更写入事件与通知表，再通过 `GET /api/events` 推送给同团队的在线页面。
5. **交付与自动化**：交付检查、代码生成和资源汇总由共享的纯函数与聚合服务完成；CLI、OpenAPI、切图任务、Webhook 和 CI 示例读取同一套项目数据。
6. **删除与恢复**：项目软删除进入回收站（保留 30 天）；彻底删除级联清理关联表与对象存储文件，团队审计保留 `project.purged` 等历史记录。

## 权限模型

- **团队角色**：`owner` / `admin` / `member` / `viewer`；管理成员、用户组、席位、加入审批、团队设置和系统审计。
- **项目角色**：`manager` 可管理项目设置、成员、分享与删除；`editor` 可上传、编辑设计稿和评论；`viewer` 只读。
- **项目可见性**：团队管理员可访问全部项目；其他成员只能看到被加入的项目。接口逐项校验权限，列表接口按权限过滤。
- **Access Token**：项目 PAT 继承创建者当前权限并限制在单个项目；OAuth 用户令牌按 scope（`read` / `download` / `write` / `manage` / `team`）和用户当前角色校验。令牌只保存哈希并记录使用审计。
- **公开分享**：`#/share/<token>` 为只读访问，可设置密码、有效期、下载开关、历史版本和水印，不暴露登录账号。

## 关键实现说明

### 服务端边界

- 路由只负责参数校验与响应；业务规则放在 `services/`，SQL 集中在 `repositories/`。
- 数据表与迁移由 `server/src/db.ts` 管理，启动时自动执行；完整表结构和接口列表见 [SERVER.md](SERVER.md)。
- 安全边界（代理信任、限流、CSP、上传限制、出站请求白名单、备份加密提示）见 [SERVER.md](SERVER.md) 与 [SECURITY.md](SECURITY.md)。
- 部署、HTTPS、备份恢复和监控见 [deploy/README.md](deploy/README.md)。

### 组件候选库

组件库只消费已保存的 `designs.payload`，按统一的结构指纹挖掘「组件候选」，不读取原始设计文件，也不声称恢复原始主件—实例关系。候选支持置信度分层、团队确认/合并/拆分、个人忽略和真实位图预览（无 Headless 时回退 SVG）；组件映射按结构哈希关联到代码组件，并支持 Code Connect 文件的导出与导入。相关端点见 [CLI.md](CLI.md) 与 [SERVER.md](SERVER.md) 的组件 API 说明。

### Agent 上下文、实现验证、设计 QA 与设计系统同步

- `services/agent-context.ts` 从真实设计稿生成受 token 预算约束的只读上下文（画板、文字、真实 token、评论，可选图层与原型），并对归档版本与当前版本做语义 diff（画板、图层字段、文字样式与 token 的增删改）；输出确定，不调用模型。预算同时考虑 ASCII 与中日韩字符的密度，超出时按比例裁剪数组并在必要时丢弃原型，返回 `estimatedTokens`、`truncated` 与裁剪前的完整计数。
- `services/visual-check.ts` 复用切图服务把画板渲染为 PNG（有底板时不需要 Chromium），把实现截图与基线做逐像素对比，同时生成差异高亮图（差异像素红色叠加，差异包围盒与高差异区域画框），返回差异比例、差异包围盒、高差异区域、宽高比，以及按最小/最深图层归因的 `diffLayers`（图层名、路径/组件、裁剪框、差异像素与占比、期望样式和项目 Token 别名提示）和 `unmatchedDiffPixels`；`ok` 需要差异比例不超过阈值且宽高比一致。同一服务还提供 `renderRegion`，按 `layerIndex` 或 `x,y,w,h` 裁剪画板（支持 `scale` 与 `padding`）；验证图库中的 baseline/screenshot/diff 也支持按区域裁剪（`services/image-crop.ts`）。截图可以是 base64（最大 8 MB）或 URL：URL 复用 `checkTarget`/`fetchChecked` 的出站防护，私有地址受 `WEBHOOK_ALLOW_PRIVATE` 控制，只跟随同源跳转，流式读取最多 8 MB；`POST /api/v1/projects/:id/designs/:designId/verify` 单独放宽请求体上限以容纳 base64 截图，并限制画板与截图像素数量。
- `services/verifications.ts` 把每次验证的基线、实现截图、差异高亮图和结果元数据保存到存储与 `verifications` 表（记录操作人、来源、提交/分支/标签），提供历史列表、详情与图片读取；页面、v1 API 与 MCP 共用同一服务。每个设计稿保留最近 50 条，项目彻底删除或设计稿删除时一并清理对应图片。项目页的「实现验证」对话框通过会话认证的 `/api/projects/:id/.../verifications` 路由调用同一服务，支持上传截图文件或填写 URL，并查看三张图片与历史。
- `services/design-qa.ts` 提供纯确定性、不调用模型的设计 QA：按 WCAG AA 计算文字与实际背景（自下而上合成纯色图层，图片/渐变/旋转背景跳过不猜）的对比度；识别名称像按钮/图标/输入等交互图层并检查触控目标（低于 24px 为错误，低于 44px 为提醒，阈值可配）；按字号/字重/行高/换行估算文字溢出；在所选范围内查找近似重复的颜色、字号和圆角，并给出合并到更常用值及复用项目 Token 别名的建议。支持按画板、类别、级别、触控阈值过滤，输出 Markdown/CSV/JSON 导出；`services/color-utils.ts` 为 QA 与视觉验证共用颜色解析、合成与对比度计算。
- `services/token-formats.ts` 把真实 token 导出为 DTCG、CSS 变量、Tailwind v3 配置、Tailwind v4 `@theme` 样式表或 JSON，支持团队级与项目级导出、项目 Token 别名（`services/token-aliases.ts` 按「类别+真实值」维护、项目内唯一）与统一前缀；`services/token-drift.ts` 解析仓库里的 token 文件（同样的五种格式）并按 token 名称与当前项目真实 token（含别名和前缀）对比，输出新增、删除、改值与最新导出内容。`services/components.ts` 的使用报告汇总已确认组件、使用来源、分组、代码映射、未映射组件、未关联 Code Map 与按使用次数加权的覆盖率，并支持按项目/设计稿限定范围。`examples/` 提供 React、Vue、Storybook 与 Token 文件接入示例。
- 以上能力同时通过 v1 API、CLI 与 MCP 工具（`get_design_context`、`get_design_changes`、`check_design_qa`、`render_design`、`render_region`、`compare_screenshot`、`list_verifications`、`get_verification`、`get_verification_image`、`export_design_tokens`、`check_token_drift`、`get_component_usage`）暴露；CI 集成示例见 `ci/verify-implementation.yml`（验证并评论 PR）与 `ci/token-drift.yml`（漂移检测并自动创建 PR）。

### 切图

切图支持底板裁剪和 Headless 浏览器重绘两种方式：有底板时直接裁剪，纯矢量画板可用 `renderMode=full` 重绘；生产镜像默认不包含 Chromium，需要时通过 `WITH_CHROMIUM=1` 构建。细节见 [CLI.md](CLI.md) 的切图说明与 [SERVER.md](SERVER.md)。

## 演进方向

- 换用 PostgreSQL：主要改动 `db.ts` 的客户端与迁移方言，保持 SQL 只在 `repositories/`。
- 多实例部署已支持共享 PostgreSQL 数据库、Redis 限流与事件推送；下一步是把耗时渲染或解析任务拆到独立 Worker，并支持跨主机的共享切片缓存/对象存储。
- 扩展新导入来源或新代码目标时，先落到统一的画板/图层结构，再复用同一套查看器、标注、交付与组件提取链路。

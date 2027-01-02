简体中文 | [English](CHANGELOG.en.md)

# 更新日志

## 1.0.0（未发布）

首个公开版本仍在准备中。主要能力：

- OIDC SSO 与 SCIM 2.0 暂不包含在 `main`，保留在独立分支 `feature/oidc-scim`。
- 浏览器本地模式和可选服务端（Fastify + SQLite + 本地磁盘或 S3 兼容存储）。
- 导入 Sketch、PSD、Figma、SVG、图片和蓝湖项目，支持标注、评论、审批、版本、分享、切图、交付检查和代码导出。
- 团队与项目权限、实时通知、API Token、CLI、MCP（本地 stdio 与远程 `/mcp`，远程支持 OAuth 2.1 / Bearer，含只读与按权限写入工具）、Webhook、Figma / Adobe XD 插件和 CI 示例。
- Docker Compose + Caddy 部署、备份恢复、每周数据重置、健康检查和 Prometheus 指标。
- 统一 Access Token：项目 PAT 与用户级 OAuth Token 共用 `access_tokens`，按 `read` / `download` / `write` / `manage` / `team` scope 控制；令牌只存哈希。
- 评论的完整流程可以经 v1 API 和 MCP 完成：按状态和设计稿筛选、读取、修改、回复、解决、重开、指定验收人、通过。页面、API 和 MCP 走同一段评论逻辑，Agent 发出的评论同样通知项目成员并触发 Webhook。`list_comments` 的 `limit` 现在返回最新的 N 条（此前取的是最早的）。
- 项目的整个生命周期可以经 v1 API 和 MCP 完成：新建，修改名称、文件夹、类别、封面、评论验收和画布分组，复制为模板，收藏，移进回收站。新建、修改、复制、删除项目的逻辑抽成了服务层，页面、API 和 MCP 共用。新建项目这类不属于单个项目的操作需要账号级 Token。
- 账号级 Token：在头像菜单 →「账号 Token」创建，代表一个账号而不是某个项目，供跨项目工作的 Agent 和 CLI 使用（新建项目、文件夹、回收站、搜索）。经 API 创建的 Token（项目的或账号的）权限不能超过创建它的 Token；也可以经 v1 API 和 MCP 列出、创建、撤销账号级 Token。Token 的签发与撤销收进了服务层。
- 文件夹、回收站、搜索和团队资源都进了 v1 API 和 MCP：新建、重命名、移动、删除文件夹（删文件夹不删项目）；查看回收站、恢复项目、彻底删除；跨项目搜索（项目 Token 搜它所属的项目）；读取团队资源。页面的对应路由改用同一批服务，行为不变。
- 原始文件进入 v1 API 和 MCP：列表、读取记录、上传（字节流、JSON 的 `contentBase64` 或让服务端从 URL 拉取，内网地址仍受 `WEBHOOK_ALLOW_PRIVATE` 控制）、下载（流式，或 `as=base64` 给 Agent 读取，最多 8 MB）和删除。文件存储、去重与删除统一走服务层，页面上传、API 和 MCP 共用同一段逻辑。
- 设计稿删除、项目审计、切图下载与 Webhook 投递管理进入 v1 API 和 MCP：`DELETE /api/v1/projects/:id/designs/:designId`、`GET /api/v1/projects/:id/audit`、切图 ZIP 与单张切图的 `as=base64` 返回（上限 8 MB，带 `contentPath`）、清空与重发 Webhook 投递；对应新增 `delete_design`、`get_project_audit`、`get_slice_cache`、`download_slices`、`download_slice`、`clear_webhook_deliveries`、`resend_webhook_delivery` 工具。
- 分享链接的读写与公开访问进入统一服务层（`services/shares.ts`）：创建与修改分享设置、访问密码的限流与锁定（按地址与按链接）、访问计数、公开项目页数据、设计稿、历史版本与文件下载都由页面、v1 API 和 MCP 共用同一段逻辑，响应与错误文案保持不变。
- 项目成员管理进入统一服务层、v1 API 和 MCP：查看项目成员与自己的权限、按用户 id 或账号添加成员、批量添加与移出、修改角色、移除成员（自己离开需要 `write` 或 `manage` scope，他人需要 `manage`）、保留项目创建者；页面路由改用 `services/project-members.ts`，新增 `/api/v1/projects/:id/members...` 接口与 6 个 MCP 工具。
- 组件库与 Code Map 进入统一服务层、v1 API 和 MCP：组件候选列表与真实预览、个人忽略、团队确认、手动与建议分组、分组的拆分、组件到代码映射（自动生成或覆盖 React / Vue Code Connect 文件）、导入解析与 ZIP 导出；页面路由改用 `services/components.ts`，新增 13 个 MCP 工具和 `/api/v1/components...` 接口。读操作需要账号级 Token，改动需要 `write` scope 并继续受团队角色约束（访客只能读和维护个人忽略列表）。
- 通知进入 v1 API 和 MCP：`GET /api/v1/notifications`、`POST /api/v1/notifications/read` 以及 `list_notifications` / `mark_notifications_read` 工具让 Agent 查看 Token 所属账号的通知并标记已读；读取需要账号级 Token，标记已读还需要 `write` scope。
- 团队管理进入统一服务层、v1 API 和 MCP：团队的创建与设置、移交所有者、成员与角色、用户组、成员邀请、加入链接与公开预览/接受、加入申请与审批、项目访问矩阵、团队审计都可以经 `/api/v1/teams...` 和 27 个团队 MCP 工具完成。普通读取使用账号级 Token 的 `read`，管理类读取（邀请、加入链接、加入申请、访问矩阵、团队审计）与所有改动需要 `team` scope，并继续受调用者当前团队角色约束（管理员只能管理权限更低的成员，最后一位所有者不可移除）；页面原有路由和注册邀请流程保持原有响应与文案不变。
- 设计稿、项目 API Token 与项目 Webhook 的页面路由收进服务层（`services/designs.ts`、`services/project-tokens.ts`、`services/project-webhooks.ts`），页面、v1 API、插件与 MCP 共用校验、通知、Webhook 与审计；项目审计要求 `manage` scope 且为项目管理员，团队管理类读取要求 `team` scope 且为管理员，自己退出项目接受 `write` 或 `manage` scope。
- `list_component_library` 与 `GET /api/v1/components` 增加分页与过滤：默认每页 50 个候选（最多 200），`q` 按名称或 key 过滤，返回 `total`、`limit`、`offset`、`hasMore`。
- 蓝湖与 Figma 的外部导入明确保留在页面侧，凭证不经过 MCP，文档已说明边界。
- Agent Context 与语义 Diff：新增 `GET /api/v1/projects/:id/designs/:designId/context` 与 `…/changes` 及 MCP 工具 `get_design_context`、`get_design_changes`；上下文按 `maxTokens` 预算裁剪画板/文字/真实 token/评论/原型（考虑中日韩字符密度，`boardIndex` 同时限定 token 与计数），diff 输出画板、图层字段、文字样式和 token 的增删改。
- 实现验证闭环：新增画板渲染与截图对比接口 `GET …/designs/:designId/render`、`POST …/designs/:designId/verify` 及 MCP 工具 `render_design`、`compare_screenshot`；无需 Chromium 即可从设计稿预览图渲染基线，返回差异比例、差异包围盒、高差异区域和宽高比检查；截图 URL 复用 SSRF 防护并按 8 MB 流式截断，验证接口单独放宽请求体上限并限流，`ci/verify-implementation.yml` 提供 GitHub Action 示例。
- 视觉差异定位与区域裁剪：`POST /api/v1/projects/:id/designs/:designId/verify` 的结果新增 `diffLayers`（把差异像素归因到最具体的图层/组件，含路径、差异像素与占比、裁剪框、期望样式和项目 Token 别名提示）与 `unmatchedDiffPixels`；`GET …/render` 支持 `layerIndex` 或 `x,y,w,h` 裁剪图层/区域（可选 `scale`、`padding`），验证图片接口也支持同样的裁剪；新增 MCP 工具 `render_region` 和 CLI `render`，项目页「实现验证」面板展示差异定位列表，`get_verification_image` 支持局部裁剪。
- 规则化设计 QA：新增 `GET /api/v1/projects/:id/designs/:designId/qa`（及页面路由）、MCP 工具 `check_design_qa` 和 CLI `qa`，按确定性规则检查 WCAG AA 文字对比度、触控目标尺寸（最低 24px、建议 44px）、文字溢出估算和近似重复的颜色/字号/圆角（引用项目 Token 别名给出合并建议）；支持按画板/类别/级别/触控阈值过滤与 Markdown/CSV/JSON 导出；项目页「更多」菜单和交付看板新增「设计 QA」面板。新增 `test:design-qa` 与 `test:design-qa-ui`，并扩展 `test:agent-tools`、`test:visual-verify` 与 `test:agent-eval`。
- 实现验证历史与差异高亮：`POST /api/v1/projects/:id/designs/:designId/verify` 现在会保存基线、实现截图、差异高亮图与验证记录（操作人、提交/分支/标签），新增历史列表、详情与图片接口以及 MCP 工具 `list_verifications`、`get_verification`、`get_verification_image`；每个设计稿保留最近 50 条，删除设计稿或彻底删除项目时清理对应图片。项目页新增「实现验证」面板（头部按钮与更多菜单均可打开），支持选择设计稿/画板、上传截图或填写 URL、设置阈值与容差、查看三张图片和历史；`ci/verify-implementation.yml` 会在 PR 上用同一条评论更新结果并上传差异图。
- 监控与发布演练：`/metrics` 新增 HTTP 计数（`lantu_http_requests_total{method,status}`、`lantu_http_5xx_total`）；新增 `deploy/monitoring/`（Prometheus、Alertmanager、告警规则与中英文说明）和 `deploy/backup-drill.sh` 线上 SQLite 备份恢复演练脚本。
- 登录设备管理：新增迁移 `005_session_metadata`（记录会话 IP 与 User-Agent）、`GET /api/me/sessions`、`DELETE /api/me/sessions/:id`、`POST /api/me/sessions/revoke-others`；头像菜单新增「登录设备」弹窗，显示当前/其他设备的浏览器、系统、登录时间、有效期与 IP，可退出单个其他设备或一键退出其他全部设备，并写入 `auth.session.revoked` 审计事件；补充 `test:sessions-ui` 浏览器测试并扩展 `test:session-store`。
- 首次使用引导：空云端账号的主页显示「快速开始」卡片（创建示例项目 / 新建空项目 / 暂不需要），可一键解析并保存示例设计稿、创建一条示例评论并打开项目；创建项目后自动隐藏，跳过选择按账号记住；同步补充 `test:onboarding` 浏览器测试。
- 发布与 Agent 工作流：新增 `server/preflight.js`（`npm run release:check`，检查生产环境变量/占位符/弱密钥且不打印敏感值）、`server/smoke.js`（`npm run smoke`，检查健康、静态资源与 301 跳转）和 `RELEASE.md`/`RELEASE.en.md` 发布及备案切换清单；MCP 新增 4 个任务 Prompt（`review_design_changes`、`implement_design`、`sync_design_tokens`、`triage_comments`）与 `prompts/list`/`prompts/get`；新增 `AGENT.md`/`AGENT.en.md` 工作流文档与 `test:agent-eval` 任务评测，`test:postgres` 增加 PostgreSQL `pg_dump` 加密备份与 `pg_restore` 新库恢复验证。
- PostgreSQL 与 Redis 多实例：服务端可通过 `DATABASE_URL` 使用 PostgreSQL（同一套迁移在启动时自动执行，多实例用事务级 advisory lock 串行迁移，二进制设计稿使用 `bytea`，搜索改用 `strpos`，健康检查与指标显示 PostgreSQL 驱动与数据库大小）；新增 `REDIS_URL` / `REDIS_PREFIX` 后限流计数与实时事件通过 Redis 共享，Redis 不可达时回退进程内实现；`backup.js` / `restore.js` 支持 PostgreSQL `pg_dump` / `pg_restore`；新增 `test:postgres` 与 `test:redis`。
- 实时刷新与排障：项目页评论拉取加入请求序号，避免并发通知导致的旧响应覆盖新状态；SSE 断线重连后自动重新同步评论与设计稿；评论通过/解决/重开时除通知作者外，也向项目其他成员发送 `comment.status` 通知，多人打开交付看板时状态实时更新（修复 `test:live` 偶发超时）。
- Token 别名页面编辑器与组件覆盖率界面：项目资源库增加「Token 别名」弹窗，可读取、校验、保存或删除项目 Token 别名；组件库页面显示覆盖率、按使用次数加权覆盖率、已映射数量与未关联 Code Map，并在映射变更或切换项目筛选时刷新。
- CLI 写入命令：`projects create|update|delete|restore`、`comments add|resolve|reopen|approve`、`tokens list|create|revoke`、`project-tokens create|revoke`、`webhook set|test|delete`、`folders list|create|update|delete`；`test:cli` 覆盖创建、更新、撤销、移动与清理流程。
- Token 命名规则与别名：新增项目 Token 别名表与 `GET|PUT /api/v1/projects/:id/design-tokens/aliases`、MCP 工具 `list_token_aliases`、`set_token_aliases`，别名按 token 真实值绑定、项目内唯一并用于全部导出格式与漂移检测；导出与漂移检测支持统一 `prefix`；项目页资源库增加格式选择与「导出 Token」按钮。`export_design_tokens`、`check_token_drift` 支持 `prefix`。
- 组件覆盖报告可按项目或设计稿过滤：`GET /api/v1/components/usage` 与 MCP `get_component_usage` 支持 `projectId`、`designId`，只挖掘所选范围的设计稿并返回 `filters`。
- 新增 `examples/`：提供 React、Vue、Storybook（`.storybook/preview.ts`、Token 总览与 Button stories）以及 Token 文件接入说明（中英文）。
- 设计 Token 同步增强：新增项目级导出 `GET /api/v1/projects/:id/design-tokens/export`（支持项目 Token）、Tailwind v4 `@theme` 格式 `tailwind4`、Token 漂移检测 `POST /api/v1/projects/:id/design-tokens/drift` 与 MCP 工具 `check_token_drift`；`export_design_tokens` 支持 `tailwind4` 与 `projectId`。新增 `ci/token-drift.yml`，在检测到漂移时自动更新 token 文件并创建/更新 PR。
- 设计系统 ↔ 代码：新增 `GET /api/v1/resources/export`（DTCG / CSS 变量 / Tailwind 主题 / JSON，支持 `download=1`）与 `GET /api/v1/components/usage`（组件覆盖率、使用来源、分组、未映射组件、按使用次数加权覆盖率与未关联 Code Map），并新增 MCP 工具 `export_design_tokens`、`get_component_usage`。
- 拆分 v1 API 路由：`server/src/routes/api.ts` 只保留注册，按领域拆为 `routes/api/` 下的共享访问层、项目、设计稿/切图、评论、文件、项目设置、组件库、团队、工作区、账号、插件、文档与 MCP 模块。
- MCP 工具失败时除错误消息外，第二段文本返回 `{ error, code, status }` JSON 便于 Agent 判断权限、参数或目标问题；`list_projects` 与 `list_component_code_maps` 增加分页（默认 100/50，最大 500/200）与 `total`、`hasMore`，代码映射支持 `q` 过滤。
- 组件库页面改为每次显示 60 组并支持「显示更多」，筛选条件变化时自动回到第一页，避免候选很多时一次渲染全部卡片。
- CLI 增加管理查看命令：`teams`、`team-members`、`team-invites`、`notifications [--read] [--ids ...]`、`project-members`、`project-tokens`、`webhook`、`webhook-deliveries`，并新增 `test:cli` 覆盖。
- 账号 Token 弹窗补充各 scope（下载、写入、管理、团队）的说明，提示按需最小授权。
- 备份可选加密：设置 `BACKUP_ENCRYPTION_KEY` 后，`backup.js` 用 AES-256-GCM 加密数据库与本地文件，`restore.js` / `restore-remote.js` 恢复时需要同一口令；未设置时行为不变。
- 备份默认未加密，请放在访问受控的位置。

简体中文 | [English](MCP.en.md)

# MCP

蓝兔提供 MCP 接口，让 Claude Desktop、Claude Code、Cursor、Codex、Copilot 等支持 MCP 的 Agent 读取项目、设计稿、交付检查、评论和组件，也能新建、修改、复制和删除项目，并管理队员、用户组、邀请与加入申请；写工具需要带对应权限的 API Token。

蓝兔本身不调用模型，也不需要模型 API Key；模型和订阅由用户自己的 Agent 提供。

## 本地 stdio

1. 在蓝兔里创建 API Token：只操作一个项目，在「项目设置 → 开发者」创建项目 Token；要跨项目工作（新建项目、文件夹、回收站、搜索）或管理团队（成员、用户组、邀请链接、加入申请、审计），在右上角头像菜单 →「账号 Token」创建账号级 Token，并勾选「团队管理」（`team` scope）。
2. 配置环境变量，或者先运行 `node cli/lantu.js login --base ... --token ...`：

```bash
export LANTU_BASE=https://design.example.com
export LANTU_TOKEN=ytk_xxx
export LANTU_PROJECT=<可选的项目 id>
```

3. 启动：

```bash
node mcp/server.js
# 或
npm run mcp
```

在支持 stdio MCP 的客户端中配置，例如：

```json
{
  "mcpServers": {
    "lantu": {
      "command": "node",
      "args": ["/path/to/lantu/mcp/server.js"],
      "env": {
        "LANTU_BASE": "https://design.example.com",
        "LANTU_TOKEN": "ytk_xxx"
      }
    }
  }
}
```

各客户端的配置文件位置不同，按对应客户端的 MCP 文档放置即可。

## 远程 `/mcp`

服务端在现有 Fastify 应用里提供 `POST /mcp`（Streamable HTTP）：

```text
https://你的域名/mcp
Authorization: Bearer ytk_xxx
```

- 复用 Access Token、项目范围和审计；项目 API Token 继续按项目隔离；
- 不需要额外容器或独立 MCP 服务；
- 支持 OAuth 2.1（动态客户端注册 + PKCE），也接受 `ytk_...` Access Token 的 Bearer 认证；
- OAuth 客户端会打开蓝兔登录/授权页，按客户端申请的 scope 授权；生成用户级 OAuth Access Token，可访问该用户有权限的项目；
- 支持的 scope：`read`、`download`、`write`、`manage`、`team`；`read` 始终包含；
- Token 在数据库只存哈希，可在对应的项目/账号设置中撤销；
- 元数据端点：`/.well-known/oauth-protected-resource`、`/.well-known/oauth-authorization-server`；
- `GET /mcp` 返回 405，`DELETE /mcp` 返回 204。

在 Claude / ChatGPT 等客户端的自定义 connector 中填 `https://你的域名/mcp`，按提示登录并授权；不支持 OAuth 的客户端可以直接配置 `Authorization: Bearer ytk_...`。

每个自部署实例提供自己的 `/mcp`，不需要把设计数据发到蓝兔官方托管的 MCP 服务。

## Prompts（任务模板）

MCP 还提供 4 个任务型 Prompt（`prompts/list` / `prompts/get`），客户端可以把它们显示成可直接运行的模板；Prompt 只是文字说明，不调用模型：

| Prompt | 参数 | 用途 |
| --- | --- | --- |
| `review_design_changes` | `projectId`、`designId`、`from`、`to`（可选） | 读取语义 diff 与上下文，按画板评审并在需要时写评论 |
| `implement_design` | `designId`（必填）、`projectId`、`boardIndex`、`target` | 读取上下文与 Token，先跑设计 QA，实现代码，再用 `compare_screenshot` 定位差异并迭代验证 |
| `sync_design_tokens` | `projectId`、`format`、`prefix`、`fileContent`（可选） | 导出 Token、检测漂移并更新仓库文件 |
| `triage_comments` | `projectId`、`status`、`designId`（可选） | 按设计稿/画板整理评论，确认后解决或通过 |

更完整的工作流步骤、验收标准与操作边界见 [AGENT.md](AGENT.md)。

## 工具

| 工具 | 权限 | 用途 |
| --- | --- | --- |
| `list_projects` | 读 | 列出 Token 可见的项目；分页返回（默认 100，最多 500），带 `total` 与 `hasMore` |
| `get_project` | 读 | 项目基本信息 |
| `get_project_overview` | 读 | 项目概览：设计稿、最近评论、组件和文件数量 |
| `create_project` | manage | 新建项目；需要账号级 Token |
| `update_project` | manage | 修改项目的名称、文件夹、类别、封面、评论验收和画布分组 |
| `delete_project` | manage | 把项目移进回收站，30 天内可以恢复 |
| `get_project_audit` | manage | 项目访问审计：谁打开、下载、分享、修改过；需要 `manage` scope 且调用者是项目管理员（团队管理员、项目经理或创建者），可按 `actor`、`kind`、时间与分页过滤 |
| `copy_project` | 写 | 把项目复制为模板：设计稿和默认的原始文件；评论、版本、分享、Token、Webhook 不带走 |
| `star_project` / `unstar_project` | 读 | 收藏 / 取消收藏项目（只影响 Token 所属账号） |
| `list_project_members` | 读 | 项目成员、角色，以及当前账号的角色和是否可管理项目 |
| `add_project_member` | manage | 按用户 id 或账号添加项目成员（manager / editor / viewer），对方须先是团队成员 |
| `add_project_members` | manage | 批量添加项目成员；创建者与非团队成员会被跳过 |
| `update_project_member_role` | manage | 修改项目成员角色；项目创建者必须保留 manager |
| `remove_project_member` | manage / write | 移除项目成员；移出他人需要 manage，自己离开需要 write 或 manage；创建者不可移除 |
| `remove_project_members` | manage | 批量移出项目成员；创建者与非成员会被跳过 |
| `list_folders` | 读 | 团队的文件夹，各带里面的项目数（需要账号级 Token） |
| `create_folder` | 写 | 新建文件夹，可以建在另一个文件夹里（需要账号级 Token） |
| `update_folder` | 写 | 重命名或移动文件夹（需要账号级 Token） |
| `delete_folder` | 写 | 删除文件夹；里面的项目和子文件夹上移一层，不删项目（需要账号级 Token） |
| `list_trash` | 读 | 回收站里的项目、谁删的、还剩几天（需要账号级 Token） |
| `restore_project` | manage | 从回收站恢复项目（需要账号级 Token） |
| `purge_project` | manage | 彻底删除回收站里的项目和文件，不可恢复（需要账号级 Token） |
| `search` | 读 | 搜索项目名，设计稿的名、画板、图层、文字和颜色；项目 Token 搜它所属的项目，账号级 Token 搜能打开的全部项目 |
| `get_resources` | 读 | 团队资源：跨项目汇总的真实颜色、字体、圆角、阴影和来源（需要账号级 Token） |
| `list_component_library` | 读 | 从可访问设计稿挖掘的组件候选（含忽略与确认状态）、团队组件分组、统计与项目；分页返回（默认 50，最多 200），支持 `q` 按名称或 key 过滤，返回 `total` 与 `hasMore`（需要账号级 Token） |
| `get_component_preview` | 读 | 组件候选的真实像素预览（PNG 的 base64 与 mime） |
| `ignore_component` / `unignore_component` | 写 | 在 Token 所属账号自己的组件库里隐藏 / 恢复一个候选；不影响团队组件库 |
| `confirm_component` / `unconfirm_component` | 写 | 确认 / 取消确认候选进入团队组件库；访客与非团队成员不可编辑 |
| `create_component_group` | 写 | 把最多 50 个候选合并为一个团队组件分组（已有分组的候选会连同原分组一起合并） |
| `suggest_component_groups` | 写 | 把同名同尺寸的候选建议保存为团队分组；需先扫描过组件库 |
| `delete_component_group` | 写 | 拆分（删除）团队组件分组，候选本身保留 |
| `list_component_code_maps` | 读 | 组件到代码的映射，含目标、props 与生成的 Code Connect 文件；分页返回（默认 50，最多 200），支持 `q` 按组件名或结构哈希过滤，带 `total` 与 `hasMore`（需要账号级 Token） |
| `save_component_code_map` | 写 | 创建或更新组件代码映射，自动生成 React / Vue 的 Code Connect 文件，可用 `codeConnect` 覆盖 |
| `delete_component_code_map` | 写 | 删除组件代码映射 |
| `import_code_connect` | 写（仅解析） | 解析 Code Connect 文件（最多 20 个），不保存；再调用 `save_component_code_map` 保存 |
| `list_notifications` | 读 | 账号最近的通知与未读数，最新的在前（需要账号级 Token） |
| `mark_notifications_read` | 写 | 把指定的通知标为已读；不给 `ids` 时全部标为已读（需要账号级 Token） |
| `list_teams` | 读 | 账号所在的团队及自己在每个团队的角色（需要账号级 Token） |
| `create_team` | team | 新建团队，创建者成为所有者（需要账号级 Token） |
| `get_team` | 读 | 团队详情：名称、所有者、加入审批、席位上限和自己的角色 |
| `update_team` | team | 修改团队名称、是否开启加入审批（需管理员及以上） |
| `transfer_team_owner` | team | 移交团队所有者（仅当前所有者） |
| `list_team_members` | 读 | 团队成员、角色、最后在线时间与所属用户组 |
| `invite_team_member` | team | 邀请成员：已有账号直接加入，未知账号留下待接受邀请（需管理员及以上） |
| `update_team_member_role` | team | 修改成员角色（admin / member / viewer）；只能改权限比自己低的成员 |
| `remove_team_member` | team | 移除成员；最后一位所有者不可移除，且只能移除权限比自己低的成员 |
| `set_team_member_groups` | team | 整组替换成员所属的用户组（需管理员及以上） |
| `list_team_groups` | 读 | 团队用户组及成员数 |
| `create_team_group` | team | 新建用户组（需管理员及以上） |
| `rename_team_group` | team | 重命名用户组（需管理员及以上） |
| `delete_team_group` | team | 删除用户组（需管理员及以上） |
| `list_team_invites` | team | 待接受的成员邀请（需 team 权限且为管理员及以上） |
| `cancel_team_invite` | team | 撤销成员邀请（需管理员及以上） |
| `list_team_join_links` | team | 团队加入链接及是否有效（需 team 权限且为管理员及以上） |
| `create_team_join_link` | team | 创建加入链接（角色为 viewer / member，默认 7 天有效；需管理员及以上） |
| `revoke_team_join_link` | team | 撤销加入链接（需管理员及以上） |
| `preview_join_link` | 读 | 预览加入链接对应的团队、角色、是否需要审批与过期时间（公开） |
| `accept_join_link` | team | 通过加入链接加入团队或提交加入申请（需要账号级 Token） |
| `join_team` | team | 直接加入团队，或提交加入申请（需要账号级 Token） |
| `list_team_join_requests` | team | 加入申请列表，默认 pending（需 team 权限且为管理员及以上） |
| `approve_team_join_request` | team | 通过加入申请，申请人成为 member（需管理员及以上） |
| `reject_team_join_request` | team | 拒绝加入申请（需管理员及以上） |
| `get_team_access` | team | 项目访问矩阵：团队成员与各项目的成员角色（需 team 权限且为管理员及以上） |
| `get_team_audit` | team | 团队跨项目审计，可按 actor、kind、project、时间与分页过滤（需 team 权限且为管理员及以上） |
| `list_designs` | 读 | 设计稿列表 |
| `get_design_summary` | 读 | 设计稿摘要：画板、交付检查、评论和组件数量 |
| `get_design` | 读 | 完整设计稿 JSON（可能较大） |
| `get_delivery` | 读 | 完整交付数据（可能较大） |
| `get_design_context` | 读 | 给 Agent 的精简设计上下文：按 token 预算裁剪的画板、文字样式、真实 token、评论与原型；返回 `estimatedTokens`、`truncated` 和完整计数 |
| `get_design_changes` | 读 | 设计稿语义 diff：画板、图层字段、文字样式与设计 token 的增删改；默认对比最新历史版本与当前版本 |
| `check_design_qa` | 读 | 确定性设计 QA：WCAG AA 文字对比度、触控目标尺寸（低于 24px 错误、低于 44px 提醒，`minTouchSize` 可调）、文字溢出估算、近似重复的颜色/字号/圆角；返回按画板分组的图层级问题、坐标、度量与建议，支持 `boardIndex`/`category`/`severity` 过滤与 `format=json\|markdown\|csv` 导出 |
| `render_design` | 读 | 渲染设计稿画板为 PNG（最多 8 MB，带 `contentPath` 与尺寸）；有底板时不需要 Chromium |
| `render_region` | 读 | 把设计稿画板裁剪到指定图层（`layerIndex`）或像素区域（`x,y,w,h`），支持 `scale` 0.25–4 与 `padding` 0–64；返回 PNG base64、输出尺寸、源尺寸、裁剪框与图层信息，适合查看 `diffLayers.crop` 或 QA 问题局部 |
| `compare_screenshot` | 读 | 实现验证：把实现截图（base64 或 URL，最大 8 MB）与设计稿画板做像素对比，保存基线、截图、差异高亮图与历史记录，返回差异比例、差异包围盒、高差异区域、按最具体图层归因的 `diffLayers`（图层路径/组件、裁剪框、期望样式、Token 提示）、未归因像素和宽高比是否一致；可附带 `commit`、`branch`、`label`；`ok` 需要差异达标且宽高比一致 |
| `list_verifications` | 读 | 列出一个设计稿的验证历史（新的在前），可按画板过滤并分页，返回结果、提交信息与图片路径 |
| `get_verification` | 读 | 读取单次验证记录、结果与图片路径 |
| `get_verification_image` | 读 | 读取验证图片（`baseline`、`screenshot`、`diff`）的 base64 PNG，最大 8 MB；可传 `x,y,w,h`（可选 `scale`）只读取裁剪区域并返回裁剪信息 |
| `export_design_tokens` | 读 | 把真实设计 token 导出为 DTCG / CSS 变量 / Tailwind v3 / Tailwind v4 `@theme` / JSON，返回文件名、MIME 与内容；传 `projectId` 时只导出该项目、应用项目别名并支持项目 Token，不传需要账号级 Token；`prefix` 可给所有名称加统一前缀 |
| `list_token_aliases` | 读 | 列出项目 Token 别名及当前 Token 清单（含规范 `tokenKey`，可直接用于设置别名） |
| `set_token_aliases` | 写 | 设置或删除项目 Token 别名：`aliases` 为「`tokenKey` → 小写别名」对象，传 `null` 或空串删除；别名在项目内唯一且不能与自动编号名冲突 |
| `check_token_drift` | 读 | Token 漂移检测：解析仓库里的 token 文件（`dtcg` / `css` / `tailwind` / `tailwind4` / `json`）并与当前项目真实 token（含项目别名和可选 `prefix`）对比，返回新增、删除、改值和最新导出内容 |
| `get_component_usage` | 读 | 组件库覆盖率：已确认组件及其使用来源、分组、已映射/未映射数量、按使用次数加权的覆盖率、未关联 Code Map；可用 `projectId` / `designId` 限定范围（需要账号级 Token） |
| `list_comments` | 读 | 项目评论：全部，或只看某个状态（open / resolved / approved）、某张设计稿上的；最多返回最新的 N 条 |
| `get_components` | 读 | 已确认组件清单 |
| `list_files` | 读 | 原始文件列表 |
| `get_file` | 读 | 一个原始文件的记录：名称、大小、哈希、kind、meta 和 contentPath |
| `upload_file` | 写 | 上传原始文件：传 base64 字节，或给 http/https 地址让服务端自己拉取；同一项目里相同内容只保留一份 |
| `download_file` | download | 读取文件字节（base64，最大 8 MB）；更大的文件带 Token 请求 `contentPath` |
| `delete_file` | manage | 从项目删除文件；内容没有别的文件在用时一并删除存储 |
| `get_slice_job` | 读 | 查询切图任务状态和 manifest |
| `get_slice_cache` | 读 | 项目切图缓存用量（文件数、字节数与上限） |
| `download_slices` | download | 把完成的切图任务 ZIP 以 base64 读回，最多 8 MB；更大的压缩包返回 `contentPath`，带 Bearer Token 直接下载 |
| `download_slice` | download | 把单张切图 PNG 以 base64 读回，最多 8 MB；更大的文件用 `contentPath` 直接下载 |
| `list_design_versions` | 读 | 设计稿历史版本列表 |
| `get_design_version` | 读 | 读取某个历史版本 |
| `restore_design_version` | 写 | 恢复历史版本（当前版本自动归档） |
| `get_share` | manage | 查看项目分享设置 |
| `save_share` | manage | 创建或修改项目分享链接 |
| `delete_share` | manage | 删除项目分享链接 |
| `list_account_tokens` | 读 | 账号级 Token：自己的个人 Token 和授权给 OAuth 客户端的 Token（需要账号级 Token） |
| `create_account_token` | manage | 创建账号级 Token，权限不能超过当前 Token（需要账号级 Token） |
| `revoke_account_token` | manage | 撤销账号级 Token（需要账号级 Token） |
| `list_tokens` | manage | 查看项目 API Token |
| `create_token` | manage | 创建项目 API Token |
| `revoke_token` | manage | 撤销项目 API Token |
| `get_webhook` | manage | 查看项目 Webhook |
| `save_webhook` | manage | 创建或修改项目 Webhook |
| `delete_webhook` | manage | 删除项目 Webhook |
| `list_webhook_deliveries` | manage | 查看 Webhook 投递记录 |
| `resend_webhook_delivery` | manage | 重发一条 Webhook 投递记录 |
| `clear_webhook_deliveries` | manage | 清空项目的 Webhook 投递记录 |
| `test_webhook` | manage | 发送 Webhook 测试 |
| `import_design` | 写 | 导入或覆盖设计稿 JSON（旧版本自动归档） |
| `delete_design` | 写 | 删除设计稿及其历史版本 |
| `create_slice_job` | 读/下载 | 创建切图任务；下载结果还需要 download 权限 |
| `create_comment` | 写 | 创建项目或设计稿评论；可以 @ 成员、指定验收人。项目里的其他人会像页面上发了评论一样收到通知 |
| `get_comment` | 读 | 读取一条评论：内容、状态、验收人、作者和时间 |
| `update_comment` | 写 | 修改自己写的评论内容 |
| `resolve_comment` | 写 | 把评论标记为已解决 |
| `reopen_comment` | 写 | 重新打开已解决或已通过的评论 |
| `approve_comment` | 写 | 通过评论：只有指定的验收人或项目管理员可以，且项目开启了评论验收 |
| `assign_reviewer` | 写 | 指定或清除评论的验收人（项目需开启评论验收） |

优先使用 `get_project_overview` 或 `get_design_summary`，需要具体图层时再调用 `get_design` 或 `get_delivery`。写工具需要 `write` scope，管理类操作需要 `manage`/`team` scope；具体权限还受 Token 所属账号的项目/团队角色约束。

一个项目通常这样开始：`create_project` 新建（可以放进 `create_folder` 建的文件夹），`import_design` 导入设计稿，再用 `copy_project` 以它为模板开新项目；找东西用 `search`。`delete_project` 只是移进回收站：`list_trash` 看到，`restore_project` 恢复，`purge_project` 才是彻底删除，30 天后也会自动清掉。

项目成员的角色（manager / editor / viewer）只决定该成员在这个项目里能做什么；团队所有者和管理员始终可以管理项目，项目创建者始终是 manager。项目成员管理走与页面相同的服务：查看成员需要读权限，增删改成员需要 `manage` scope，自己退出项目需要 `write` 或 `manage` scope。

账号级 Token：不绑定某个项目、代表一个账号的 Token。OAuth 授权生成的就是；也可以在头像菜单 →「账号 Token」里创建，或用带 manage 权限的账号级 Token 调 `create_account_token`（权限不能超过创建它的 Token）。新建项目、管理团队这类不属于单个项目的操作只能用它；`list_projects` 用它能看到账号能打开的全部项目。

组件库工具要求账号级 Token：读取只需 `read`，改动（反馈、确认、分组、代码映射与导入解析）还需要 `write` scope；`list_component_library` 默认每页 50 条（最多 200），用 `limit`、`offset` 翻页，用 `q` 按名称或 key 过滤，响应里的 `total` 和 `hasMore` 说明还有多少；团队组件库的确认、分组和代码映射仍要求调用者在对应团队是成员及以上，访客可以读取并维护自己的忽略列表，但不能改动共享组件库。`get_component_preview` 返回 PNG 的 base64；Code Connect 导出的 ZIP 在页面或 `GET /api/v1/components/code-maps/export` 下载。

团队管理工具都要求账号级 Token；普通读取（团队列表、详情、成员与用户组）只需 `read`，管理类读取（邀请、加入链接、加入申请、访问矩阵、团队审计）以及任何改动（建团队、改设置、成员与用户组、邀请与加入链接、审批加入申请、移交所有者）还需要 `team` scope。即使 Token 有 `team` scope，实际能做什么仍受 Token 所属账号当前团队角色约束：只有所有者可以移交团队或移除最后一位所有者之外的所有者，管理员只能管理权限比自己低的成员，普通成员和访客只能查看。项目 Token 调用团队接口会返回 403。

评论的流程通常是：`list_comments`（`status: "open"`）找出待处理的评论，处理后 `resolve_comment`；需要验收的用 `assign_reviewer` 指定验收人，再由验收人 `approve_comment`。评论没有删除工具，和页面一致。

工具失败时，结果里的第一段文本是错误消息，第二段文本是包含 `error`、`code`、`status` 的 JSON（例如 `forbidden`、`not_found`、`project_token`、`bad_role`），便于 Agent 判断是权限不足、参数不对还是目标不存在。

### Agent 工作流建议

- 先调用 `get_design_context`（可控 `maxTokens`）获得精简上下文；需要具体细节再调用 `get_design` / `get_delivery`。
- 设计稿更新后用 `get_design_changes` 只读取语义变化（文字、颜色、图层、token），避免整包重读。
- 实现前用 `check_design_qa` 找出对比度、触控尺寸、文字溢出和样式一致性问题；需要看局部时用 `render_region` 按图层或坐标裁剪。
- 实现完成后用 `render_design` 取基线，`compare_screenshot` 上传实现截图做像素对比并保存历史；按 `diffLayers` 的图层名、期望样式、Token 提示和 `crop` 框定位问题，用 `render_region` / `get_verification_image` 裁剪查看后迭代；用 `list_verifications` 回看历史；CI 可直接调用 `POST /api/v1/projects/:id/designs/:designId/verify` 并用 `ci/verify-implementation.yml` 自动评论 PR。
- 设计系统同步用 `list_token_aliases` / `set_token_aliases` 维护项目别名，用 `export_design_tokens` 导出 token（DTCG / CSS / Tailwind v3/v4 / JSON，可加 `prefix`），用 `check_token_drift` 对比仓库里的 token 文件，用 `get_component_usage` 查看（可按项目/设计稿过滤的）组件覆盖率和未映射组件；自动 PR 示例见 `ci/token-drift.yml`，前端接入示例见 `examples/`。

## 安全说明

- MCP 工具只使用 Access Token，不读取蓝湖 Cookie 或 Figma Token；蓝湖与 Figma 的外部导入只在页面里进行（凭证不经过 MCP），导入完成后可用 `import_design` 或其它工具继续管理设计稿。
- 蓝兔服务端不调用模型；但工具返回的设计稿、评论和交付数据会进入用户自己选择的 Agent/模型上下文。
- 公测环境不要上传敏感设计文件；远程 `/mcp` 请使用 HTTPS，并妥善保管 Token。
- 读工具不会修改数据；写工具需要 `write` scope（团队写操作需要 `team` scope），管理类读取也受相应 scope 约束（项目审计需要 `manage`，团队管理类读取需要 `team`），并写入现有审计/事件记录。
- Token 可在对应的项目设置或账号设置中查看和撤销。

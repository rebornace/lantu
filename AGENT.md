简体中文 | [English](AGENT.en.md)

# Agent 工作流

蓝兔本身不调用模型；它把设计稿、评论、交付检查、Token 和验证能力通过 [MCP](MCP.md) 交给用户自己的 Agent（Claude Code、Cursor、Codex、Copilot 等）。这份文档面向实际任务：让 Agent 知道先读什么、调用哪些工具、做到什么程度才算完成。

## 准备

- 按 [MCP.md](MCP.md) 连接本地 stdio 或远程 `/mcp`。
- 只读评审使用 `read`（项目 Token 即可）；写评论、更新评论需要 `write`；管理项目/Token 需要 `manage`；团队管理需要账号级 Token 和 `team`。按最小权限发放。
- 远程 `/mcp` 在公网必须走 HTTPS；Token 放在 Agent 的环境/配置里，不要写进仓库。
- 蓝湖、Figma 的外部导入保留在页面侧，Cookie 和 Figma Token 不经过 MCP。需要 Agent 处理导入结果时，先在页面完成导入，再用 MCP 读取。

## 任务模板（MCP Prompts）

远程 `/mcp` 和 `mcp/server.js` 都实现了 MCP `prompts/list` 与 `prompts/get`，客户端可以把它们显示为可直接运行的任务：

| Prompt | 用途 | 参数 |
| --- | --- | --- |
| `review_design_changes` | 评审语义变更并给出聚焦的评论 | `projectId`、`designId`、`from`、`to`（都可选） |
| `implement_design` | 按设计稿实现代码，先做设计 QA，再用像素对比和图层定位验证 | `designId` 必填；可选 `projectId`、`boardIndex`、`target` |
| `sync_design_tokens` | 导出 Token、检测仓库漂移并更新 | 可选 `projectId`、`format`、`prefix`、`fileContent` |
| `triage_comments` | 按设计稿/画板整理评论并处理 | 可选 `projectId`、`status`、`designId` |

Prompt 只是文字模板，不会调用模型；模型和订阅由用户自己的 Agent 提供。

## 推荐工作流

### 1. 设计变更评审

目标：知道新版本改了什么，并在不重复评论的前提下留下可执行的评审意见。

1. `get_project_overview` 或 `list_projects` / `list_designs` 找到目标。
2. `get_design_changes` 读取语义 diff（画板、图层、文字样式、Token 的增删改）。
3. `get_design_context`（`resources: "boards,text,tokens,comments"`，`maxTokens` 先小后大）只读取受影响画板的上下文。
4. `list_comments`（`status: "open"`）检查已有讨论。
5. 用户明确要求时，用 `create_comment` 写评论；通过后再 `list_comments` 确认。

验收：摘要按画板分组，引用真实文字与 Token；每个新评论带 `designId`、`boardIndex` 和合理的 `x`/`y`；没有重复评论。

对应测试：`test/agent-eval-test.js` 的 `review_and_comment`。

### 2. 实现设计并用像素对比验证

目标：把画板变成代码，并且用真实截图和图层级定位证明匹配，而不是凭肉眼判断。

1. `get_design_context`（`designId` + `boardIndex`）读取精简上下文；细节不足时再用 `get_design` / `get_delivery`。
2. 先跑 `check_design_qa`（可传 `boardIndex`）了解对比度、触控尺寸、文字溢出和样式一致性问题；需要看局部时用 `render_region` 按 `layerIndex` 或 `x,y,w,h` 裁剪。
3. `export_design_tokens` 与仓库现有格式对齐；`get_resources` 查看跨项目真实颜色/字体等。
4. 在仓库里做最小而完整的修改，沿用现有代码风格。
5. `render_design` 取基线；构建/运行实现后截图，用 `compare_screenshot` 上传截图（`commit`、`branch`、`label` 便于追溯）。
6. 根据 `diffRatio`、差异区域、`diffLayers`（图层名、路径/组件、期望样式、Token 提示和 `crop` 裁剪框）和差异高亮图迭代；用 `render_region` 看设计基线局部，用 `get_verification_image` 的 `x,y,w,h` 看截图/差异局部；`list_verifications` 查看历史。
7. 只有 `compare_screenshot.ok === true` 才能说实现匹配；否则明确报告剩余差异区域和对应图层。

验收：至少有一条保存的验证记录，结果与当前提交/分支对应；实现截图长宽比与画板一致；报告剩余差异时引用 `diffLayers` 中的图层与坐标。

对应测试：`test/agent-eval-test.js` 的 `visual_verify`（含 `check_design_qa` 与 `render_region`）。CI 可直接复用 `ci/verify-implementation.yml`。

### 3. 设计 QA 检查与修复

目标：在交付或实现之前，用确定性规则找出可访问性和样式一致性问题，并定位到具体图层。

1. `check_design_qa`（`designId`，可选 `boardIndex`、`category`、`severity`、`minTouchSize`）得到按画板分组的问题列表；每条问题包含 `id`、类别、级别、图层索引/名称/坐标、度量与修复建议。需要报告文件时传 `format: "markdown" | "csv"`。
2. 对比度按 WCAG AA（正文 4.5:1，大字号 3:1）；触控目标低于 24px 为错误、低于 44px 为提醒；文字溢出为基于字号/行高/换行的估算提醒；样式一致性检查近似重复的颜色、字号和圆角，并尽量引用项目 Token 别名给出合并建议。
3. 对疑似问题用 `render_region`（`layerIndex` 或 `x,y,w,h`）查看局部，确认真实影响后再改代码或反馈设计；不要把所有提醒当成必须修改。
4. 修改后重新调用 `check_design_qa`，目标是 `ok === true`（没有 error）；保留下来的 reminder 要说明原因。

验收：报告引用问题 id、画板、图层和坐标；修复后错误数为 0，或明确列出无法处理的原因。

对应测试：`test/design-qa-test.js`（规则、过滤、导出、CLI 与 MCP）、`test/design-qa-ui-test.js`（项目页 QA 面板）。

### 4. 设计 Token 同步与漂移修复

目标：仓库里的 Token 文件与蓝兔项目里的真实 Token 保持一致。

1. `export_design_tokens`（`format`：`dtcg` / `css` / `tailwind` / `tailwind4` / `json`，可带 `prefix`）拿到当前导出内容，项目别名会自动应用。
2. 把仓库里的 Token 文件内容交给 `check_token_drift`，得到 `drifted`、`added` / `removed` / `changed` 与最新内容。
3. 得到用户确认后更新仓库文件，再跑一次 `check_token_drift` 确认没有漂移。
4. 需要修改别名时：先 `list_token_aliases` 查看规范 key，再用 `set_token_aliases`（需要 `write`）。

验收：更新后 `drifted === false`；报告改名的 Token（可能是破坏性变更）；文件路径与格式明确。

对应测试：`test/agent-eval-test.js` 的 `token_sync`；自动 PR 示例见 `ci/token-drift.yml`。

### 5. 评论整理与验收

1. `list_comments`（`status: "open"`，可按设计稿/状态过滤）读取待处理评论。
2. `get_design_context` 为相关画板补充上下文（评论是定位坐标，不包含视觉）。
3. 汇报阻塞项、重复项和需要用户决策的问题；未经确认不改变状态。
4. 用户确认后：`update_comment` 只能改自己写的评论；`resolve_comment` / `reopen_comment` 需要 `write`；`approve_comment` 只能由指定验收人或项目管理员在开启验收的项目里执行。
5. 修改后用 `list_comments` 验证状态。

验收：每条变更带评论 id 与新状态；没有绕过验收人权限。

对应测试：`test/agent-eval-test.js` 的 `review_and_comment`。

### 6. 团队与权限巡检（账号级 Token）

- `list_teams`、`list_team_members`、`list_team_groups`、`get_team_access`、`get_team_audit` 读取团队状态；需要账号级 Token，管理类读取和改动还需要 `team` scope，并受调用者的团队角色约束。
- 修改成员角色、邀请、加入链接、加入审批前先确认不会移除最后一位所有者或越权管理同级/更高级成员。
- 项目审计用 `get_project_audit`（`manage` scope 且调用者是项目管理员）。

## 操作原则

- **先读后写**：先 `get_design_context` / `get_design_changes` / `list_*`，再写评论、改 Token 或执行管理操作。
- **预算优先**：`get_design_context` 的 `maxTokens` 先用 4000；需要更多细节再按画板读取，不要把整份设计稿塞进上下文。
- **可验证**：设计规则用 `check_design_qa`；像素匹配用 `compare_screenshot` 并结合 `diffLayers` / `render_region` 定位；Token 用 `check_token_drift`；评论变更后重新列表确认。
- **不越权**：Token 权限不够时返回 `forbidden` / `project_token` / 需要 scope 的错误；不要尝试用其他 Token 绕过。
- **破坏性操作先确认**：删除设计稿、彻底删除项目、清空 Webhook 投递、改团队权限、发送 Webhook 测试等，先向用户说明影响并得到明确确认。
- **凭证不外流**：不把 Token 写进仓库或日志；不通过 MCP 传递蓝湖 Cookie / Figma Token。
- **不伪造结果**：工具失败或验证未通过时如实报告错误码和失败项；不要声称已验证没有运行的工具。

## Agent 评测

仓库带一个确定性的任务评测脚本，通过真实远程 `/mcp` 走完四条工作流，并检查工具调用预算、服务端落库结果：

```bash
npm run test:agent-eval
```

`test/agent-eval-test.js` 会在临时数据库里创建项目、设计稿版本和 Token，执行 `prompt_workflows`、`review_and_comment`、`token_sync`、`visual_verify` 四个任务（后者也覆盖 `check_design_qa` 与 `render_region`），输出每个任务的检查项、工具调用次数、MCP 请求数和耗时。它不调用模型，因此可以在 CI 中稳定运行；改动 MCP 工具或 v1 API 后跑一遍可以防止工作流退化。接入真实模型做端到端评测时，可以把这些任务文本作为 Prompt，沿用同样的预算与验收项。

## 边界与已知限制

- 蓝兔服务端不调用模型、不管理模型 Key、不承担模型费用。
- 蓝湖/Figma 外部导入凭证只留在页面；MCP 只能读取导入后的设计稿。
- 设计稿在线编辑、CRDT 实时协同和多租户计费不在当前范围；Agent 写入设计稿通过 `import_design` 覆盖保存，旧版会进入版本历史。
- Webhook 测试和出站 URL 仍受 `WEBHOOK_ALLOW_PRIVATE` 与 SSRF 防护约束。

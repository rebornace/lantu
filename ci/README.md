简体中文 | [English](README.en.md)

# CI 集成示例

目标：设计稿更新 → Lantu Webhook → CI → `lantu pull` → 构建 / 产物。

```text
Lantu Webhook
   │  POST + HMAC
   ▼
ci/relay-github.js ──► GitHub repository_dispatch ──► GitHub Actions
   │
   └──────────────► Jenkins Generic Webhook Trigger ──► Jenkins Pipeline
```

## 1. 准备 Token

项目设置 → 开发者，创建一个 **只读 + 下载** 的 Token（`lantu pull --files` 才需要下载；只用标注 JSON 时只读即可）。

CI 只需要：

```bash
LANTU_BASE=https://design.example.com
LANTU_TOKEN=ytk_xxx
LANTU_PROJECT=<项目 id>
```

不要把 Token 写进仓库；用 CI 的 Secret / Credentials。

## 2. GitHub Actions

### 2.1 复制 CLI

`cli/lantu.js` 只依赖 Node 内置模块，直接复制到前端仓库：

```bash
cp /path/to/lantu/cli/lantu.js scripts/lantu.js
```

### 2.2 工作流

把 `ci/github-actions.yml` 复制到 `.github/workflows/lantu.yml`。

仓库 Secrets：

| Secret | 值 |
|---|---|
| `LANTU_BASE` | `https://design.example.com` |
| `LANTU_TOKEN` | `ytk_...` |
| `LANTU_PROJECT` | 项目 id |

### 2.3 部署 relay

GitHub 的 `repository_dispatch` 需要 `Authorization` 头，而 Lantu Webhook 只会带 `X-Lantu-Signature`。所以用一个很小的 relay：

```bash
LANTU_WEBHOOK_SECRET=<和 Lantu 里一致>
GITHUB_TOKEN=<有 repo dispatch 权限的 Token>
GITHUB_REPO=your-org/your-frontend
GITHUB_EVENT_TYPE=lantu-design
ALLOW_EVENTS=design.saved,design.restored
LANTU_PROJECT=<项目 id，可选>
PORT=8799
node ci/relay-github.js
```

- `GITHUB_TOKEN` 用 fine-grained PAT，至少给目标仓库 **Contents: Read and write**（`repository_dispatch` 需要写权限）；或者用 GitHub App。
- relay 必须放在 HTTPS 后面（Caddy / nginx）。
- 健康检查：`GET /health`。

### 2.4 配置 Lantu Webhook

项目设置 → 集成：

- URL：`https://ci.example.com/lantu`
- 格式：通用 JSON
- 密钥：和 `LANTU_WEBHOOK_SECRET` 一致
- 事件：设计稿更新、版本恢复

点「发送测试」会被 relay 按事件白名单忽略（返回 202），不会触发 GitHub；要验证整条链路，保存一次设计稿或恢复一次版本。

### 2.5 验证

GitHub Actions 收到 `repository_dispatch` 后：

```bash
node scripts/lantu.js pull --project "$LANTU_PROJECT" --out design-export --delivery
```

产物：

```text
design-export/
  manifest.json
  designs/<designId>.json
  delivery/<designId>-delivery.json
```

工作流会检查 `manifest.json` 至少有一个设计稿，并上传 `design-export` artifact。

## 3. Jenkins

### 3.1 插件

安装 **Generic Webhook Trigger**。

### 3.2 Job

Build Triggers → Generic Webhook Trigger：

- **Token**：随机字符串，例如 `lantu-8f3...`；
- **Post content parameters**：
  - `event` ← JSONPath `$.event`
  - `projectId` ← JSONPath `$.project.id`
- **Optional filter**：
  - Expression `^design\.(saved|restored)$`，Text `$event`
  - Expression `^<项目 id>$`，Text `$projectId`（可选）
- Webhook URL：

```text
https://jenkins.example.com/generic-webhook-trigger/invoke?token=<token>
```

把上面的 URL 填到 Lantu 的 Webhook URL；Lantu 的签名密钥可以留空，Jenkins 侧用 URL 里的 token 作为触发器密钥。建议只在内网/HTTPS 暴露 Jenkins。

### 3.3 Pipeline

把 `ci/Jenkinsfile` 复制到仓库，配置：

- Credentials `lantu-token`（Secret text）；
- 全局环境变量 `LANTU_BASE`、`LANTU_PROJECT`；
- `scripts/lantu.js` 是复制进来的 CLI。

Pipeline 会执行 `lantu pull`，检查 manifest，并归档 `design-export/**`。

## 4. 实现验证与 PR 评论（GitHub Action）

`ci/verify-implementation.yml` 演示了「构建/预览 → 截图 → 蓝兔对比设计稿并保存记录 → PR 评论 → 失败则阻断」的闭环。复制到前端仓库的 `.github/workflows/lantu-verify.yml`，准备：

| Secret / 变量 | 值 |
|---|---|
| `LANTU_BASE` | `https://design.example.com` |
| `LANTU_TOKEN` | 只读项目 Token（`ytk_...`） |
| `LANTU_PROJECT` | 项目 id（Secret 或变量） |
| `LANTU_DESIGN` | 设计稿 id（Secret 或变量） |
| `PREVIEW_URL` | 要实现验证的预览页地址（Secret/变量，或 `workflow_dispatch` 输入） |
| `VIEWPORT` | 可选，默认 `390,844` |

工作流在 `pull_request`（opened / synchronize / reopened）或手动触发时运行：安装 Playwright Chromium，对预览页截图，然后调用 `POST /api/v1/projects/:id/designs/:designId/verify` 上传截图，并带上提交、分支和 PR 标签。蓝兔会保存基线、截图和差异高亮图（每个设计稿保留最近 50 条），工作流下载 `lantu-diff.png` 并上传 artifact；同一 PR 下会用同一条评论更新结果（差异比例、尺寸、宽高比、差异范围、设计稿链接）。`check.ok` 为假时任务失败。差异高亮图在本次运行的 `lantu-diff.png` artifact 中，也可以在蓝兔项目页的「实现验证」里查看历史与图片。

手动触发可填写 `design`、`preview_url`、`board` 和 `pr`；`board` 默认 `0`。PR 来自 fork 时拿不到仓库 Secret，需要改为同仓库分支或自行提供只读 Token。

## 5. Token 漂移检测与自动 PR（GitHub Action）

`ci/token-drift.yml` 演示「拉取当前设计 token → 对比仓库文件 → 自动生成更新 PR」。复制到前端仓库的 `.github/workflows/lantu-token-drift.yml`，准备同一组 Secret（`LANTU_BASE`、`LANTU_TOKEN`、`LANTU_PROJECT`），可选仓库变量：

| 变量 / 输入 | 默认 | 说明 |
|---|---|---|
| `format` | `css` | `dtcg`、`css`、`tailwind`、`tailwind4` 或 `json` |
| `token_path` | `lantu-tokens.css` | 仓库里的 token 文件路径 |
| `prefix` | 空 | 可选统一前缀（如 `ds`），导出与漂移检测会同时使用 |
| `branch` | `lantu/design-tokens` | 自动创建的 PR 分支 |

工作流调用 `GET /api/v1/projects/:id/design-tokens/export`（项目 Token 即可，自动应用项目别名）获取当前 token，再用 `POST /api/v1/projects/:id/design-tokens/drift` 对比仓库旧文件，输出新增 / 删除 / 改值报告；如果文件有变化，会强制更新 `lantu/design-tokens` 分支并创建或更新 PR。没有变化时不创建 PR，仍上传 `lantu-token-drift.json` / `.md` artifact。需要给 `GITHUB_TOKEN` 写 Contents 和 Pull requests 的权限（工作流已声明）。可以在工作流里取消注释 `schedule` 定时检查。

也可以手动导出某个项目的 token（可用项目 Token，`format` 支持 `dtcg`、`css`、`tailwind`、`tailwind4`、`json`）：

```bash
curl -fsSL -H "Authorization: Bearer $LANTU_TOKEN" \
  "$LANTU_BASE/api/v1/projects/$LANTU_PROJECT/design-tokens/export?format=css&download=1" -o lantu-tokens.css
```

账号级 Token 调 `/api/v1/resources/export?format=...&download=1` 可导出全部可访问项目。

## 6. 安全建议

- CI Token 用只读/下载权限，不要给 `write`；
- `GITHUB_TOKEN` 只放在 relay，不要放进 Lantu；
- relay 必须校验 `X-Lantu-Signature`（已实现），并用 `ALLOW_EVENTS`/`LANTU_PROJECT` 限制来源；
- Jenkins 的 token 在 URL 里，使用 HTTPS，并限制 Job 权限；
- 定期轮换 Token / relay secret；
- 不要把 `design-export` 里的评论/标注内容提交到公开仓库。

## 7. 本地测试

```bash
node test/ci-relay-test.js
```

测试会启动一个 mock GitHub API：

- 正确签名 → 202，mock 收到 `POST /repos/org/repo/dispatches`；
- 错误签名 → 401，不触发；
- 不在白名单的事件 → 202 ignored；
- 项目不匹配 → 202 ignored；
- GitHub 返回 500 → relay 返回 502（Lantu 会重试）。

`lantu pull` 本身由 `test/slice-test.js` 覆盖（含 `--delivery`）。

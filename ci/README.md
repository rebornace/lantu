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

## 4. 实现验证（GitHub Action）

`ci/verify-implementation.yml` 演示了「构建/预览 → 截图 → 蓝兔对比设计稿 → 失败则阻断」的闭环。复制到前端仓库的 `.github/workflows/lantu-verify.yml`，准备：

| Secret | 值 |
|---|---|
| `LANTU_BASE` | `https://design.example.com` |
| `LANTU_TOKEN` | 只读项目 Token（`ytk_...`） |
| `LANTU_PROJECT` | 项目 id |
| `LANTU_DESIGN` | 设计稿 id |

工作流会安装 Playwright Chromium，对 `preview_url`（`workflow_dispatch` 输入）截图，然后调用 `POST /api/v1/projects/:id/designs/:designId/verify` 上传截图；阈值默认 `0.02`，并检查宽高比。`check.ok` 为假时任务失败；无论成功失败都会上传 `implementation.png` 与 `lantu-verify.json` 作为 artifact。也可以通过 `board` 输入指定画板，用仓库变量 `VIEWPORT` 调整视口（默认 `390,844`）。

需要同步设计 token 时，用账号级 Token 在 CI 中导出：

```bash
curl -fsSL -H "Authorization: Bearer $LANTU_TOKEN" \
  "$LANTU_BASE/api/v1/resources/export?format=css&download=1" -o lantu-tokens.css
```

`format` 可选 `dtcg`、`css`、`tailwind` 或 `json`；不加 `download=1` 时返回包含 `content`、`fileName`、`totals` 等字段的 JSON。

## 5. 安全建议

- CI Token 用只读/下载权限，不要给 `write`；
- `GITHUB_TOKEN` 只放在 relay，不要放进 Lantu；
- relay 必须校验 `X-Lantu-Signature`（已实现），并用 `ALLOW_EVENTS`/`LANTU_PROJECT` 限制来源；
- Jenkins 的 token 在 URL 里，使用 HTTPS，并限制 Job 权限；
- 定期轮换 Token / relay secret；
- 不要把 `design-export` 里的评论/标注内容提交到公开仓库。

## 6. 本地测试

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

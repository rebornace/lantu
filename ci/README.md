# CI 集成示例

目标：设计稿更新 → Yuntu Webhook → CI → `yuntu pull` → 构建 / 产物。

```text
Yuntu Webhook
   │  POST + HMAC
   ▼
ci/relay-github.js ──► GitHub repository_dispatch ──► GitHub Actions
   │
   └──────────────► Jenkins Generic Webhook Trigger ──► Jenkins Pipeline
```

## 1. 准备 Token

项目设置 → 开发者，创建一个 **只读 + 下载** 的 Token（`yuntu pull --files` 才需要下载；只用标注 JSON 时只读即可）。

CI 只需要：

```bash
YUNTU_BASE=https://design.example.com
YUNTU_TOKEN=ytk_xxx
YUNTU_PROJECT=<项目 id>
```

不要把 Token 写进仓库；用 CI 的 Secret / Credentials。

## 2. GitHub Actions

### 2.1 复制 CLI

`cli/yuntu.js` 只依赖 Node 内置模块，直接复制到前端仓库：

```bash
cp /path/to/LanhuCraft/app/cli/yuntu.js scripts/yuntu.js
```

### 2.2 工作流

把 `ci/github-actions.yml` 复制到 `.github/workflows/yuntu.yml`。

仓库 Secrets：

| Secret | 值 |
|---|---|
| `YUNTU_BASE` | `https://design.example.com` |
| `YUNTU_TOKEN` | `ytk_...` |
| `YUNTU_PROJECT` | 项目 id |

### 2.3 部署 relay

GitHub 的 `repository_dispatch` 需要 `Authorization` 头，而 Yuntu Webhook 只会带 `X-Yuntu-Signature`。所以用一个很小的 relay：

```bash
YUNTU_WEBHOOK_SECRET=<和 Yuntu 里一致>
GITHUB_TOKEN=<有 repo dispatch 权限的 Token>
GITHUB_REPO=your-org/your-frontend
GITHUB_EVENT_TYPE=yuntu-design
ALLOW_EVENTS=design.saved,design.restored
YUNTU_PROJECT=<项目 id，可选>
PORT=8799
node ci/relay-github.js
```

- `GITHUB_TOKEN` 用 fine-grained PAT，至少给目标仓库 **Contents: Read and write**（`repository_dispatch` 需要写权限）；或者用 GitHub App。
- relay 必须放在 HTTPS 后面（Caddy / nginx）。
- 健康检查：`GET /health`。

### 2.4 配置 Yuntu Webhook

项目设置 → 集成：

- URL：`https://ci.example.com/yuntu`
- 格式：通用 JSON
- 密钥：和 `YUNTU_WEBHOOK_SECRET` 一致
- 事件：设计稿更新、版本恢复

点「发送测试」会被 relay 按事件白名单忽略（返回 202），不会触发 GitHub；要验证整条链路，保存一次设计稿或恢复一次版本。

### 2.5 验证

GitHub Actions 收到 `repository_dispatch` 后：

```bash
node scripts/yuntu.js pull --project "$YUNTU_PROJECT" --out design-export --delivery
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

- **Token**：随机字符串，例如 `yuntu-8f3...`；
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

把上面的 URL 填到 Yuntu 的 Webhook URL；Yuntu 的签名密钥可以留空，Jenkins 侧用 URL 里的 token 作为触发器密钥。建议只在内网/HTTPS 暴露 Jenkins。

### 3.3 Pipeline

把 `ci/Jenkinsfile` 复制到仓库，配置：

- Credentials `yuntu-token`（Secret text）；
- 全局环境变量 `YUNTU_BASE`、`YUNTU_PROJECT`；
- `scripts/yuntu.js` 是复制进来的 CLI。

Pipeline 会执行 `yuntu pull`，检查 manifest，并归档 `design-export/**`。

## 4. 安全建议

- CI Token 用只读/下载权限，不要给 `write`；
- `GITHUB_TOKEN` 只放在 relay，不要放进 Yuntu；
- relay 必须校验 `X-Yuntu-Signature`（已实现），并用 `ALLOW_EVENTS`/`YUNTU_PROJECT` 限制来源；
- Jenkins 的 token 在 URL 里，使用 HTTPS，并限制 Job 权限；
- 定期轮换 Token / relay secret；
- 不要把 `design-export` 里的评论/标注内容提交到公开仓库。

## 5. 本地测试

```bash
node test/ci-relay-test.js
```

测试会启动一个 mock GitHub API：

- 正确签名 → 202，mock 收到 `POST /repos/org/repo/dispatches`；
- 错误签名 → 401，不触发；
- 不在白名单的事件 → 202 ignored；
- 项目不匹配 → 202 ignored；
- GitHub 返回 500 → relay 返回 502（Yuntu 会重试）。

`yuntu pull` 本身由 `test/slice-test.js` 覆盖（含 `--delivery`）。

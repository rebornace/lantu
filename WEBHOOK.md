简体中文 | [English](WEBHOOK.en.md)

# Webhook

项目设置 → **集成** 里配置一个 Webhook。评论、设计稿更新、版本恢复或文件上传时，服务端会向这个地址 POST 一条消息。

## 1. 配置

- **URL**：`https://...`；默认只允许公网地址，内网/本机需要 `WEBHOOK_ALLOW_PRIVATE=1`；
- **格式**：
  - 通用 JSON（默认）；
  - 飞书机器人；
  - 企业微信机器人；
  - 钉钉机器人；
- **签名密钥**：通用 JSON 会带 HMAC-SHA256 签名；留空则不签名；
- **事件**：新评论 / 评论通过 / 评论解决 / 评论重新打开 / 设计稿更新 / 版本恢复 / 文件上传；
- **启用**：关闭后不再投递，但配置保留；
- **发送测试**：立即向当前 URL 发一条 `webhook.test`。

## 2. 通用 JSON

请求头：

```http
Content-Type: application/json
User-Agent: Lantu-Webhook/1.0
X-Lantu-Event: design.saved
X-Lantu-Delivery: wh_xxx
X-Lantu-Signature: sha256=...
```

请求体：

```json
{
  "id": "wh_xxx",
  "event": "design.saved",
  "project": { "id": "created-1795...", "name": "App 改版" },
  "data": {
    "designId": "design-...",
    "name": "首页",
    "layers": 120,
    "by": "张三",
    "source": "web"
  },
  "at": "2026-11-23T04:00:00.000Z"
}
```

事件与字段：

| 事件 | data |
|---|---|
| `comment.created` | `designId`、`commentId`、`excerpt`、`boardIndex`、`by` |
| `comment.approved` | `designId`、`commentId`、`excerpt`、`status`、`by` |
| `comment.resolved` | `designId`、`commentId`、`excerpt`、`status`、`by` |
| `comment.reopened` | `designId`、`commentId`、`excerpt`、`status`、`by` |
| `design.saved` | `designId`、`name`、`layers`、`by`、`source`（`web` / `api`） |
| `design.restored` | `designId`、`version`、`name`、`by` |
| `file.uploaded` | `fileId`、`name`、`fileName`、`size`、`by` |
| `webhook.test` | `message` |

## 3. 投递记录与重发

项目设置「集成」页保留最近 100 条投递记录：

- 事件、时间、HTTP 状态、总耗时、尝试次数、失败原因；
- 失败记录会显示响应内容摘要；
- 每条记录都可以「重发」，重发使用当前 Webhook 地址和签名密钥，但发送原始事件内容；
- 重发会生成新的 delivery id，并写一条新的记录；
- 自动投递关闭时，手动重发仍然可用，方便恢复聊天群通知；
- 重发操作写入访问审计 `webhook.resent`；
- 自动投递连续失败（3 次尝试都失败）后，会给项目创建者、项目管理员、团队 owner/admin 发站内通知，同一项目 10 分钟内最多一条；
- 「连续失败时通知项目管理员」可以在集成页关闭，关闭后仍保留投递记录；
- 通知中心里这条消息可以直接「重发」，点消息本体则进入项目设置「集成」页查看完整投递记录；
- 投递记录可以按事件和成功/失败筛选，也可以一键清空当前项目的历史（不影响 Webhook 配置）。

相关接口（项目管理员）：

```http
GET /api/projects/:id/webhook/deliveries?limit=20&event=design.saved&ok=0
POST /api/projects/:id/webhook/deliveries/:deliveryId/resend
DELETE /api/projects/:id/webhook/deliveries
```

## 4. 验证签名

签名是对**原始请求体字节**做的 HMAC-SHA256，密钥就是配置里的「签名密钥」。

Node：

```js
const crypto = require("crypto");

const expected = "sha256=" + crypto
  .createHmac("sha256", process.env.LANTU_WEBHOOK_SECRET)
  .update(rawBody)
  .digest("hex");

if (req.headers["x-lantu-signature"] !== expected) {
  res.writeHead(401).end();
  return;
}
```

Python：

```python
import hmac, hashlib

expected = "sha256=" + hmac.new(
    secret.encode("utf-8"), raw_body, hashlib.sha256
).hexdigest()

if request.headers.get("X-Lantu-Signature") != expected:
    abort(401)
```

注意：要用原始 body，不要用重新 `JSON.stringify` 后的对象。

## 5. 飞书 / 企微 / 钉钉

选择对应格式后，服务端会发送纯文本消息：

飞书：

```json
{
  "msg_type": "text",
  "content": { "text": "【蓝兔】App 改版\n设计稿更新\n设计稿：首页\n操作人：张三\nhttps://design.example.com/#/item/project/stage?pid=..." }
}
```

企业微信 / 钉钉：

```json
{
  "msgtype": "text",
  "text": { "content": "【蓝兔】App 改版\n设计稿更新..." }
}
```

飞书/企微/钉钉的机器人 URL 本身带 token，服务端审计只记录 host，不记录完整 URL。

## 6. 重试与超时

- 超时：默认 5 秒（`WEBHOOK_TIMEOUT_MS`）；
- 重试：最多 3 次，退避 `2s → 4s`（`WEBHOOK_RETRY_MS` 是基数）；
- 只接受 2xx；3xx 不跟随，按失败处理；
- 最近一次结果会显示在「集成」页，并写入 `webhook.tested` / `webhook.updated` 审计。

## 7. SSRF 与网络

- 只允许 `http` / `https`；
- 拒绝 URL 里的账号密码；
- 默认拒绝回环、内网、链路本地和云元数据地址；
- 内网 CI 接收器需要：

```bash
WEBHOOK_ALLOW_PRIVATE=1
```

- 即使允许内网，`169.254.169.254`、`metadata.google.internal` 等元数据地址仍然拒绝；
- 保存和每次投递都会重新解析域名，降低 DNS rebinding 风险；
- 不跟随重定向。

## 8. CI 示例

```js
// 一个最小的接收器
const http = require("http");
const crypto = require("crypto");

http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    const expected = "sha256=" + crypto
      .createHmac("sha256", process.env.LANTU_WEBHOOK_SECRET)
      .update(raw)
      .digest("hex");
    if (req.headers["x-lantu-signature"] !== expected) {
      res.writeHead(401).end();
      return;
    }
    const event = JSON.parse(raw.toString("utf8"));
    if (event.event === "design.saved") {
      // 触发构建：lantu pull --project <pid> --out design-export
    }
    res.writeHead(200).end("ok");
  });
}).listen(9000);
```

## 9. 测试

```bash
node test/webhook-test.js
# 或
npm run test:webhook
```

覆盖：保存配置、测试消息、HMAC 签名、设计稿事件、评论事件、评论解决/重新打开事件、投递记录筛选/清空、手动重发、连续失败通知及静默开关、500 重试、关闭后不投递、飞书格式、非法协议、内网 SSRF 拦截。

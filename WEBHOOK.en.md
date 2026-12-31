[简体中文](WEBHOOK.md) | English

# Webhook

Configure a webhook under project settings → **Integrations**. When comments are created, a design is updated, a version is restored, or a file is uploaded, the server POSTs a message to the configured URL.

## 1. Configuration

- **URL**: `https://...`; only public addresses are allowed by default; private/loopback addresses require `WEBHOOK_ALLOW_PRIVATE=1`;
- **Format**:
  - Generic JSON (default);
  - Feishu bot;
  - WeCom (Enterprise WeChat) bot;
  - DingTalk bot;
- **Signing secret**: generic JSON includes an HMAC-SHA256 signature; leave empty for unsigned requests;
- **Events**: new comment / comment approved / comment resolved / comment reopened / design updated / version restored / file uploaded;
- **Enabled**: when disabled, no deliveries are made but configuration is kept;
- **Send test**: immediately sends a `webhook.test` event to the current URL.

## 2. Generic JSON

Headers:

```http
Content-Type: application/json
User-Agent: Lantu-Webhook/1.0
X-Lantu-Event: design.saved
X-Lantu-Delivery: wh_xxx
X-Lantu-Signature: sha256=...
```

Body:

```json
{
  "id": "wh_xxx",
  "event": "design.saved",
  "project": { "id": "created-1795...", "name": "App redesign" },
  "data": {
    "designId": "design-...",
    "name": "Home",
    "layers": 120,
    "by": "Zhang San",
    "source": "web"
  },
  "at": "2026-11-23T04:00:00.000Z"
}
```

Events and fields:

| Event | data |
|---|---|
| `comment.created` | `designId`, `commentId`, `excerpt`, `boardIndex`, `by` |
| `comment.approved` | `designId`, `commentId`, `excerpt`, `status`, `by` |
| `comment.resolved` | `designId`, `commentId`, `excerpt`, `status`, `by` |
| `comment.reopened` | `designId`, `commentId`, `excerpt`, `status`, `by` |
| `design.saved` | `designId`, `name`, `layers`, `by`, `source` (`web` / `api`) |
| `design.restored` | `designId`, `version`, `name`, `by` |
| `file.uploaded` | `fileId`, `name`, `fileName`, `size`, `by` |
| `webhook.test` | `message` |

## 3. Delivery records and resend

The project settings “Integrations” page keeps the latest 100 delivery records:

- Event, time, HTTP status, total duration, attempt count, failure reason;
- Failed records show a summary of the response body;
- Every record can be resent; resend uses the current webhook URL and signing secret but sends the original event content;
- Resending creates a new delivery id and a new record;
- Manual resend still works when automatic delivery is disabled, useful for recovering chat group notifications;
- Resend operations are written to the access audit as `webhook.resent`;
- After automatic delivery fails repeatedly (3 attempts all fail), in-app notifications are sent to the project creator, project admins, and team owner/admin, at most once per project every 10 minutes;
- “Notify project admins on repeated failures” can be disabled on the integrations page; delivery records are still kept;
- The notification can be resent directly from the notification center, and clicking the message itself opens project settings → Integrations for the full delivery records;
- Delivery records can be filtered by event and success/failure, and the current project's history can be cleared with one click (without affecting webhook configuration).

Related endpoints (project admin):

```http
GET /api/projects/:id/webhook/deliveries?limit=20&event=design.saved&ok=0
POST /api/projects/:id/webhook/deliveries/:deliveryId/resend
DELETE /api/projects/:id/webhook/deliveries
```

## 4. Verifying signatures

The signature is an HMAC-SHA256 over the **raw request body bytes**, using the configured “signing secret”.

Node:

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

Python:

```python
import hmac, hashlib

expected = "sha256=" + hmac.new(
    secret.encode("utf-8"), raw_body, hashlib.sha256
).hexdigest()

if request.headers.get("X-Lantu-Signature") != expected:
    abort(401)
```

Note: use the raw body, not an object re-serialized with `JSON.stringify`.

## 5. Feishu / WeCom / DingTalk

With the corresponding format selected, the server sends a plain-text message:

Feishu:

```json
{
  "msg_type": "text",
  "content": { "text": "【Lantu】App redesign\nDesign updated\nDesign: Home\nUpdated by: Zhang San\nhttps://design.example.com/#/item/project/stage?pid=..." }
}
```

WeCom / DingTalk:

```json
{
  "msgtype": "text",
  "text": { "content": "【Lantu】App redesign\nDesign updated..." }
}
```

Feishu/WeCom/DingTalk bot URLs contain a token; server audit records only the host, not the full URL.

## 6. Retries and timeouts

- Timeout: 5 seconds by default (`WEBHOOK_TIMEOUT_MS`);
- Retries: up to 3 attempts, backoff `2s → 4s` (`WEBHOOK_RETRY_MS` is the base);
- Only 2xx counts as success; 3xx redirects are not followed and count as failures;
- The latest result is shown on the integrations page and written to the `webhook.tested` / `webhook.updated` audit.

## 7. SSRF and networking

- Only `http` / `https` allowed;
- Credentials in URLs are rejected;
- Loopback, private, link-local, and cloud metadata addresses are rejected by default;
- Internal network CI receivers need:

```bash
WEBHOOK_ALLOW_PRIVATE=1
```

- Even when private addresses are allowed, metadata addresses such as `169.254.169.254` and `metadata.google.internal` remain blocked;
- Domains are re-resolved on save and on every delivery to reduce DNS rebinding risk;
- Redirects are not followed.

## 8. CI example

```js
// A minimal receiver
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
      // trigger a build: lantu pull --project <pid> --out design-export
    }
    res.writeHead(200).end("ok");
  });
}).listen(9000);
```

## 9. Testing

```bash
node test/webhook-test.js
# or
npm run test:webhook
```

Coverage: saving configuration, test messages, HMAC signatures, design events, comment events, comment resolve/reopen events, delivery record filtering/clearing, manual resend, repeated-failure notifications and silence toggle, 500 retries, no delivery when disabled, Feishu format, invalid protocols, and private-network SSRF blocking.

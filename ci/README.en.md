[简体中文](README.md) | English

# CI integration examples

Goal: design updated → Lantu webhook → CI → `lantu pull` → build/artifacts.

```text
Lantu Webhook
   │  POST + HMAC
   ▼
ci/relay-github.js ──► GitHub repository_dispatch ──► GitHub Actions
   │
   └──────────────► Jenkins Generic Webhook Trigger ──► Jenkins Pipeline
```

## 1. Prepare a token

Project settings → Developer: create a **read-only + download** token (`lantu pull --files` needs download; annotation JSON only needs read-only).

CI only needs:

```bash
LANTU_BASE=https://design.example.com
LANTU_TOKEN=ytk_xxx
LANTU_PROJECT=<project id>
```

Do not commit tokens to repositories; use CI secrets/credentials.

## 2. GitHub Actions

### 2.1 Copy the CLI

`cli/lantu.js` depends only on Node built-in modules; copy it directly into the frontend repository:

```bash
cp /path/to/lantu/cli/lantu.js scripts/lantu.js
```

### 2.2 Workflow

Copy `ci/github-actions.yml` to `.github/workflows/lantu.yml`.

Repository secrets:

| Secret | Value |
|---|---|
| `LANTU_BASE` | `https://design.example.com` |
| `LANTU_TOKEN` | `ytk_...` |
| `LANTU_PROJECT` | project id |

### 2.3 Deploy the relay

GitHub's `repository_dispatch` requires an `Authorization` header, while a Lantu webhook only sends `X-Lantu-Signature`. Use a tiny relay:

```bash
LANTU_WEBHOOK_SECRET=<same as in Lantu>
GITHUB_TOKEN=<token with repo dispatch permission>
GITHUB_REPO=your-org/your-frontend
GITHUB_EVENT_TYPE=lantu-design
ALLOW_EVENTS=design.saved,design.restored
LANTU_PROJECT=<project id, optional>
PORT=8799
node ci/relay-github.js
```

- Use a fine-grained PAT for `GITHUB_TOKEN` with at least **Contents: Read and write** on the target repository (`repository_dispatch` needs write permission), or use a GitHub App.
- The relay must be behind HTTPS (Caddy / nginx).
- Health check: `GET /health`.

### 2.4 Configure the Lantu webhook

Project settings → Integrations:

- URL: `https://ci.example.com/lantu`
- Format: Generic JSON
- Secret: same as `LANTU_WEBHOOK_SECRET`
- Events: design updated, version restored

Clicking “Send test” is ignored by the relay according to the event allowlist (returns 202) and does not trigger GitHub; to verify the full chain, save a design or restore a version.

### 2.5 Verify

After GitHub Actions receives `repository_dispatch`:

```bash
node scripts/lantu.js pull --project "$LANTU_PROJECT" --out design-export --delivery
```

Artifacts:

```text
design-export/
  manifest.json
  designs/<designId>.json
  delivery/<designId>-delivery.json
```

The workflow checks that `manifest.json` contains at least one design and uploads the `design-export` artifact.

## 3. Jenkins

### 3.1 Plugin

Install **Generic Webhook Trigger**.

### 3.2 Job

Build Triggers → Generic Webhook Trigger:

- **Token**: a random string, for example `lantu-8f3...`;
- **Post content parameters**:
  - `event` ← JSONPath `$.event`
  - `projectId` ← JSONPath `$.project.id`
- **Optional filter**:
  - Expression `^design\.(saved|restored)$`, Text `$event`
  - Expression `^<project id>$`, Text `$projectId` (optional)
- Webhook URL:

```text
https://jenkins.example.com/generic-webhook-trigger/invoke?token=<token>
```

Put the URL above into Lantu's webhook URL; the Lantu signing secret can be left empty and Jenkins uses the URL token as the trigger secret. Expose Jenkins only on the internal network/HTTPS.

### 3.3 Pipeline

Copy `ci/Jenkinsfile` into the repository and configure:

- Credentials `lantu-token` (Secret text);
- Global environment variables `LANTU_BASE` and `LANTU_PROJECT`;
- `scripts/lantu.js` is the copied CLI.

The pipeline runs `lantu pull`, checks the manifest, and archives `design-export/**`.

## 4. Visual verification (GitHub Action)

`ci/verify-implementation.yml` demonstrates the loop “build/preview → screenshot → compare with the design in Lantu → block on failure”. Copy it to `.github/workflows/lantu-verify.yml` in the frontend repository and prepare:

| Secret | Value |
|---|---|
| `LANTU_BASE` | `https://design.example.com` |
| `LANTU_TOKEN` | read-only project token (`ytk_...`) |
| `LANTU_PROJECT` | project id |
| `LANTU_DESIGN` | design id |

The workflow installs Playwright Chromium, screenshots `preview_url` (a `workflow_dispatch` input), then calls `POST /api/v1/projects/:id/designs/:designId/verify` with the screenshot; the default threshold is `0.02` and the aspect ratio is checked too. The job fails when `check.ok` is false; either way it uploads `implementation.png` and `lantu-verify.json` as artifacts. Use the `board` input to pick a board and the repository variable `VIEWPORT` to change the viewport (default `390,844`).

To sync design tokens in CI, export them with an account-level token:

```bash
curl -fsSL -H "Authorization: Bearer $LANTU_TOKEN" \
  "$LANTU_BASE/api/v1/resources/export?format=css&download=1" -o lantu-tokens.css
```

`format` accepts `dtcg`, `css`, `tailwind` or `json`; without `download=1` the response is JSON with `content`, `fileName`, `totals` and more.

## 5. Security tips

- Use a read-only/download CI token; do not grant `write`;
- Keep `GITHUB_TOKEN` only in the relay, never in Lantu;
- The relay must verify `X-Lantu-Signature` (implemented) and limit sources with `ALLOW_EVENTS`/`LANTU_PROJECT`;
- Jenkins tokens are in URLs: use HTTPS and restrict job permissions;
- Rotate tokens / relay secrets regularly;
- Do not commit comments/annotations from `design-export` to public repositories.

## 6. Local tests

```bash
node test/ci-relay-test.js
```

The test starts a mock GitHub API:

- Valid signature → 202, mock receives `POST /repos/org/repo/dispatches`;
- Invalid signature → 401, no trigger;
- Events outside the allowlist → 202 ignored;
- Project mismatch → 202 ignored;
- GitHub returns 500 → relay returns 502 (Lantu retries).

`lantu pull` itself is covered by `test/slice-test.js` (including `--delivery`).

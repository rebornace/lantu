[简体中文](README.md) | English

# Lantu · Design Collaboration Workbench

[![CI](https://github.com/rebornace/lantu/actions/workflows/ci.yml/badge.svg)](https://github.com/rebornace/lantu/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Lantu (蓝兔) is a self-hostable design handoff platform: import Figma, Sketch, PSD, SVG, images, or existing Lanhu projects into one workbench, then annotate, comment, slice, check delivery readiness, and export code in the browser. Projects, original files, and comments stay in your own SQLite or PostgreSQL database and local disk or object storage.

You can deploy Lantu yourself, or use an instance hosted by someone else. If you use a public demo instance, do not upload sensitive, confidential, or important files; demo data may be cleaned up periodically. For long-term use, deploy Lantu on your own server by following the [deployment guide](deploy/README.en.md).

Lantu is an independent open-source project, not affiliated with or endorsed by Lanhu. “Lanhu”, “Figma”, “Sketch”, “Adobe XD”, and other names and trademarks belong to their respective owners. The built-in **Lanhu project import is a migration tool**: it only reads projects you have permission to access and requires your own Lanhu login cookie. The cookie stays in your current browser and is never written to projects, logs, or the server.

## Features

### Import and viewing

- **Design imports**: Sketch, PSD/PSB, Figma (links, local `.fig` files, and the Figma plugin), SVG, and PNG/JPG/WebP. Import multiple files at once, and re-upload a file with the same name to update the existing design while keeping version history.
- **Lanhu migration**: Paste a Lanhu project link and cookie to migrate projects, folders, and artboards in bulk. Includes diff checks and team-directory batch import.
- **Workbench**: Projects and nested folders, custom groups, favorites, team-wide search, artboard thumbnails and project covers, multi-select, and batch download.
- **Canvas and annotations**: A unified viewer with zoom and pan, layer selection, size/spacing/color/font/stroke/shadow/radius annotations, color picker, slice marks, and interactive prototype editing.
- **Local and cloud modes**: Without a server, data stays in the current browser (localStorage + IndexedDB). Connect to a server to switch to cloud mode and sync across devices.

### Collaboration and review

- **Comments and approval**: Reply, edit your own comments, resolve/reopen, and @mention members. Projects can enable comment approval (pending / resolved / approved).
- **Real-time collaboration**: Notification center, online members, and remote cursors on the same artboard. Comments, versions, and approval status refresh through the server event stream.
- **Versions and trash**: Version history and restore, version comparison (side-by-side / overlay / diff list). Soft-deleted projects go to the trash and are purged after 30 days.
- **Share pages**: External visitors can view read-only canvases and annotations without signing in. Supports passwords, expiration, download toggle, version history, and canvas watermark.
- **Team management**: Team members, user groups, seats, join approval, project members and project-level roles, project access matrix, project access audit, team audit, and CSV export; supports OIDC single sign-on (SSO) and SCIM 2.0 for users and groups.
- **Account security**: “Sign-in devices” in the avatar menu lists active web sessions (browser/OS, time, IP) and can sign out one other device or all other devices; changing the password invalidates other sessions.

### Delivery and development

- After first sign-in, create a sample project with a sample design and comment in one click, or import your own design; the empty project page also offers a sample design.
- **Delivery checks and board**: Check each design for gaps in colors, fonts, slices, and annotations. The delivery board summarizes the status of multiple designs. Includes a previewable cleanup assistant and delivery JSON/ZIP export.
- **Code workbench**: Generate page and layer code for HTML/CSS, Vue 3, React, Tailwind, and mobile targets including Objective-C, Swift, Android XML, Jetpack Compose, and Flutter. Outputs design tokens and supports mapping components to code components (Code Connect).
- **Resources and components**: Project/team resource libraries summarize real colors, fonts, radii, and shadows. The component candidate library mines components from existing designs and supports confirmation, merging, ignoring, and export.
- **Agent context and implementation verification**: Return a compact design context within a token budget and semantic diffs between versions and the current design; render a board to PNG and compare an implementation screenshot with it for mismatch ratio, regions and aspect-ratio checks. The project page includes a visual verification panel for uploading a screenshot or entering its URL, inspecting baseline/screenshot/highlighted-diff images and history; a GitHub Action can comment results on pull requests. Everything runs on deterministic rules with no model call.
- **Design system ↔ code**: Export real design tokens as DTCG, CSS variables, Tailwind v3/v4 themes or JSON, scoped to a team or project, with project token aliases (editable in the resource library) and an optional prefix; the team resource library can export every format directly. Token drift detection compares a repository token file and reports added/removed/changed tokens, with a GitHub Action that opens an update PR; the component library page shows mapping coverage, occurrence-weighted coverage and unmapped counts, while the coverage report summarizes confirmed components, usage sources, groups and code maps and can be scoped to a project or design. See [examples/](examples/README.en.md) for React, Vue and Storybook examples.
- **Automation APIs**: Project-level and account-level API tokens, CLI, v1 OpenAPI, MCP (local stdio and remote `/mcp`, with OAuth 2.1 / Bearer and permission-gated read/write tools), slice API, webhooks (generic JSON + HMAC, Feishu/WeCom/DingTalk), Figma plugin, Adobe XD plugin (still being validated), and GitHub Actions / Jenkins examples.

### Deployment and operations

- Optional server built on Fastify + SQLite or PostgreSQL (Kysely), with optional Redis for shared multi-instance rate limits and live events, and local disk or S3-compatible object storage.
- Docker Compose + Caddy with automatic HTTPS, backup/restore (online SQLite snapshots and PostgreSQL `pg_dump`) and off-site backups, health checks, Prometheus metrics, and JSON request logs; `npm run release:check` / `npm run smoke` cover release checks and smoke tests, and `npm run test:agent-eval` runs the agent task evaluation.

## Quick start

Requires Node.js 20 or newer.

```bash
git clone https://github.com/rebornace/lantu.git
cd lantu
npm install
npm run build       # build pages and browser-side design parsers
npm run serve       # http://127.0.0.1:8787
```

Open <http://127.0.0.1:8787>. The first account on an empty server creates the team and becomes its owner; registration is closed afterwards by default, and new members join by invitation. For local-only browser mode, you can run just `npm run build` and serve `dist/` as a static site without starting the server.

## Docker deployment

Use the included Docker Compose + Caddy setup: Caddy automatically obtains and renews HTTPS certificates, while the app only listens on `8787` inside the container network.

```bash
cp .env.production.example .env.production
# edit .env.production and set at least DOMAIN
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

You need a Linux server with Docker and Compose, a domain pointing to the server's public IP, and ports 80/443 open. The default image does not include Chromium; to render pure-vector artboards on the server, set `WITH_CHROMIUM=1` in `.env.production` and rebuild. See the [deployment guide](deploy/README.en.md) for DNS, first account setup, logs, backup/restore, upgrades, and troubleshooting.

## Configuration

See [`.env.example`](.env.example) and [`.env.production.example`](.env.production.example) for environment variables, and [SERVER.en.md](SERVER.en.md) for server configuration, APIs, and security boundaries. Keep HTTPS enabled in production; backups are unencrypted by default and contain accounts, password hashes, comments, and original design files, so keep them somewhere with controlled access.

## Documentation

Documentation is available in Simplified Chinese and English; each document has a language switch at the top.

| Document | Contents |
| --- | --- |
| [ARCHITECTURE.en.md](ARCHITECTURE.en.md) | Architecture, technology stack, repository layout, data flow, and permission model |
| [deploy/README.en.md](deploy/README.en.md) | Docker + Caddy deployment, HTTPS, backup/restore, monitoring, upgrades, and troubleshooting |
| [deploy/idp/README.en.md](deploy/idp/README.en.md) | Real IdP OIDC/SCIM integration and acceptance checklist |
| [deploy/monitoring/README.en.md](deploy/monitoring/README.en.md) | Prometheus and Alertmanager monitoring stack |
| [SERVER.en.md](SERVER.en.md) | Server configuration, database, storage, APIs, security boundaries, and operations |
| [CLI.en.md](CLI.en.md) | Command-line tool and v1 API guide |
| [MCP.en.md](MCP.en.md) | Local stdio, remote `/mcp`, OAuth, and MCP tools |
| [AGENT.en.md](AGENT.en.md) | Agent workflows, task templates, acceptance checks and evaluation |
| [RELEASE.en.md](RELEASE.en.md) | Pre-release checks, ICP cutover steps and rollback checklist |
| [SSO.en.md](SSO.en.md) | OIDC single sign-on, SCIM 2.0 and environment variables |
| [WEBHOOK.en.md](WEBHOOK.en.md) | Webhook events, signatures, retries, and security |
| [figma-plugin/README.en.md](figma-plugin/README.en.md) | Installing and using the Figma plugin |
| [xd-plugin/README.en.md](xd-plugin/README.en.md) | Installing and using the Adobe XD plugin |
| [ci/README.en.md](ci/README.en.md) | GitHub Actions / Jenkins integration examples |
| [examples/README.en.md](examples/README.en.md) | React, Vue, Storybook and token-file integration examples |
| [CONTRIBUTING.en.md](CONTRIBUTING.en.md) | Contribution guide, development setup, and tests |
| [SECURITY.en.md](SECURITY.en.md) | Reporting vulnerabilities and security scope |
| [CHANGELOG.en.md](CHANGELOG.en.md) | Changelog |

## Known limitations

- PSD is displayed as a composite image; text and smart objects are raster, not reflowable in the browser. SVG artboards keep their original vector appearance, with layers available as measurable overlays.
- Figma `.fig` and link imports expand component instances, masks, and common styles, but auto layout, artboard overflow clipping, some blend modes, and unusual masks are approximated with absolute positioning. Embedded images are scaled to a maximum side of 1280 px, so zoomed-in clarity is limited by the source image. Figma link import requires a read-only access token from the file owner or someone with access; the token stays in the current browser.
- Lanhu project import reads at most 500 designs per run. Figma link import has limits on artboards, layers, and embedded images; if you hit a limit, import individual artboards with a `node-id` link.
- The Adobe XD plugin has not yet been verified in a real Adobe XD + UDT environment.
- No online design editing, CRDT real-time collaboration, multi-tenant SaaS billing, SMS verification codes, or social OAuth logins such as WeChat/DingTalk (OIDC SSO and SCIM are supported; see [SSO.en.md](SSO.en.md)). Cross-member updates rely on server storage, version history, and SSE notifications.
- Browser-local data is scoped to the site origin; if you change domain or port, export and restore a local backup from the panel. Enable the server for cross-device use.
- The container image does not include Chromium by default; `renderMode=full` slicing for pure-vector artboards and bitmap previews in the component library require building an image with Chromium.

## Contributing

See [CONTRIBUTING.en.md](CONTRIBUTING.en.md) to report issues, request features, or contribute code. Do not report security issues publicly; see [SECURITY.en.md](SECURITY.en.md), and note notable changes in the [changelog](CHANGELOG.en.md).

## License

Code is released under the [MIT License](LICENSE). Dependency and bundled third-party licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) (generated by `npm run notices`; rerun it when dependencies change).

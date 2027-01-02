[简体中文](ARCHITECTURE.md) | English

# Architecture

Lantu is a self-hostable design handoff workbench: the same frontend can run standalone in browser-local mode or connect to a Node server for cloud mode.

## Goals and boundaries

- **Data ownership**: Accounts, projects, designs, original files, comments, versions, and audit records live in your own SQLite or PostgreSQL database and storage.
- **Single-team self-hosting first**: One process + SQLite is enough for a team's day-to-day handoff work; storage can switch between local disk and S3-compatible object storage.
- **One rendering path**: Designs from different sources all normalize into an “image plate + selectable layers” structure, and one viewer handles zooming, annotations, and slicing.
- **Credentials stay in the browser**: Lanhu cookies and Figma access tokens are never stored in the database or logs; the server only proxies the data needed for each request.
- **Real-time via SSE**: Comments, versions, notifications, and online members refresh through a server event stream; there is no online design editing or CRDT collaboration.

## Technology stack

| Layer | Technology and notes |
| --- | --- |
| Pages | Native JavaScript and hand-written CSS in `public/`, with no frontend framework. `app.js` is the workbench, `project.js` handles project pages, annotations, and the code workbench, and `cloud.js` handles server communication |
| Design parsing | Parsed in the browser; source in `src/`. Sketch reads ZIP/JSON, PSD/PSB uses `ag-psd`, Figma uses `openfig-core` and a kiwi interpreter, and SVG/images generate layers from geometry and pixels. `build.js` bundles them into `dist/vendor/` with esbuild |
| Server | `server/src/`: Fastify 5 + TypeScript. `server/index.js` is only a launcher that compiles automatically when source is newer than build output |
| Database | SQLite (`better-sqlite3`) or PostgreSQL (`pg`) + Kysely. Migrations live in `server/src/db.ts`, with `schema_migrations` tracking versions; queries live in `server/src/repositories/` |
| File storage | Local disk or any S3-compatible object storage (AWS SDK v3: AWS S3, Alibaba Cloud OSS, MinIO, R2, etc.). Original files are content-addressed by SHA-256 |
| Real-time updates | Server event stream `GET /api/events` (SSE) for comments, versions, notifications, and page refreshes; optional Redis Pub/Sub forwards events across replicas, with an in-process hub when unset |
| Authentication | Email/phone + password, scrypt with per-user salt; session cookies and API tokens store only SHA-256 hashes in the database |
| CLI, plugins, and MCP | `cli/lantu.js` uses only Node.js built-in modules; `mcp/` provides the MCP tool layer shared by local stdio and the server's `/mcp` (write tools require a write-permission token); `figma-plugin/` and `xd-plugin/` call `/api/plugin/*` with project write tokens |
| Deployment | Multi-stage Docker build + Docker Compose + Caddy automatic HTTPS; supports PostgreSQL + Redis multi-instance setups; backup scripts support online SQLite snapshots / PostgreSQL `pg_dump`, local files, and S3 off-site backups |
| Testing | Node test scripts + headless Chrome/Edge (detected via `test/browser.js`); GitHub Actions runs the full suite on Linux |

### Why JavaScript and TypeScript?

This is a deliberate trade-off, not an oversight:

- **Server in TypeScript**: Database models, API parameters, permissions, and business rules are substantial; Kysely and Fastify type checking catch errors at compile time. The server already has a build step (`tsc`), so it is a good fit for a type system.
- **Pages stay in native JavaScript**: `public/` has no frontend framework or bundler; browsers load the source directly, keeping deployment simple and debugging direct while preserving the project's existing ES5-style code. Only the design parsers in `src/` need esbuild bundling.
- **CLI and plugins stay in JavaScript**: The CLI needs zero dependencies and should be copyable directly into CI repositories. Plugins run in sandboxes provided by design tools, where adding another build chain is not a good fit either.

If the frontend is unified on TypeScript in the future, it would need a compile step and a large refactor of native page scripts; the main benefit would be type hints. For now, deployment simplicity and directly runnable pages take priority.

## Repository layout

```text
.
├── public/                     # Frontend pages and styles (native JS + CSS)
│   ├── index.html              # Single-page entry
│   ├── app.js                  # Workbench: projects/folders/team management entry
│   ├── project.js              # Project page, annotations, code workbench, component library UI
│   ├── cloud.js                # Server communication, login state, and sync
│   ├── design-import.js        # Browser-side import and canvas rendering helpers
│   ├── code-map-ui.js          # Component-to-code mapping UI
│   └── styles/                 # theme.css, project.css, workbench.css, etc.
├── src/                        # Design parsers (Sketch / PSD / Figma / SVG / images)
├── server/
│   ├── index.js, launch.js     # Launcher and on-demand compilation
│   ├── src/
│   │   ├── config.ts           # Environment variables
│   │   ├── app.ts              # Fastify assembly (CORS, cookies, uploads, static fallback)
│   │   ├── db.ts               # Schema and migrations
│   │   ├── storage.ts          # Local disk / S3 driver
│   │   ├── routes/             # HTTP routes (thin)
│   │   ├── repositories/       # Database queries (the only place that writes SQL)
│   │   └── services/           # Auth, code generation, slicing, component mining, etc.
│   ├── backup.js               # Backup script
│   ├── restore.js              # Local restore script
│   ├── restore-remote.js       # Restore from S3-compatible bucket
│   └── Dockerfile              # Server image
├── cli/lantu.js                # Command-line tool (zero dependencies)
├── mcp/                        # MCP tool layer and local stdio entry
├── figma-plugin/               # Figma plugin
├── xd-plugin/                  # Adobe XD plugin
├── ci/                         # GitHub Actions / Jenkins and webhook relay examples
├── deploy/                     # Caddyfile, backup.sh, restore.sh, reset-data.sh
├── test/                       # Node/headless browser test scripts
├── build.js                    # Copy pages and bundle parsers
├── package.json
├── docker-compose.yml          # Local/development compose
├── docker-compose.prod.yml     # Production compose (Caddy + app)
├── .env.example                # Local environment example
├── .env.production.example     # Production environment example
└── *.md                        # Project documentation (Chinese and English)
```

`dist/` is generated by `npm run build`, and `server/data/` holds the runtime database and uploads; neither is committed to the repository.

## System overview

```text
Browser (static pages + local parsing)
  │  HTTPS
  ▼
Caddy (TLS, static files, reverse proxy)
  │
  ▼
Node process (Fastify API)
  ├── SQLite (WAL) or PostgreSQL: accounts, projects, design JSON, comments, versions, audit, etc.
  ├── Local disk or S3-compatible storage: original design files and caches
  └── Optional headless Chromium: pure-vector artboard slicing and component bitmap previews
```

Local mode needs no Node server: pages store projects and parsed results in localStorage + IndexedDB, and parse designs in the browser. After connecting to a server, pages switch to cloud mode automatically, and projects, designs, comments, sharing, and versions are authoritative on the server.

## Data flow

1. **Import**: Sketch/PSD/`.fig`/SVG/images are parsed in the browser; Figma links and Lanhu links are proxied by the server to third-party APIs and then organized in the browser; plugins send artboards and layers directly to `/api/plugin/designs`.
2. **Save**: Original files are stored by content hash on local disk or object storage; parsed results (artboards, layer trees, annotation fields) are gzipped into the `designs` table. Re-uploading a file with the same name updates the design and moves the old content into `design_versions`. Comments, shares, search indexes, and resource statistics are organized around the design.
3. **Viewing and annotations**: Pages read the image plate and layer tree to render the unified canvas. Annotations, slices, and color/font/radius/shadow extraction happen in the frontend; writes are checked against project roles and submitted to the server.
4. **Real-time updates**: Comments, approvals, version restores, and member changes are written to the events and notifications tables, then pushed to online pages of the same team via `GET /api/events`.
5. **Delivery and automation**: Delivery checks, code generation, and resource aggregation use shared pure functions and aggregation services; the CLI, OpenAPI, slice jobs, webhooks, and CI examples read the same project data.
6. **Deletion and recovery**: Soft-deleted projects go to the trash (kept 30 days); permanent deletion cascades through related tables and object storage files, while team audit keeps historical entries such as `project.purged`.

## Permission model

- **Team roles**: `owner` / `admin` / `member` / `viewer`; manage members, user groups, seats, join approval, team settings, and system audit.
- **Project roles**: `manager` can manage project settings, members, sharing, and deletion; `editor` can upload, edit designs, and comment; `viewer` is read-only.
- **Project visibility**: Team admins can access all projects; other members only see projects they have been added to. APIs check permissions per endpoint, and list endpoints filter by permission.
- **Access tokens**: Project PATs inherit the creator's current permissions and are restricted to one project; user OAuth tokens are checked by scope (`read` / `download` / `write` / `manage` / `team`) and the user's current role. Only token hashes are stored, and usage is audited.
- **Public sharing**: `#/share/<token>` provides read-only access, with optional password, expiration, download toggle, version history, and watermark, without exposing login accounts.

## Key implementation notes

### Server boundaries

- Routes handle only parameter validation and responses; business rules live in `services/`, and SQL is concentrated in `repositories/`.
- Tables and migrations are managed by `server/src/db.ts` and run automatically at startup; see [SERVER.en.md](SERVER.en.md) for the full schema and API list.
- Security boundaries (proxy trust, rate limiting, CSP, upload limits, outbound request allowlists, backup encryption notes) are described in [SERVER.en.md](SERVER.en.md) and [SECURITY.en.md](SECURITY.en.md).
- Deployment, HTTPS, backup/restore, and monitoring are covered in [deploy/README.en.md](deploy/README.en.md).

### Component candidate library

The component library consumes only saved `designs.payload` data and mines component candidates using unified structural fingerprints. It does not read original design files or claim to restore original master–instance relationships. Candidates support confidence tiers, team confirmation/merging/splitting, personal ignoring, and bitmap previews (falling back to SVG without headless rendering). Component mappings link code components by structure hash and support exporting/importing Code Connect files. See the component API notes in [CLI.en.md](CLI.en.md) and [SERVER.en.md](SERVER.en.md).

### Agent context, visual verification, design QA and design-system sync

- `services/agent-context.ts` builds a read-only, token-budgeted context from a real design (boards, text, real tokens, comments, optional layers and prototype) and computes semantic diffs between an archived version and the current design (boards, layer fields, text styles and token additions/removals/changes). Output is deterministic and calls no model. The budget accounts for both ASCII and CJK density, trims arrays proportionally when over budget and drops the prototype when needed, returning `estimatedTokens`, `truncated` and pre-truncation counts.
- `services/visual-check.ts` reuses the slice service to render a board to PNG (without Chromium when a preview plate exists) and compares an implementation screenshot against that baseline pixel by pixel while producing a highlighted diff image (differing pixels tinted red, difference box and busiest regions framed), returning mismatch ratio, difference box, busiest regions, aspect-ratio status, `diffLayers` attributed to the smallest/deepest design layer (layer name, path/component, crop box, diff pixels and share, expected style and project token alias hints) and `unmatchedDiffPixels`; `ok` requires both the mismatch threshold and aspect ratio to pass. The same service provides `renderRegion` to crop a board by `layerIndex` or `x,y,w,h` (with optional `scale` and `padding`); saved verification images (baseline/screenshot/diff) also support pixel crops via `services/image-crop.ts`. Screenshots can be base64 (up to 8 MB) or a URL: URLs use `checkTarget`/`fetchChecked` outbound protections, private targets follow `WEBHOOK_ALLOW_PRIVATE`, redirects stay on the same origin and reads are streamed up to 8 MB. `POST /api/v1/projects/:id/designs/:designId/verify` raises its JSON body limit only enough for a base64 screenshot while bounding decoded bytes and pixels.
- `services/verifications.ts` stores each check's baseline, implementation screenshot, highlighted diff and result metadata in storage and the `verifications` table (actor, source, commit/branch/label) and serves history, detail and images; the page, v1 API and MCP share the service. Each design keeps its newest 50 checks, and images are removed with the design or when a project is purged. The project page's visual verification dialog calls the session-authenticated `/api/projects/:id/.../verifications` routes, accepts a screenshot file or URL and shows all three images plus history.
- `services/design-qa.ts` provides deterministic, model-free design QA: WCAG AA contrast of text against its effective background (compositing solid layers underneath; image, gradient and rotated backgrounds are skipped rather than guessed); interactive-looking layers (button/icon/input/tab/etc. names) checked for touch target size (below 24px is an error, below 44px a warning, threshold configurable); estimated text overflow from font size/weight/line height/wrapping; near-duplicate colours, font sizes and radii within the scope, with suggestions to merge to the more frequent value and reuse project token aliases. Filters cover board, category, severity and touch threshold; Markdown/CSV/JSON exports are available. `services/color-utils.ts` shares colour parsing, compositing and contrast math between QA and visual verification.
- `services/token-formats.ts` exports real tokens as DTCG, CSS variables, a Tailwind v3 config, a Tailwind v4 `@theme` stylesheet or JSON, at team or project scope, with project token aliases (maintained by `services/token-aliases.ts` per category and real value, unique per project) and an optional common prefix; `services/token-drift.ts` parses a repository token file in the same five formats and compares it by token name with the project's current real tokens (including aliases and prefix), reporting added, removed and changed tokens plus the fresh export. The component usage report in `services/components.ts` summarizes confirmed components, usage sources, groups, code maps, unmapped components, orphan code maps and occurrence-weighted coverage, and can be scoped to a project or design. `examples/` contains React, Vue, Storybook and token-file integration examples.
- All of this is exposed through the v1 API, CLI and MCP tools (`get_design_context`, `get_design_changes`, `check_design_qa`, `render_design`, `render_region`, `compare_screenshot`, `list_verifications`, `get_verification`, `get_verification_image`, `export_design_tokens`, `check_token_drift`, `get_component_usage`); see `ci/verify-implementation.yml` (verify and comment on a PR) and `ci/token-drift.yml` (drift check and automatic PR).

### Slicing

Slicing supports two modes: cropping the image plate and redrawing with headless Chromium. When a plate exists it is cropped directly; pure-vector artboards can be redrawn with `renderMode=full`. The production image does not include Chromium by default; build with `WITH_CHROMIUM=1` when needed. See the slice guide in [CLI.en.md](CLI.en.md) and [SERVER.en.md](SERVER.en.md).

## Evolution directions

- **PostgreSQL**: Mainly change the client and migration dialect in `db.ts`, keeping SQL confined to `repositories/`.
- **Multi-instance deployment** already shares PostgreSQL, Redis rate limits, and live events; the next step is moving expensive rendering or parsing tasks to separate workers and supporting shared slice caches / object storage across hosts.
- **New import sources or code targets**: Normalize into the unified artboard/layer structure first, then reuse the same viewer, annotation, delivery, and component extraction pipeline.

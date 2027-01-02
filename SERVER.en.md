[简体中文](SERVER.md) | English

# Server (optional)

By default the whole site is static: accounts, projects, and imported designs are stored in the browser (localStorage + IndexedDB). When `server/` is running, the same pages switch to server mode automatically: accounts, projects, **original design files**, comments, and share links are stored in SQLite or PostgreSQL, and files go to local disk or OSS / S3-compatible object storage.

The server is built with **TypeScript + Fastify + Kysely (SQLite / PostgreSQL)**, with source in `server/src/`. `server/index.js` is only a launcher that runs `tsc` automatically when the source is newer than `server/build`; SQL is written only in `server/src/repositories/`, and the same schema and queries run on both SQLite and PostgreSQL.

## Starting

```bash
# run from the repository root
npm install
npm run build
npm run serve
# http://127.0.0.1:8787
```

`npm run serve` serves both `dist/` static files and `/api/*`, so the browser opens Lantu directly with no separate frontend server.

If you open the static pages from `dist/` without a server, a small “Local” badge appears at the top right. Click it, enter the server address (for example `http://127.0.0.1:8787`), and after connecting the badge becomes “Cloud” and accounts and projects sync with the database.

## Database

SQLite (native `better-sqlite3` module) by default, with the file at `server/data/lantu.sqlite` (configurable with `DB_PATH`). Set `DATABASE_URL=postgres://...` to use PostgreSQL; the server connects and runs the same migrations at startup, serialising concurrent replicas with a transaction-scoped PostgreSQL advisory lock. The schema and migrations are in `server/src/db.ts`:

| Table | Purpose |
| --- | --- |
| `users` | Accounts (email / phone), display name, last login time |
| `sessions` | Login sessions: SHA-256 hash, expiration and session metadata (IP, User-Agent; the token itself is never stored) |
| `teams` / `team_members` | Teams and member roles |
| `projects` | Projects (name, type, folder id, custom canvas groups `canvas_json`, cover, creator, update time, soft deletion) |
| `folders` | Team folders (name, `parent_id` hierarchy, `sort_order`, creation time) |
| `files` | Uploaded original design files: name, type, byte size, SHA-256, storage key, artboard count, metadata |
| `comments` | Canvas comments: project, design, artboard index, percentage coordinates, body, author |
| `shares` | Share link tokens and their projects |
| `events` | Operation logs for accounts, projects, uploads, comments, etc. |
| `design_search` | One search-index row per design: design/artboard/layer names, text, and colors; updated incrementally on save |
| `webhook_deliveries` | Webhook delivery records: event, status code, attempts, duration, failure reason, raw request body; the latest 100 records are kept per project |
| `verifications` | Implementation verification records: project/design/board, actor and source, commit/branch/label, diff result, storage keys and sizes for the three images; the newest 50 checks are kept per design |
| `design_token_aliases` | Project token aliases: canonical `token_key` (category plus real value), lowercase alias, updater and time; aliases are unique per project |
| `access_tokens` | Unified access tokens: project PAT, account-level PAT or user OAuth token, scopes, expiration, hash, and revocation |

Inspect data (SQLite):

```bash
node --no-warnings -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('server/data/lantu.sqlite');console.log(db.prepare('select id,name,updated_at from projects').all())"
```

For PostgreSQL use `psql "$DATABASE_URL"`.

## File storage

Uploaded original files are content-addressed: `blobs/<first2 of sha>/<sha3-4>/<sha256>.<ext>`. Uploading the same file twice does not store it twice.

- `STORAGE_DRIVER=local` (default): stored under `STORAGE_DIR` and streamed back by the server.
- `STORAGE_DRIVER=s3`: any S3-compatible object storage, including AWS S3, Alibaba Cloud OSS (S3-compatible endpoint), MinIO, and Cloudflare R2. The server uploads with SigV4 signing and returns 15-minute presigned download URLs, so files do not pass through the application server.
- `S3_PUBLIC_BASE` (CDN domain) is also supported; when configured, upload results include public URLs directly.

```bash
STORAGE_DRIVER=s3 \
S3_BUCKET=lantu-designs \
S3_REGION=oss-cn-hangzhou \
S3_ENDPOINT=https://oss-cn-hangzhou.aliyuncs.com \
S3_ACCESS_KEY=... \
S3_SECRET_KEY=... \
npm run serve
```

## PostgreSQL, Redis, and multiple instances

- **Database**: SQLite by default; set `DATABASE_URL=postgres://user:pass@host:5432/db` to switch to PostgreSQL. `/api/health` changes `database.driver` from `sqlite` to `postgresql`, and `/metrics` reports `lantu_database_size_bytes` for the database.
- **Redis (optional)**: set `REDIS_URL=redis://host:6379/0` and optionally `REDIS_PREFIX` (default `lantu:`). Rate-limit counters (an atomic Lua increment with expiry) and live events (Pub/Sub) are then shared across every replica; an SSE connection on any replica receives notifications written by another. If Redis is temporarily unreachable, the server falls back to in-process limiting and local delivery instead of failing requests.
- **Multiple instances**: all replicas must share PostgreSQL and Redis; original files belong in S3-compatible storage, or in a shared `STORAGE_DIR` volume on one host. Login failure lockouts, webhook retries, and scheduled cleanup remain per replica.
- **Reverse proxy**: put a load balancer or reverse proxy in front of the replicas and set `PUBLIC_BASE_URL` and `TRUST_PROXY` so client addresses stay correct.
- **PostgreSQL backups**: when `DATABASE_URL` is set, `server/backup.js` uses `pg_dump --format=custom` to write `lantu.dump` (the runtime image includes `postgresql-client`); `restore.js` restores with `pg_restore`, and `BACKUP_ENCRYPTION_KEY` and off-site S3 backups work the same way.
- Redis should stay on a private network with authentication (or be reachable only by the replicas); tokens and business data never pass through it, only rate-limit counters and live event messages.

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/health` | Requests that are not signed in and do not come from the server's own address only get `ok`, `service`, and `version` (used by the “Cloud” badge to detect the server); requests with a login session or from the server's own address also get uptime, database counts, storage, headless renderer, and last backup status. See “Security boundaries” |
| GET | `/metrics` | Prometheus text metrics (projects/files/comments, DB/storage size, memory, backup status); requires Bearer when `METRICS_TOKEN` is set, and otherwise only allows direct requests from the server's own address |
| POST | `/mcp` | Remote MCP (Streamable HTTP); accepts a project API token Bearer or OAuth 2.1; tools are shared with local stdio and write tools require a write-permission token, see [`MCP.en.md`](MCP.en.md) |
| GET / POST | `/.well-known/oauth-*`, `/oauth/*` | OAuth 2.1 metadata, dynamic registration, authorization, and token endpoints for remote MCP; authorization issues a user-level access token with the approved scopes |
| POST | `/api/auth/register` | Registration: the **first account on an empty server** creates the team; registration is closed afterwards by default and requires an invitation or `OPEN_REGISTRATION=1` |
| POST | `/api/auth/login` | Account + password login; returns a token and sets the `yt_session` cookie; 5 failures for the same account lock it for 15 minutes |
| POST | `/api/auth/password` | Change password while signed in (requires current password); other sessions become invalid |
| POST | `/api/auth/logout` | Sign out |
| GET | `/api/me/sessions` | Web login sessions of the account: created/expiry time, IP, User-Agent and whether it is the current device |
| DELETE | `/api/me/sessions/:id` | Sign out a specific other device session (the current device returns 400 `current_session`) |
| POST | `/api/me/sessions/revoke-others` | Sign out all other devices while keeping the current session |
| GET | `/api/me` | Current account and team |
| GET / POST | `/api/me/tokens` | Account-level API tokens: list one's personal tokens and those given to OAuth clients / create (`name`, `scopes` or `download` / `write` / `manage` / `team`, `expiresInDays`); they work on every project the account can open |
| DELETE | `/api/me/tokens/:tokenId` | Revoke an account-level token; a project's tokens are revoked under `/api/projects/:id/tokens` |
| GET / POST | `/api/projects` | List / create projects |
| GET | `/api/search?q=login` | Cross-project search for project names, design names, artboard/layer names, text, and colors; results include matching lines; `starred=1` searches only favorite projects (only projects the current account can access; designs use `limit` default 20, max 50, with `offset` paging; projects use `projectLimit` default 8 and `projectOffset` paging) |
| GET | `/api/resources` | Team resources: aggregate real colors, fonts, radii, shadows, usage counts, and source projects/designs across projects (only projects accessible to the current account; cached by project + design revision, returns `cached`) |
| GET | `/api/components` | Component candidates: scans only saved `designs.payload` layer groups and clusters by structural fingerprint; returns confidence, usage counts, variants, sources, `shared` (team-shared or not), and cache status; snapshots persist in `component_snapshots`, original files are not read |
| GET | `/api/components/preview/:key` | Real component preview: renders the representative source artboard and crops the candidate area, returning PNG; cached by design revision and area; returns an error when the renderer is unavailable, and the page falls back to SVG |
| POST | `/api/components/feedback` | Ignore/restore a component candidate: `key` + `ignored`, saved per current user in `component_feedback`, affecting only yourself |
| POST | `/api/components/confirm` | Confirm/unconfirm a component candidate: `key` + `confirmed`, saved in team-shared `component_shared_confirmations`; confirming clears the current user's ignore, while ignoring does not undo team confirmation |
| POST | `/api/components/groups` | Manually merge candidates: `keys` + optional `name`, saved in team-shared `component_shared_groups` / `component_shared_group_members`; only candidate keys are recorded, candidates are unchanged |
| POST | `/api/components/groups/suggested` | Persist suggested merges of same-name same-size candidates: only handles ungrouped candidates and writes `source=auto` team groups; existing groups are not overwritten |
| GET | `/api/components/code-maps` | Component-to-code mappings for the current team, with `canEdit` and `shared` |
| GET | `/api/components/code-maps/export` | Export all mappings as Code Connect files and `component-map.json` (ZIP) |
| PUT | `/api/components/code-maps/:structureHash` | Create or update a mapping (component name, import path, props rules, optional raw Code Connect source); requires component library edit permission |
| DELETE | `/api/components/code-maps/:structureHash` | Delete a mapping; viewer gets 403 |
| POST | `/api/components/code-maps/import` | Parse Code Connect files without saving: `{ files: [{ name, text }] }` → `{ parsed, unparsed, errors }` |
| DELETE | `/api/components/groups/:key` | Split a manual team group and restore automatic same-name merging; viewer gets 403 |
| GET | `/api/projects/:id` | Single project (name, type, cover, category, creator, team, `starred`, canvas groups `canvas`) |
| PUT / DELETE | `/api/projects/:id/star` | Star / unstar the current project (per signed-in account, idempotent) |
| PATCH / DELETE | `/api/projects/:id` | Rename / change category (`category`: mobile / web) / change cover (preset or `data:image/png|jpeg|webp;base64,...`, max 300 KB) / toggle comment approval (`approvalEnabled`) / update canvas groups (`canvas: { groups, designGroups }`, max 200 groups and 1000 design assignments) / soft delete |
| GET | `/api/folders` | Folder list for the current team, returning `parentId`, `sortOrder`, and direct project count |
| POST / PATCH / DELETE | `/api/folders[/:id]` | Create parent/child folders / rename or move / delete; moves cannot create cycles, and deleting moves directly contained projects and child folders up one level |
| POST | `/api/projects/:id/copy` | Copy a project: design content and original files; `name` defaults to “<original> copy”, `includeFiles` defaults to true, `includeMembers` defaults to false; comments/versions/shares/tokens/webhooks/favorites/approval state are not copied; custom canvas groups are copied, with design assignments remapped to new design ids |
| GET / POST | `/api/projects/:id/members` | Project members and project roles (manager / editor / viewer) / add a member already in the team |
| POST | `/api/projects/:id/members/batch` | Batch-add project members: `userIds` + `role` |
| POST | `/api/projects/:id/members/remove` | Batch-remove project members: `userIds` (the creator is skipped) |
| PATCH / DELETE | `/api/projects/:id/members/:userId` | Change project role / remove from project (the creator cannot be removed or lose manager) |
| GET / POST | `/api/projects/:id/files` | List / upload original design files (raw bytes + `x-file-*` headers) |
| GET | `/api/files/:id/content` | Download an original file (redirects to a presigned URL in S3 mode) |
| GET / POST | `/api/projects/:id/comments` | Canvas comments |
| GET | `/api/projects/:id/designs` | Design list (metadata only: name, format, artboard count, layer count, size) |
| GET | `/api/projects/:id/designs/:designId` | Full parsed result for a design (artboards + layer tree) |
| PUT | `/api/projects/:id/designs/:designId` | Upload a parsed result; the server gzips it into the database, overwriting by id (replaced content automatically goes into version history) |
| DELETE | `/api/projects/:id/designs/:designId` | Delete a design and clean up its comments and archived versions |
| GET | `/api/projects/:id/designs/:designId/versions` | Version list (metadata only, newest first) |
| GET | `/api/projects/:id/designs/:designId/versions/:versionNo` | Full parsed result for one version |
| POST | `/api/projects/:id/designs/:designId/versions/:versionNo/restore` | Restore a version as current (current content is archived first) |
| GET | `/api/projects/:id/designs/:designId/qa` | Rule-based design QA (signed-in session route; also exports Markdown/CSV/JSON and shares the v1 service) |
| GET / PUT / DELETE | `/api/projects/:id/webhook` | Read / save / delete the project webhook (project admin) |
| POST | `/api/projects/:id/webhook/test` | Send a webhook test message |
| GET | `/api/projects/:id/webhook/deliveries?limit=20&event=design.saved&ok=0` | Recent webhook deliveries, filterable by event and success/failure (project admin) |
| DELETE | `/api/projects/:id/webhook/deliveries` | Clear the current project's delivery records (project admin; does not affect configuration) |
| POST | `/api/projects/:id/webhook/deliveries/:deliveryId/resend` | Resend a delivery with its original event content (project admin; works even when automatic delivery is disabled) |
| GET | `/api/figma/image` | Figma high-res image cache: `key`/`node`/`scale`/`format`; `202` means the server is downloading, `200` returns the image; requires `x-figma-token` (not needed on cache hits) |
| GET | `/api/figma/cache` | Figma high-res image cache: file count, total bytes, limit |
| DELETE | `/api/figma/cache` | Clear the Figma high-res image cache |
| POST | `/api/projects/:id/share` | Create or modify a share link: `expiresInDays` (0/omitted = never), `password` (empty string = remove password), `allowDownload`, `allowVersions` (visitors can view history, default off), `watermark` (canvas watermark overlay, default off); `webPath` in the response is the visitor page address |
| GET | `/api/projects/:id/share` | Link settings and stats (visit count, last visit, whether a password is set, whether download/history/watermark are allowed) |
| GET | `/api/share/:token` | Visitor read: project, design metadata, original files, comments; when password-protected requires `x-share-password` header or `?password=`; records one visit on success (only this endpoint counts visits; design and file downloads do not). 5 wrong passwords from the same address pause for 60 seconds; 20 cumulative failures from any address within 15 minutes lock the link's password for 15 minutes; a project admin saving share settings once unlocks it. Share page reads are limited to 120 per minute per address |
| GET | `/api/share/:token/designs/:designId` | Visitor reads a design's full parsed result (artboards + layer tree) for canvas viewing on the share page |
| GET | `/api/share/:token/designs/:designId/versions` | Visitor lists historical versions (requires `allowVersions`, otherwise 403 `versions_disabled`) |
| GET | `/api/share/:token/designs/:designId/versions/:versionNo` | Visitor reads a historical design JSON for read-only viewing |
| GET | `/api/share/:token/files/:fileId` | Visitor downloads an original file (403 when downloads are disabled) |
| GET | `/api/trash` | Trash list: name, file/artboard counts, deletion time, actor, days remaining; projects older than 30 days are purged automatically when the list is read |
| POST | `/api/trash/:id/restore` | Restore a project from the trash (back to the project list) |
| DELETE | `/api/trash/:id` | Permanently delete: database cascades through files/designs/versions/comments/shares/search index/notifications, and object storage files are removed |
| GET | `/api/teams/:id/members` | Member list (name, account, role, last active, join time, user groups) |
| POST | `/api/teams/:id/members` | Invite a member: existing accounts join directly; unregistered accounts create a pending invitation (accepted automatically when they register, with the invited role) |
| PATCH | `/api/teams/:id/members/:userId` | Change role (admin / member / viewer; the owner cannot be changed) |
| DELETE | `/api/teams/:id/members/:userId` | Remove a member (the owner cannot be removed, and at least 1 owner must remain) |
| PUT | `/api/teams/:id/members/:userId/groups` | Set a member's complete user group list (`groupIds`) |
| GET / DELETE | `/api/teams/:id/invites[/:inviteId]` | Pending invitation list / revoke invitation |
| GET | `/api/teams/:id/access` | Project access audit (admin): member list + each member's role per project |
| GET | `/api/teams/:id/audit` | Team-level read-only audit (admin): filter by `actor` / `project` / `kind` / `from` / `to`, with `limit` / `offset` paging; events remain queryable after a project is purged |
| GET | `/api/teams/:id` | Team info: name, owner, join approval toggle, collaboration seat limit, my role |
| PATCH | `/api/teams/:id` | Team settings: `name`, `joinApproval`; `ownerId` transfers ownership (owner only) |
| GET / POST | `/api/teams/:id/groups` | User group list (with member counts) / create (admin) |
| PATCH / DELETE | `/api/teams/:id/groups/:groupId` | Rename / delete a user group (admin) |
| POST | `/api/teams/:id/join` | Current account applies to join: joins directly when approval is off, otherwise creates a pending request |
| GET | `/api/teams/:id/requests?status=pending` | Join request list (admin; `approved` also supported) |
| POST | `/api/teams/:id/requests/:requestId/approve` | Approve a request and add the account to the team (admin) |
| POST | `/api/teams/:id/requests/:requestId/reject` | Reject a request (admin) |
| GET | `/api/notifications` | My notifications (newest first, with unread count); notifications for projects in the trash are hidden until restored |
| POST | `/api/notifications/read` | Mark read (`ids` omitted means all) |
| GET | `/api/events` | **SSE real-time channel**: pushes comments, new version uploads, and version restores; auth via cookie or `?token=` |

Large JSON responses from `/api/components`, `/api/resources`, search, etc. are compressed automatically when the request has `Accept-Encoding: gzip`, with `Vary: Accept-Encoding`; script clients without gzip still receive plain JSON. A real 72-artboard component library response is about 1.3 MB, about 85 KB after gzip.

Shared component library writes require team role owner/admin/member; team viewers are read-only but can still export and set personal ignores. Confirmation, merging, splitting, and suggested merging all write to the team audit (`component.confirmed`, `component.unconfirmed`, `component.grouped`, `component.group_split`, `component.groups_suggested`).

Delivery component inventory: `GET /api/v1/projects/:id/components` returns confirmed project components (name, size, tokens, variants, sources); design delivery `GET /api/v1/projects/:id/designs/:designId/delivery` syncs `delivery.components` / `componentsCount`; the `package` ZIP adds `components.json` and `components.md`.

Design QA and verification crops: `GET /api/v1/projects/:id/designs/:designId/qa` (page route `/api/projects/:id/designs/:designId/qa`) runs deterministic checks for WCAG AA text contrast, touch targets (24px minimum, 44px recommended, configurable `minTouchSize`), estimated text overflow and near-duplicate colours/font sizes/radii, filterable by `boardIndex`, `category` and `severity`, with `format=json|markdown|csv` and `download=1`. `GET …/designs/:designId/render` accepts `layerIndex` or `x,y,w,h` (optional `scale`, `padding`) and returns a cropped PNG; `POST …/verify` results now include `diffLayers` (layer/component attribution, crop box, expected style, token hints) and `unmatchedDiffPixels`; `GET …/verifications/:verificationId/images/:kind` accepts the same crop parameters. The same capabilities are exposed through MCP tools `check_design_qa` and `render_region`, and CLI commands `qa` and `render`.

Login and batch import: the sign-in page posts account/phone + password to `POST /api/auth/login`; first-time deployment or accepting an invitation uses `POST /api/auth/register`; team invitations use `POST /api/teams/:id/members`. Lanhu batch import adds `POST /api/lanhu/teams` (cookie → team list) and `POST /api/lanhu/team-projects` (teamId + cookie → design project list); single projects/designs still use `/api/lanhu/project` and `/api/lanhu/design`.

Project APIs check project permissions: team owner/admin can access all projects; other members must be added to a project to open it. `manager` can manage project settings/members/shares, `editor` can upload files, designs, and comments, and `viewer` is read-only. The workbench `GET /api/projects` and trash list also return only permitted projects.

Passwords use scrypt (N=16384, r=8, p=1) + a 16-byte random salt per user, compared with `timingSafeEqual`; hashes exist only on the server.
An admin can reset an account password:

```bash
node server/reset-password.js someone@example.com 'new password'
```

### Security boundaries

- **Who is the client**: `X-Forwarded-For` is read only when the request comes from a trusted proxy, and only the last hop written by the proxy is used. Trusted peers default to loopback and private addresses (same-host Caddy/nginx, internal gateways); `TRUST_PROXY` accepts `never` (no proxy in front), `loopback`, or an address/CIDR (`10.0.0.5,10.0.0.0/8`). Invalid values make the server fail at startup instead of silently allowing everything. Rate limiting, share password locks, and addresses in access audits all use this.
- **Rate limiting**: Buckets by client address with a 60-second window. Write endpoints: login/register/device login 20, comments 60, uploads/share settings/project creation 30, designs 120, notification reads 120, implementation screenshot comparisons 60, other writes 180. Share page reads (`/api/share/*`) and board renders (`/api/v1/.../render`) are limited to 120 per minute. Over the limit returns 429 with `Retry-After`. Without `REDIS_URL`, rate-limit state is in process memory and multi-process deployments count separately; with it every replica shares one window.
- **Passwords, sessions, and tokens**: Passwords are stored with scrypt and a per-account salt. Login session tokens are only issued to the client (HttpOnly cookie, or `Authorization: Bearer` carried by the page); the database stores only their SHA-256 hashes plus the IP/User-Agent at login (shown on the “Sign-in devices” page). CI API tokens (`ytk_…`) likewise store only hashes. Database or backup copies contain no tokens that can be used to sign in directly.
- **Outbound requests**: Lanhu and Figma image/API proxies do not follow redirects and re-check the allowlist on every hop (https, port 443, Lanhu or Figma's own hosts), up to three hops; the Lanhu cookie is sent only to `lanhuapp.com`, and Figma tokens only to the API itself. Webhooks and implementation-verification screenshot URLs do not reach private or loopback addresses by default (`WEBHOOK_ALLOW_PRIVATE=1` enables this); webhooks do not follow redirects, while screenshot URLs follow same-origin redirects only and are read as a stream up to 8 MB.
- **Vectors in designs**: SVG markup in layers is rebuilt from an allowlist when saved (`server/src/services/svg-sanitize.ts`), keeping only drawing elements and attributes without scripts, events, stylesheets, or external URLs; it is rebuilt again during code generation and again when rendering in the page, so designs already stored in the database are safe too. Each vector `id` has its own prefix and cannot collide with page elements.
- **Page policy**: Every page sends a `Content-Security-Policy` that only allows scripts from this site and disallows inline scripts, inline events, and `eval`. `index.html` contains the same meta policy so it also applies when opened without the server (from disk or static hosting); such pages may connect to a server elsewhere, so image and request sources in the meta policy are relaxed while headers sent by the server are stricter. Images load only from this site, `data:`, `blob:`, and import source hosts (Lanhu and Figma image domains, matching the two proxy allowlists — imported designs keep images on those hosts and pages load them directly, including for signed-out share visitors); S3 storage automatically adds the bucket address, and your own CDN can be added with `CSP_IMG_SOURCES`. Remote images in designs pointing to other sites can no longer make visitors' browsers request them. The only external address a page directly accesses is the Figma API (when pasting a Figma token to import). Parsing Figma `.fig` files does not generate or execute code (`src/kiwi-interpreter.js` reads according to the schema).
- **Uploaded files**: Active content such as HTML and SVG is always served as an attachment download; only PNG/JPG/WebP/GIF/AVIF may display inline.
- **Memory and disk during uploads**: Files are streamed to a temporary file under `DATA_DIR/upload-tmp/` while hashing, never held entirely in memory. Once `MAX_UPLOAD_BYTES` is exceeded, reading stops and 413 is returned; if the declared length already exceeds it, the server answers immediately. Client disconnects or a server kill mid-upload never leave a partial file; leftovers older than one day are removed at server startup. Disk must have room for the largest file: with local storage it defaults to the same disk as the data directory, so the temp file is renamed into place; when `STORAGE_DIR` is on another disk it is copied into place, requiring twice the space during upload. With object storage, files are also first written to the data disk before uploading to the bucket.
- **Request bodies**: Only upload endpoints read non-JSON request bodies (files carry a browser-supplied type or no type). Other endpoints answer 415 `Unsupported request type` for non-JSON, non-plain-text bodies without reading a byte. Older versions read these bodies entirely into memory (also up to `MAX_UPLOAD_BYTES`) and discarded them, without requiring login. Design JSON is still read entirely before parsing, up to `MAX_DESIGN_BYTES` (default 128 MB), so importing several large designs at once still consumes memory. Regular JSON endpoints have a 2 MB body limit; implementation verification raises its own limit to about 12 MB to carry a base64 image of up to 8 MB, and still bounds decoded bytes to 8 MB and pixels to 25 million; token drift accepts a token file of up to 5 MB.
- **What health checks and metrics expose**: `/api/health` tells anyone only whether the service is up, what it is, and which version. Uptime, user/project/file/comment counts, database and storage locations, renderer and backup status are only given to a login session or a direct request from the server's own address (same-host curl, container health checks). “Own address” requires the peer to be loopback and the client address resolved through trusted proxies to also be loopback: public requests proxied by a same-host reverse proxy count as client addresses, and spoofing `X-Forwarded-For: 127.0.0.1` from inside the network does not count. `/metrics` uses the same rule when `METRICS_TOKEN` is unset.

## Deployment

For production, use the repository's Docker Compose + Caddy setup (automatic HTTPS):

```bash
cp .env.production.example .env.production   # set DOMAIN
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

For full steps (DNS, first account, logs, backups, restore, upgrades, troubleshooting), see [`deploy/README.en.md`](deploy/README.en.md).

Local trial run:

```bash
docker build -t lantu -f server/Dockerfile .
docker run -p 8787:8787 \
  -v lantu_data:/data \
  -e DATA_DIR=/data \
  -e STORAGE_DIR=/data/files \
  lantu
```

The image has two stages: the build stage installs devDependencies and runs `npm run build && npm run server:build`; the runtime stage keeps only production dependencies, and `node server/index.js` loads `server/build` directly.

`docker-compose.yml` already has the same mounts and environment variables; fill in `S3_*` to switch to object storage.

Environment variables are documented in `.env.example` and `.env.production.example`: `PORT`, `HOST`, `DATA_DIR`, `DB_PATH`, `STORAGE_DRIVER`, `STORAGE_DIR`, `S3_*`, `SESSION_DAYS`, `MAX_UPLOAD_BYTES`, `MAX_DESIGN_BYTES`, `FIGMA_CACHE_BYTES`, `SLICE_CACHE_BYTES`, `OPEN_REGISTRATION`, `ACCESS_LOG`, `CORS_ORIGIN`, `COOKIE_SECURE`, `TRUST_PROXY`, `CSP_IMG_SOURCES`, `WEBHOOK_ALLOW_PRIVATE`, `WEBHOOK_TIMEOUT_MS`, `WEBHOOK_RETRY_MS`, `METRICS_TOKEN`, `BACKUP_S3_*`, `BACKUP_KEEP`, `BACKUP_REMOTE_KEEP`, `BACKUP_ENCRYPTION_KEY`, `RENDER_ENABLED`, `CHROME_PATH`, and the gateway address `FIGMA_API_BASE` when the server cannot reach the Figma API. The production compose passes all of these into the container.

The Figma high-res image cache lives in `DATA_DIR/figma-cache/` with a default limit of 2 GB; oldest files are deleted when exceeded. `GET /api/figma/cache` shows file count and usage, and `DELETE /api/figma/cache` clears it. Cache hits do not need a Figma token; only first generation does.

Uploading files are written to `DATA_DIR/upload-tmp/` and moved once stored; leftovers older than one day are deleted at server startup.

Before exposing to the public internet: set `COOKIE_SECURE=1`, fix `CORS_ORIGIN` to the production domain, add HTTPS at the reverse proxy, and decide whether `OPEN_REGISTRATION` is needed (registration closes after the first account by default). Behind a reverse proxy, make sure `TRUST_PROXY` covers the proxy address (leave empty for same-host or internal proxies); when the server faces the internet directly, set `TRUST_PROXY=never`. See “Security boundaries” above.

### Logs

Each API request prints one JSON line to stdout: `time`, `level`, `msg`, `id`, `method`, `path`, `status`, `ms`, `ip`; 5xx responses also print `request_error` and a stack trace to stderr. `ACCESS_LOG=0` disables request logs. Container logs rotate at 10 MB × 5 files.

### Backup and restore

```bash
npm run backup -- backups/2026-01-01
npm run restore -- backups/2026-01-01 --yes
```

`backup.js` takes an online SQLite backup with better-sqlite3 (or writes a `pg_dump` custom-format `lantu.dump` when `DATABASE_URL` is set) and copies the local `files/` directory along with it; for SQLite, `restore.js` first renames the current database and file directory to `.pre-restore-<time>`, then restores over them; for PostgreSQL it uses `pg_restore`. For object storage, only the database is backed up; enable versioning/replication on the bucket. With `BACKUP_S3_*` configured, backups upload automatically to the S3-compatible bucket and prune old snapshots by count; `restore-remote.js` downloads the latest or specified snapshot and restores it. Results are written to `DATA_DIR/backup-status.json` for `/api/health` and `/metrics`. See `deploy/README.en.md` for complete Docker commands.

Backups are unencrypted by default: they contain accounts, password hashes, projects, comments and original design files, equivalent to a database plus file directory (session and API tokens are stored only as hashes, so backups cannot be used to sign in directly). When `BACKUP_ENCRYPTION_KEY` is set, `backup.js` encrypts the database and local files in the backup with AES-256-GCM (`manifest.json` stays plaintext metadata marked `encrypted: true`), and `restore.js` / `restore-remote.js` require the same passphrase to restore; a lost key makes the backup unrecoverable. Without a key, store backups on encrypted disks or in buckets with server-side encryption and access control, granting read access only to accounts used for backup and restore.

## Testing

```bash
npm run test:server
```

Starts a real server in a temporary directory and verifies in order: health check, account login, project creation, file upload (written to disk and verified against the SHA-256 path), download byte comparison, comment creation, public share creation, rejection without login, static home page, SQLite row counts, and finally stops the server and cleans up the temporary directory.

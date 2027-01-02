[简体中文](CLI.md) | English

# Lantu CLI / API

For frontend CI, scripts, local delivery and everyday management. Read commands need a read-only token; writes such as `import`, comments, projects, tokens, webhooks and folders need a token with the matching permissions (see [Management commands](#management-commands-read-and-write)).

## 1. Create a token

Open a project → project settings → **Developer**:

- Enter a token name;
- Choose scopes: download raw files, write designs/comments, manage project settings;
- Choose an expiration (never / 7 / 30 / 90 days);
- The token is shown only once after creation; copy it immediately.

A project token belongs to the current project only and has scopes `read`, `download`, `write`, `manage`. The server stores only its SHA-256 hash. User-level OAuth tokens can also call the v1 API for every project the user can access.

## 2. Sign in (recommended)

```bash
node cli/lantu.js login --base https://design.example.com --token ytk_xxx
node cli/lantu.js whoami
node cli/lantu.js logout
```

`login` first validates the token against `/api/v1/token`, then writes `~/.lantu/config.json` (mode 0600; on Windows protected by user directory permissions; override the path with `LANTU_CONFIG`). Subsequent commands no longer need environment variables.

Priority: command-line arguments > environment variables > config file.

## 3. Environment variables

```bash
export LANTU_BASE=https://design.example.com
export LANTU_TOKEN=ytk_xxxxxxxx
export LANTU_PROJECT=<project id>
```

Or pass arguments each time:

```bash
node cli/lantu.js designs --base https://design.example.com --token ytk_xxx --project <pid>
```

## 4. Commands

```bash
# projects accessible to the current token
node cli/lantu.js projects

# design list
node cli/lantu.js designs --project <pid>

# comments
node cli/lantu.js comments --project <pid>

# confirmed component inventory (add --json to export components.json)
node cli/lantu.js components --project <pid>

# export a single design JSON
node cli/lantu.js export --project <pid> --design <designId> --out ./export

# export delivery annotation JSON (artboards, layers, text, colors, comments, files, delivery checks)
node cli/lantu.js delivery --project <pid> --design <designId> --out ./export

# rule-based design QA (contrast, touch targets, text overflow, style consistency); export Markdown / CSV / JSON
node cli/lantu.js qa --project <pid> --design <designId> [--board 0] [--category contrast,touch] [--format markdown] [--out ./export]

# render a board, or crop a layer/region (PNG)
node cli/lantu.js render --project <pid> --design <designId> --board 0 --layer 2 --scale 2 --out ./export
node cli/lantu.js render --project <pid> --design <designId> --box 4,18,10,8 --padding 4 --out ./export

# export a delivery ZIP (design.json + delivery.json + checklist.json + components.json + components.md + manifest.json)
node cli/lantu.js pack --project <pid> --design <designId> --out ./export

# include data-URL layer images / original files in the delivery ZIP
node cli/lantu.js pack --project <pid> --design <designId> --assets --files --out ./export

# import a single design JSON (token needs "allow write")
node cli/lantu.js import --project <pid> --file ./design.json

# batch import the designs directory exported by pull
node cli/lantu.js import --project <pid> --dir ./lantu-export/designs

# pull an entire project: manifest + all design JSON
node cli/lantu.js pull --project <pid> --out ./lantu-export

# also export delivery annotation JSON for each design
node cli/lantu.js pull --project <pid> --out ./lantu-export --delivery

# include original files (token needs "allow download")
node cli/lantu.js pull --project <pid> --out ./lantu-export --files

# slicing: automatically detect image layers (fall back to the whole board), output 1x/2x
node cli/lantu.js slices --project <pid> --design <designId> --out ./slices

# export only layers marked as slices on the annotation page, using each slice's scale/name
node cli/lantu.js slices --project <pid> --design <designId> --marked --out ./slices

# whole-board slices at specific scales
node cli/lantu.js slices --project <pid> --design <designId> \
  --mode board --board 0 --scales 1,2,3 --out ./slices

# pure-vector artboard: force headless browser redraw
node cli/lantu.js slices --project <pid> --design <designId> \
  --mode board --render full --scales 1,2 --out ./slices

# manual slices (repeat --box as needed)
node cli/lantu.js slices --project <pid> --design <designId> \
  --box cover:24,120,327,180 --scales 1,2 --out ./slices
```

Output layout:

```text
lantu-export/
  manifest.json
  designs/
    <designId>.json
  files/
    <original file name>
```

`import` accepts only pre-parsed design JSON (the same format produced by `export` / `pull`); it does not parse Sketch/PSD/Figma files on the server. Overwriting a design with a write token keeps version history.

### Management commands (read and write)

The CLI covers common management reads and writes; for the complete team, member and audit operations use the v1 API or MCP. These commands need an account-level token; `project-*`, `comments` and `webhook*` also work with the matching project token, and permissions follow the API and project roles:

```bash
# Projects: list / create / update / move to trash / restore
node cli/lantu.js projects
node cli/lantu.js projects create --name "New project" --category web [--team <tid>] [--folder <id>] [--cover phone]
node cli/lantu.js projects update --project <pid> --name "Renamed" --approval on
node cli/lantu.js projects delete --project <pid>
node cli/lantu.js projects restore --project <pid>

# Comments: list / create / resolve / reopen / approve
node cli/lantu.js comments --project <pid>
node cli/lantu.js comments add --project <pid> --body "Copy needs work" --design <designId> --board 0 --x 24 --y 16
node cli/lantu.js comments resolve --project <pid> --comment <commentId>
node cli/lantu.js comments reopen --project <pid> --comment <commentId>
node cli/lantu.js comments approve --project <pid> --comment <commentId>

# Account-level tokens: list / create (secret shown once) / revoke
node cli/lantu.js tokens
node cli/lantu.js tokens create --name "CI Agent" --scopes read,write,manage,team --expires-days 30
node cli/lantu.js tokens revoke --id <tokenId>

# Project tokens: list / create / revoke
node cli/lantu.js project-tokens --project <pid>
node cli/lantu.js project-tokens create --project <pid> --name "Frontend build" --scopes read,download
node cli/lantu.js project-tokens revoke --project <pid> --id <tokenId>

# Project webhook: read / set / test / delete / deliveries
node cli/lantu.js webhook --project <pid>
node cli/lantu.js webhook set --project <pid> --url https://ci.example.com/lantu \
  --events design.saved,design.restored --format json --enabled on
node cli/lantu.js webhook test --project <pid>
node cli/lantu.js webhook delete --project <pid>
node cli/lantu.js webhook-deliveries --project <pid> --limit 20

# Team folders: list / create / rename or move / delete
node cli/lantu.js folders --team <teamId>
node cli/lantu.js folders create --name "Campaign" --team <teamId> [--parent <folderId>]
node cli/lantu.js folders update --id <folderId> --name "New name"
node cli/lantu.js folders delete --id <folderId>

# Team and notification views
node cli/lantu.js teams
node cli/lantu.js team-members --team <teamId>
node cli/lantu.js team-invites --team <teamId>
node cli/lantu.js notifications
node cli/lantu.js notifications --read --ids ntf_xxx,ntf_yyy
node cli/lantu.js project-members --project <pid>
```

Write commands exit non-zero and print the server error to stderr on failure; the secrets printed by `tokens create` and `project-tokens create` appear once, so store them in a secret manager immediately.

## 5. v1 API

Every request includes:

```http
Authorization: Bearer ytk_xxx
```

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/token` | Current token metadata; a project token includes its project |
| GET / POST | `/api/v1/tokens` | Account-level tokens: list; create (account-level token with manage scope, never with more scopes than the current one) |
| DELETE | `/api/v1/tokens/:tokenId` | Revoke an account-level token (manage scope) |
| GET / POST | `/api/v1/projects` | Project token: its project; account-level token: accessible project list (optional `limit`/`offset` paging); POST creates a project (account-level token with manage scope) |
| GET / PATCH / DELETE | `/api/v1/projects/:id` | Project details; change name, folder, category, cover, comment approval or canvas (manage scope); move to the trash (manage scope, restorable for 30 days) |
| POST | `/api/v1/projects/:id/copy` | Copy a project as a template (requires write scope) |
| GET / POST | `/api/v1/projects/:id/members` | Project members, roles and your own permissions / add a project member (manage scope) |
| POST | `/api/v1/projects/:id/members/batch`, `…/members/remove` | Add / remove several project members (manage scope) |
| PATCH / DELETE | `/api/v1/projects/:id/members/:userId` | Change a role (manage scope) / remove a member (manage for others, write or manage to leave; the creator cannot be removed) |
| PUT / DELETE | `/api/v1/projects/:id/star` | Star / unstar |
| GET / POST | `/api/v1/folders` | The team's folders with project counts / create a folder (account-level token with write scope) |
| PATCH / DELETE | `/api/v1/folders/:folderId` | Rename, move / delete a folder (account-level token with write scope) |
| GET | `/api/v1/trash` | The trash (account-level token) |
| POST | `/api/v1/trash/:id/restore` | Restore a project (account-level token with manage scope) |
| DELETE | `/api/v1/trash/:id` | Remove for good (account-level token with manage scope; cannot be undone) |
| GET | `/api/v1/search?q=` | Project names and designs by name, board, layer, text and colour; a project token searches its project, an account-level token all of them |
| GET | `/api/v1/resources` | Team resources: colours, fonts, corner radii, shadows (account-level token) |
| GET | `/api/v1/resources/export` | Export design tokens (`format=dtcg|css|tailwind|tailwind4|json`, optional `prefix`; `download=1` returns the file directly; account-level token) |
| GET | `/api/v1/projects/:id/design-tokens/export` | Project-scoped design token export (project tokens work; applies project aliases, optional `prefix`, `format=dtcg|css|tailwind|tailwind4|json`; `download=1` returns the file directly) |
| POST | `/api/v1/projects/:id/design-tokens/drift` | Token drift check: submit a repository token file `{ format, content, prefix? }`, compare with current tokens and project aliases, get added/removed/changed tokens and the fresh export |
| GET | `/api/v1/projects/:id/design-tokens/aliases` | Project token aliases and current token inventory with `tokenKey` values |
| PUT | `/api/v1/projects/:id/design-tokens/aliases` | Create or remove project token aliases (write scope): `{ aliases: { tokenKey: "alias" \| null } }` |
| GET | `/api/v1/components` | Component library: candidates (with ignored / confirmed), team groups, stats and projects (account-level token; `teamId` filters the team, `q` filters by name or key, `limit`/`offset` page, default 50, maximum 200, with `total` and `hasMore`) |
| GET | `/api/v1/components/preview/:key` | Real pixel preview of a candidate as PNG; `as=base64` returns JSON |
| POST | `/api/v1/components/feedback` | Ignore / restore a candidate in your own view (write scope) |
| POST | `/api/v1/components/confirm` | Confirm / unconfirm a candidate into the team library (write scope; team role applies) |
| POST / DELETE | `/api/v1/components/groups`, `/api/v1/components/groups/:key` | Create / split a component group (write scope) |
| POST | `/api/v1/components/groups/suggested` | Save same-name, same-size suggestions as team groups (write scope) |
| GET | `/api/v1/components/code-maps` | Component-to-code maps (account-level token); `q` filters by component name or structure hash, `limit`/`offset` page, default 50, maximum 200, with `total` and `hasMore` |
| GET | `/api/v1/components/usage` | Component coverage: confirmed components, usage sources and groups, mapped/unmapped, occurrence-weighted coverage and orphan code maps; filter with `projectId` / `designId` (account-level token) |
| GET | `/api/v1/components/code-maps/export` | Export Code Connect files and the map list as a ZIP |
| PUT / DELETE | `/api/v1/components/code-maps/:structureHash` | Create or update / delete a component code map (write scope) |
| POST | `/api/v1/components/code-maps/import` | Parse Code Connect files without saving (write scope) |
| GET | `/api/v1/notifications` | The account's notifications and unread count (account-level token) |
| POST | `/api/v1/notifications/read` | Mark notifications read, optionally only `ids` (account-level token with write scope) |
| GET / POST | `/api/v1/teams` | Teams the account belongs to with roles / create a team (account-level token with team scope) |
| GET / PATCH | `/api/v1/teams/:teamId` | Team details / change name and join approval, or transfer ownership with `ownerId` (team scope) |
| GET / POST | `/api/v1/teams/:teamId/members` | Team members / invite or add a member (write needs team scope) |
| PATCH / DELETE | `/api/v1/teams/:teamId/members/:userId` | Change a member's role / remove a member (team scope; bounded by the caller's role) |
| PUT | `/api/v1/teams/:teamId/members/:userId/groups` | Set a member's user groups (team scope) |
| GET / POST | `/api/v1/teams/:teamId/groups` | Groups with member counts / create a group (write needs team scope) |
| PATCH / DELETE | `/api/v1/teams/:teamId/groups/:groupId` | Rename / delete a group (team scope) |
| GET | `/api/v1/teams/:teamId/invites` | Pending member invitations (needs team scope and admin) |
| DELETE | `/api/v1/teams/:teamId/invites/:inviteId` | Cancel an invitation (team scope) |
| GET / POST | `/api/v1/teams/:teamId/join-links` | Join links (read needs team scope and admin) / create a join link (write needs team scope) |
| DELETE | `/api/v1/teams/:teamId/join-links/:linkId` | Revoke a join link (team scope) |
| GET / POST | `/api/v1/join/:token` | Preview a join link (public) / accept it (account-level token with team scope) |
| POST | `/api/v1/teams/:teamId/join` | Join a team directly or ask to join (account-level token with team scope) |
| GET | `/api/v1/teams/:teamId/requests` | Join requests, `status=pending` by default (needs team scope and admin) |
| POST | `/api/v1/teams/:teamId/requests/:requestId/approve`, `.../reject` | Approve / reject a join request (team scope) |
| GET | `/api/v1/teams/:teamId/access` | Project access matrix (needs team scope and admin) |
| GET | `/api/v1/teams/:teamId/audit` | Team-wide cross-project audit, filterable by `actor`, `kind`, `project`, `from`, `to` and paging (needs team scope and admin) |
| GET | `/api/v1/projects/:id/designs` | Design list |
| POST | `/api/v1/projects/:id/designs` | Import/overwrite a design (requires write permission) |
| GET / DELETE | `/api/v1/projects/:id/designs/:designId` | Full design JSON / delete a design (write scope, with its versions) |
| GET | `/api/v1/projects/:id/designs/:designId/context` | Compact agent design context (`maxTokens`, `resources`, `boardIndex`) |
| GET | `/api/v1/projects/:id/designs/:designId/changes` | Semantic design diff (`from`, `to`, `limit`) |
| GET | `/api/v1/projects/:id/designs/:designId/render` | Render a board to PNG; pass `layerIndex` or `x,y,w,h` to crop a layer/region (`scale`, `padding` optional); `as=base64` returns JSON with `crop` and `layer` |
| GET | `/api/v1/projects/:id/designs/:designId/qa` | Rule-based design QA: contrast, touch targets, text overflow, token/style consistency; filters `boardIndex`, `category`, `severity`, `minTouchSize`; `format=json\|markdown\|csv`, `download=1` |
| POST | `/api/v1/projects/:id/designs/:designId/verify` | Compare an implementation screenshot with a board and save the record and highlighted diff (returns mismatch ratio, regions, aspect-ratio check, layer-level `diffLayers` and crop boxes) |
| GET | `/api/v1/projects/:id/designs/:designId/verifications` | Implementation verification history (newest first, filterable by `boardIndex`, paged with `limit`/`offset`) |
| GET | `/api/v1/projects/:id/verifications/:verificationId` | One verification record, result and image paths |
| GET | `/api/v1/projects/:id/verifications/:verificationId/images/:kind` | Verification image: `baseline`, `screenshot` or `diff`; `as=base64` returns JSON (up to 8 MB); `x,y,w,h` (optional `scale`) returns a cropped region |
| GET | `/api/v1/projects/:id/audit` | Project audit (needs manage scope and a project manager role), filterable by `actor`, `kind`, `from`, `to` and paging |
| GET | `/api/v1/projects/:id/designs/:designId/delivery` | Delivery annotation JSON, including `checklist` (gaps in colors/fonts/slices/annotations) |
| GET | `/api/v1/projects/:id/designs/:designId/package` | Delivery ZIP (including `checklist.json`), with optional `files=1` / `assets=1` |
| POST | `/api/v1/projects/:id/designs/:designId/slices` | Create a slice job (`mode=marked` uses marked slices; `manual`/`auto`/`board` are also available) |
| GET | `/api/v1/slice-jobs/:jobId` | Query a slice job and its manifest |
| GET | `/api/v1/slice-jobs/:jobId/download` | Slice ZIP (requires download permission); `as=base64` returns JSON up to 8 MB |
| GET | `/api/v1/slice-jobs/:jobId/slices/:sliceId?scale=2` | Single PNG (requires download permission); `as=base64` returns JSON up to 8 MB |
| GET | `/api/v1/projects/:id/slice-cache` | Slice cache usage |
| GET / POST | `/api/v1/projects/:id/comments` | List comments / create a comment (POST requires write permission) |
| GET / POST | `/api/v1/projects/:id/files` | Original file list / upload a file (POST requires write permission; raw bytes or JSON `contentBase64` / `url`) |
| GET / DELETE | `/api/v1/projects/:id/files/:fileId` | File record / delete a file (DELETE requires manage permission) |
| GET | `/api/v1/projects/:id/files/:fileId/content` | Download an original file (requires download permission; `as=base64` returns JSON up to 8 MB) |
| DELETE | `/api/v1/projects/:id/webhook/deliveries` | Clear webhook delivery history (manage scope) |
| POST | `/api/v1/projects/:id/webhook/deliveries/:deliveryId/resend` | Resend a stored webhook delivery (manage scope) |

These are the usual routes; every route and parameter is in `/api/v1/openapi.json` on the server.

## 6. CI example

```bash
LANTU_BASE=https://design.example.com \
LANTU_TOKEN=$LANTU_TOKEN \
LANTU_PROJECT=$PROJECT_ID \
node cli/lantu.js pull --out design-export --files

# subsequent builds can read design-export/designs/*.json directly
```

Reverse import (token needs "allow write"):

```bash
node cli/lantu.js import --project $PROJECT_ID --dir ./design-export/designs
```

If a token is invalid, expired, or revoked, the API returns 401 and the CLI exits with a non-zero status.

## 7. Slicing

Slicing supports two modes: cropping the artboard plate (Lanhu originals / Figma previews / bitmap imports) and headless redraw:

```bash
node cli/lantu.js slices --project <pid> --design <designId> \
  --board 0 --scales 1,2 --out ./slices
```

- `--mode auto` (default): find layers with `kind=image` or image fills, up to 50; if none are found, fall back to the whole board;
- `--mode board`: the entire artboard;
- `--mode manual`: use repeatable `--box name:x,y,w,h`, up to 200;
- `--render auto` (default): crop the plate when available, otherwise use headless rendering;
- `--render plate`: plate cropping only;
- `--render full`: force Chrome/Edge redraw, suitable for pure-vector artboards;
- `--scales 1,2,3`: up to 4 scales, range 1–4;
- `--timeout 180`: seconds the CLI waits for a job; after timeout the job continues in the background;
- Plate mode still outputs slices above the source image's true scale, but marks them `"upscaled": true` in the manifest;
- Slice quality cannot exceed the plate image itself; Lanhu plates are q90 previews saved at import time — pixel dimensions are correct but they are not lossless originals;
- For pure-vector artboards with no plate image, use `--render full`; if the server has no usable browser it returns `501 renderer_unavailable`.
- The production image does not include Chromium by default; to use `--render full`, rebuild with `WITH_CHROMIUM=1` (see `deploy/README.en.md`).

ZIP layout:

```text
manifest.json
slices/
  cover@1x.png
  cover@2x.png
```

The slice cache defaults to 4 GB and can be changed with `SLICE_CACHE_BYTES`; a second request for the same design, box, and scale hits the cache directly.

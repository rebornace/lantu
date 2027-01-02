[简体中文](MCP.md) | English

# MCP

Lantu provides an MCP interface so MCP-capable agents such as Claude Desktop, Claude Code, Cursor, Codex, and Copilot can read projects, designs, delivery checks, comments, and components, create, change, copy and delete projects, and manage team members, groups, invitations and join requests; write tools require an API token with the matching permission.

Lantu itself does not call a model or need a model API key; the model and subscription come from the user's own agent.

## Local stdio

1. Create an API token in Lantu: for one project only, under **Project settings → Developer**; to work across projects (creating projects, folders, the trash, search) or manage teams (members, groups, join links, join requests, audit), an account-level token under the avatar menu → **Account tokens** with **Team management** (`team` scope) checked.
2. Set environment variables, or run `node cli/lantu.js login --base ... --token ...` first:

```bash
export LANTU_BASE=https://design.example.com
export LANTU_TOKEN=ytk_xxx
export LANTU_PROJECT=<optional project id>
```

3. Start it:

```bash
node mcp/server.js
# or
npm run mcp
```

Configure it in an MCP client that supports stdio, for example:

```json
{
  "mcpServers": {
    "lantu": {
      "command": "node",
      "args": ["/path/to/lantu/mcp/server.js"],
      "env": {
        "LANTU_BASE": "https://design.example.com",
        "LANTU_TOKEN": "ytk_xxx"
      }
    }
  }
}
```

Configuration file locations differ by client; follow the MCP instructions for your client.

## Remote `/mcp`

The server exposes `POST /mcp` (Streamable HTTP) inside the existing Fastify app:

```text
https://your-domain/mcp
Authorization: Bearer ytk_xxx
```

- Reuses Access Tokens, project scoping, permissions, and audit; project API tokens remain project-isolated;
- No extra container or separate MCP service;
- Supports OAuth 2.1 (dynamic client registration + PKCE) as well as Bearer auth with `ytk_...` access tokens;
- OAuth clients open the Lantu login/consent page and grant the scopes requested by the client; this issues a user-level OAuth access token that can access projects the user has permission for;
- Supported scopes: `read`, `download`, `write`, `manage`, `team`; `read` is always included;
- Tokens are stored only as hashes and can be revoked from project/account settings;
- Metadata endpoints: `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`;
- `GET /mcp` returns 405, `DELETE /mcp` returns 204.

In a Claude / ChatGPT custom connector, enter `https://your-domain/mcp` and follow the login and consent prompts; clients without OAuth support can use `Authorization: Bearer ytk_...` directly.

Each self-hosted instance serves its own `/mcp`; design data does not need to go through an official hosted Lantu MCP service.

## Prompts (task templates)

MCP also exposes four task prompts (`prompts/list` / `prompts/get`) that clients can show as runnable templates; a prompt is text only and never calls a model:

| Prompt | Arguments | Purpose |
| --- | --- | --- |
| `review_design_changes` | `projectId`, `designId`, `from`, `to` (optional) | Read the semantic diff and context, review by board and comment when asked |
| `implement_design` | `designId` (required), `projectId`, `boardIndex`, `target` | Read context/tokens, run design QA, implement code, then localize diffs and verify pixels with `compare_screenshot` |
| `sync_design_tokens` | `projectId`, `format`, `prefix`, `fileContent` (optional) | Export tokens, check drift and update the repository file |
| `triage_comments` | `projectId`, `status`, `designId` (optional) | Group comments by design/board and resolve or approve after confirmation |

See [AGENT.en.md](AGENT.en.md) for full workflow steps, acceptance checks and operating boundaries.

## Tools

| Tool | Permission | Purpose |
| --- | --- | --- |
| `list_projects` | read | List projects visible to the token; paged (default 100, maximum 500) with `total` and `hasMore` |
| `get_project` | read | Basic project information |
| `get_project_overview` | read | Project overview: designs, recent comments, component and file counts |
| `create_project` | manage | Create a project; needs an account-level token |
| `update_project` | manage | Change a project's name, folder, category, cover, comment approval and canvas groups |
| `delete_project` | manage | Move a project to the trash, where it can be restored for 30 days |
| `get_project_audit` | manage | Project audit: who opened, downloaded, shared or changed it; needs `manage` scope and a project manager role (team admin, project manager or creator), filterable by `actor`, `kind`, time and paging |
| `copy_project` | write | Copy a project as a template: its designs and, by default, the original files; comments, versions, shares, tokens and webhooks stay behind |
| `star_project` / `unstar_project` | read | Add a project to, or remove it from, the token owner's favourites |
| `list_project_members` | read | Project members and roles, plus the token owner's role and whether they can manage the project |
| `add_project_member` | manage | Add a team member to a project by user id or account (manager / editor / viewer); they must be in the team already |
| `add_project_members` | manage | Add several project members at once; the creator and non-team-members are skipped |
| `update_project_member_role` | manage | Change a project member's role; the creator must stay manager |
| `remove_project_member` | manage / write | Remove a project member; removing someone else takes manage and leaving yourself takes write or manage; the creator cannot be removed |
| `remove_project_members` | manage | Remove several project members at once; the creator and non-members are skipped |
| `list_folders` | read | The team's folders, each with how many projects sit in it (needs an account-level token) |
| `create_folder` | write | Make a folder, at the top level or inside another (needs an account-level token) |
| `update_folder` | write | Rename or move a folder (needs an account-level token) |
| `delete_folder` | write | Delete a folder; the projects and folders in it move up one level, no project is deleted (needs an account-level token) |
| `list_trash` | read | Removed projects, who removed them and how many days are left (needs an account-level token) |
| `restore_project` | manage | Bring a project back from the trash (needs an account-level token) |
| `purge_project` | manage | Remove a project from the trash for good, with its files; cannot be undone (needs an account-level token) |
| `search` | read | Project names and designs by name, board, layer, text and colour; a project token searches its project, an account-level token every project it can reach |
| `get_resources` | read | Team resources: real colours, fonts, corner radii and shadows across projects, with their sources (needs an account-level token) |
| `list_component_library` | read | Component candidates mined from accessible designs (with ignored and confirmed flags), team groups, stats and projects; paged (default 50, maximum 200), filter with `q` on name or key, with `total` and `hasMore` (needs an account-level token) |
| `get_component_preview` | read | A real pixel preview of a component candidate as PNG base64 with its mime type |
| `ignore_component` / `unignore_component` | write | Hide or restore a candidate in the token owner's own library view; the team library is not changed |
| `confirm_component` / `unconfirm_component` | write | Confirm or unconfirm a candidate into the team library; viewers and non-members cannot curate |
| `create_component_group` | write | Merge up to 50 candidates into one team group (candidates already grouped absorb their existing groups) |
| `suggest_component_groups` | write | Save same-name, same-size suggestions as team groups; scan the library first |
| `delete_component_group` | write | Split (delete) a team group; the candidates stay |
| `list_component_code_maps` | read | Component-to-code maps with targets, props and generated Code Connect files; paged (default 50, maximum 200) with `q` on component name or structure hash, `total` and `hasMore` (needs an account-level token) |
| `save_component_code_map` | write | Create or update a component code map; React / Vue Code Connect files are generated unless overridden with `codeConnect` |
| `delete_component_code_map` | write | Delete a component code map |
| `import_code_connect` | write (parse only) | Parse Code Connect files (up to 20) without saving; save with `save_component_code_map` |
| `list_notifications` | read | The account's most recent notifications, newest first, with the unread count (needs an account-level token) |
| `mark_notifications_read` | write | Mark the given notifications read, or all of them when no `ids` are given (needs an account-level token) |
| `list_teams` | read | The teams the account belongs to, with its role in each (needs an account-level token) |
| `create_team` | team | Create a team; the account becomes its owner (needs an account-level token) |
| `get_team` | read | Team details: name, owner, join approval, seat limit and the caller's role |
| `update_team` | team | Change a team's name or join approval setting (admin or higher) |
| `transfer_team_owner` | team | Transfer team ownership (current owner only) |
| `list_team_members` | read | Team members with role, last seen time and user groups |
| `invite_team_member` | team | Invite a member: an existing account joins at once, an unknown one gets a pending invitation (admin or higher) |
| `update_team_member_role` | team | Change a member's role (admin / member / viewer); only members below the caller can be changed |
| `remove_team_member` | team | Remove a member; the last owner cannot be removed and only members below the caller can be removed |
| `set_team_member_groups` | team | Replace the whole list of groups a member belongs to (admin or higher) |
| `list_team_groups` | read | Team groups with member counts |
| `create_team_group` | team | Create a user group (admin or higher) |
| `rename_team_group` | team | Rename a user group (admin or higher) |
| `delete_team_group` | team | Delete a user group (admin or higher) |
| `list_team_invites` | team | Pending member invitations (needs team scope and admin or higher) |
| `cancel_team_invite` | team | Cancel a member invitation (admin or higher) |
| `list_team_join_links` | team | Team join links and whether they are active (needs team scope and admin or higher) |
| `create_team_join_link` | team | Create a join link (viewer / member role, 7 days by default; admin or higher) |
| `revoke_team_join_link` | team | Revoke a join link (admin or higher) |
| `preview_join_link` | read | Preview the team, role, approval requirement and expiry of a join link (public) |
| `accept_join_link` | team | Join a team through a join link or ask to join (needs an account-level token) |
| `join_team` | team | Join a team directly or ask to join (needs an account-level token) |
| `list_team_join_requests` | team | Join requests, pending by default (needs team scope and admin or higher) |
| `approve_team_join_request` | team | Approve a join request; the person becomes a member (admin or higher) |
| `reject_team_join_request` | team | Reject a join request (admin or higher) |
| `get_team_access` | team | Project access matrix: team members and their roles in each project (needs team scope and admin or higher) |
| `get_team_audit` | team | Team-wide cross-project audit, filterable by actor, kind, project, time and paging (needs team scope and admin or higher) |
| `list_designs` | read | Design list |
| `get_design_summary` | read | Design summary: boards, delivery checklist, comment and component counts |
| `get_design` | read | Full design JSON (may be large) |
| `get_delivery` | read | Full delivery data (may be large) |
| `get_design_context` | read | A compact, budgeted brief of one design for an agent: boards, text styles, real tokens, comments and prototype; returns `estimatedTokens`, `truncated` and full counts |
| `get_design_changes` | read | Semantic design diff: board metadata, layer field changes, text styles and design token changes; defaults to the latest archived version versus the current design |
| `check_design_qa` | read | Deterministic design QA: WCAG AA text contrast, touch target size (below 24px error, below 44px warning, configurable `minTouchSize`), estimated text overflow and near-duplicate colours/font sizes/radii; returns layer-level issues grouped by board with boxes, measurements and suggestions, filterable by `boardIndex`/`category`/`severity`, with `format=json\|markdown\|csv` export |
| `render_design` | read | Render a design board to PNG (up to 8 MB, with `contentPath` and dimensions); works from the preview image without Chromium |
| `render_region` | read | Crop one design board to a layer (`layerIndex`) or pixel region (`x,y,w,h`), with `scale` 0.25–4 and `padding` 0–64; returns PNG base64, output/source dimensions, crop box and layer metadata, useful for inspecting a `diffLayers.crop` box or QA issue locally |
| `compare_screenshot` | read | Implementation verification: compare an implementation screenshot (base64 or URL, up to 8 MB) with a board, save the baseline, screenshot, highlighted diff image and history record, and return mismatch ratio, difference box, busiest regions, `diffLayers` attributed to the most specific design layer (layer path/component, crop box, expected style, token hints), `unmatchedDiffPixels` and aspect-ratio match; accepts optional `commit`, `branch` and `label`; `ok` requires both the threshold and aspect ratio to pass |
| `list_verifications` | read | List a design's verification history newest first, filterable by board and paged, with results, commit metadata and image paths |
| `get_verification` | read | Read one saved verification record, result and image paths |
| `get_verification_image` | read | Read one verification image (`baseline`, `screenshot` or `diff`) as base64 PNG, up to 8 MB; optional `x,y,w,h` (and `scale`) returns only that cropped region with crop metadata |
| `export_design_tokens` | read | Export real design tokens as DTCG / CSS variables / Tailwind v3 / Tailwind v4 `@theme` / JSON, returning file name, MIME type and content; with `projectId` it exports only that project, applies project aliases and project tokens work, without it an account-level token is needed; `prefix` prepends a common prefix to every name |
| `list_token_aliases` | read | List a project's token aliases and current token inventory with canonical `tokenKey` values |
| `set_token_aliases` | write | Create or remove project token aliases: `aliases` maps `tokenKey` to a lowercase alias, or `null`/empty string to remove; aliases are unique per project and cannot collide with generated numbered names |
| `check_token_drift` | read | Token drift check: parse a repository token file (`dtcg` / `css` / `tailwind` / `tailwind4` / `json`) and compare it with the project's current real tokens (including project aliases and optional `prefix`), returning added, removed and changed tokens plus the fresh export |
| `get_component_usage` | read | Component library coverage: confirmed components with usage sources and groups, mapped/unmapped counts, occurrence-weighted coverage and orphan code maps; scope it with `projectId` / `designId` (needs an account-level token) |
| `list_comments` | read | Project comments: all of them, or only those with a status (open / resolved / approved) or on one design; at most the newest N |
| `get_components` | read | Confirmed component list |
| `list_files` | read | Original file list |
| `get_file` | read | One original file's record: name, size, hash, kind, meta and contentPath |
| `upload_file` | write | Upload an original file from base64 bytes or an http/https URL the server fetches itself; identical content is kept once per project |
| `download_file` | download | Read a file's bytes as base64, up to 8 MB; for larger files fetch `contentPath` with a Bearer token |
| `delete_file` | manage | Remove a file from a project; stored bytes go when no other file uses them |
| `get_slice_job` | read | Slice job status and manifest |
| `get_slice_cache` | read | Slice cache usage for the project (file count, bytes and limit) |
| `download_slices` | download | Read a finished slice job's ZIP as base64 up to 8 MB; larger archives come with a `contentPath` to fetch with a Bearer token |
| `download_slice` | download | Read one PNG slice as base64 up to 8 MB; larger files use the `contentPath` |
| `list_design_versions` | read | Archived design versions |
| `get_design_version` | read | Read one archived version |
| `restore_design_version` | write | Restore an archived version (current version is archived first) |
| `get_share` | manage | View project share settings |
| `save_share` | manage | Create or update the project share link |
| `delete_share` | manage | Delete the project share link |
| `list_account_tokens` | read | The account's tokens: personal ones and those given to OAuth clients (needs an account-level token) |
| `create_account_token` | manage | Make an account-level token; it can only be given the scopes this token has (needs an account-level token) |
| `revoke_account_token` | manage | Revoke an account-level token (needs an account-level token) |
| `list_tokens` | manage | List project API tokens |
| `create_token` | manage | Create a project API token |
| `revoke_token` | manage | Revoke a project API token |
| `get_webhook` | manage | View the project webhook |
| `save_webhook` | manage | Create or update the project webhook |
| `delete_webhook` | manage | Delete the project webhook |
| `list_webhook_deliveries` | manage | List webhook deliveries |
| `resend_webhook_delivery` | manage | Send a stored webhook delivery again |
| `clear_webhook_deliveries` | manage | Clear the project's webhook delivery history |
| `test_webhook` | manage | Send a webhook test |
| `import_design` | write | Import or replace a design JSON (previous versions are archived) |
| `delete_design` | write | Delete a design and its archived versions |
| `create_slice_job` | read/download | Create a slice job; downloading results also needs download permission |
| `create_comment` | write | Create a project or design comment; can mention members and name a reviewer. The others in the project are told of it as of a comment made in the page |
| `get_comment` | read | Read one comment: words, status, reviewer, author and time |
| `update_comment` | write | Change the words of a comment of the token's owner |
| `resolve_comment` | write | Mark a comment as resolved |
| `reopen_comment` | write | Reopen a comment that was resolved or approved |
| `approve_comment` | write | Approve a comment: only its named reviewer or a project manager can, and only where comment approval is on |
| `assign_reviewer` | write | Name or clear the reviewer of a comment (comment approval has to be on) |

Prefer `get_project_overview` or `get_design_summary` first, then call `get_design` or `get_delivery` when layer details are needed. Write tools require the `write` scope, and management operations require `manage`/`team`; effective permissions are also bounded by the token owner's project/team roles.

A project usually starts like this: `create_project` makes it (in a folder from `create_folder`, if wanted), `import_design` brings designs in, and `copy_project` starts a new one from it as a template; `search` finds things. `delete_project` only moves it to the trash: `list_trash` shows it, `restore_project` brings it back, and only `purge_project` removes it for good — as time does after 30 days.

A project member's role (manager / editor / viewer) decides only what they may do inside that project; team owners and admins can always manage it, and its creator always stays manager. Project members run through the same service as the page: listing takes read access, adding, changing or removing members takes the `manage` scope, and leaving a project yourself takes `write` or `manage`.

Account-level token: one that stands for an account rather than for one project, which is what an OAuth login issues; it can also be made under the avatar menu → **Account tokens**, or with `create_account_token` from an account-level token with manage scope (never with more scopes than the one that made it). What does not belong to a single project, such as making one or managing a team, takes that token; with it `list_projects` shows every project the account can open.

Component library tools need an account-level token: reads only need `read`, and changes (feedback, confirmation, groups, code maps and import parsing) also need the `write` scope. `list_component_library` returns 50 candidates per page by default (maximum 200); use `limit` and `offset` to page, `q` to filter by name or key, and the response's `total` and `hasMore` to see what remains. Confirming, grouping and code maps in a team's shared library still require the caller to be a member or higher of that team; viewers can read and keep their own ignore list but cannot change the shared library. `get_component_preview` returns PNG as base64; the Code Connect ZIP is downloaded in the page or from `GET /api/v1/components/code-maps/export`.

Team tools all need an account-level token. Ordinary reads (team list, details, members and groups) only need the `read` scope every token carries; management reads (invitations, join links, join requests, access matrix, team audit) and every change (making a team, settings, members and groups, invitations and join links, deciding join requests, transferring ownership) also need the `team` scope. Even then, what the token may do is bounded by the account's current role in the team: only the owner can transfer ownership or remove an owner other than the last one, admins manage only members below them, and members and viewers only read. A project token calling a team route gets 403.

The usual life of a comment: `list_comments` with `status: "open"` to find what waits, `resolve_comment` once it is dealt with; where a review is wanted, `assign_reviewer` names who is to approve and that person calls `approve_comment`. There is no tool to delete a comment, as in the page.

When a tool fails, the first text block is the error message and the second is JSON with `error`, `code` and `status` (for example `forbidden`, `not_found`, `project_token`, `bad_role`), so an agent can tell a missing permission from bad arguments or a missing target.

### Suggested agent workflow

- Start with `get_design_context` (with a `maxTokens` budget) for a compact brief; call `get_design` / `get_delivery` only when specific details are needed.
- After a design changes, read only the semantic delta with `get_design_changes` (text, colours, layers, tokens) instead of reloading the whole payload.
- Before implementing, call `check_design_qa` for contrast, touch-target, text-overflow and style consistency issues; use `render_region` to inspect a layer or pixel region locally.
- To verify an implementation, call `render_design` for the baseline and `compare_screenshot` with the implementation screenshot; it saves history and localizes mismatches with `diffLayers` (layer name, expected style, token hints and `crop` box). Inspect crops with `render_region` or `get_verification_image`, iterate, and review past runs with `list_verifications`. CI can call `POST /api/v1/projects/:id/designs/:designId/verify` directly and use `ci/verify-implementation.yml` to comment on pull requests.
- For design-system sync, manage project aliases with `list_token_aliases` / `set_token_aliases`, export tokens with `export_design_tokens` (DTCG / CSS / Tailwind v3/v4 / JSON, optional `prefix`), compare a repository file with `check_token_drift`, and check scoped coverage with `get_component_usage`; see `ci/token-drift.yml` for the automatic PR example and `examples/` for frontend integration examples.

## Security notes

- MCP tools use only Access Tokens; they never read the Lanhu cookie or Figma token. External imports from Lanhu and Figma stay in the page (their credentials never pass through MCP); once imported, use `import_design` or the other tools to manage designs.
- The Lantu server does not call a model, but tool results (design data, comments, delivery data) enter the context of the agent/model chosen by the user.
- Do not upload sensitive designs to a public demo; use HTTPS for remote `/mcp` and keep the token safe.
- Read tools do not modify data; write tools require the `write` scope (team changes require `team`), management reads are bound by their scopes too (project audit needs `manage`; team management reads need `team`), and calls are recorded in existing audit/events.
- Tokens can be viewed and revoked in project or account settings.

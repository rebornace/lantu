[简体中文](CHANGELOG.md) | English

# Changelog

## 1.0.0 (unreleased)

The first public release is still being prepared. Main capabilities:

- Browser-local mode and an optional server (Fastify + SQLite + local disk or S3-compatible storage).
- Import Sketch, PSD, Figma, SVG, images, and Lanhu projects; annotate, comment, approve, version, share, slice, check delivery readiness, and export code.
- Team and project permissions, real-time notifications, API tokens, CLI, MCP (local stdio and remote `/mcp`, with OAuth 2.1 / Bearer and permission-gated write tools), webhooks, Figma / Adobe XD plugins, and CI examples.
- Docker Compose + Caddy deployment, backup/restore, weekly data reset, health checks, and Prometheus metrics.
- Unified Access Token model: project PATs and user-level OAuth tokens share `access_tokens` and are controlled by `read` / `download` / `write` / `manage` / `team` scopes; tokens are stored only as hashes.
- The whole life of a comment through the v1 API and MCP: filtered by status and design, read, edited, replied to, resolved, reopened, given a reviewer, approved. The page, the API and MCP run the same code for a comment, so one written by an agent reaches the project and its webhooks like one written in the page. `list_comments` now returns the newest N with `limit` (it returned the oldest).
- The whole life of a project through the v1 API and MCP: created; changed in name, folder, category, cover, comment approval and canvas groups; copied as a template; starred; moved to the trash. Making, changing, copying and removing a project is one service shared by the page, the API and MCP. What does not belong to a single project, such as making one, takes an account-level token.
- Account-level tokens: made under the avatar menu → **Account tokens**, they stand for an account rather than for one project, for agents and CLIs that work across projects (creating projects, folders, the trash, search). A token made through the API, of a project or of an account, never has more scopes than the one that made it; account-level tokens can also be listed, made and revoked through the v1 API and MCP. Issuing and revoking tokens is one service now.
- Folders, the trash, search and team resources are in the v1 API and in MCP: create, rename, move and delete folders (deleting a folder deletes no project); list the trash, restore a project, remove one for good; search across projects (a project token searches its own project); read team resources. The page's routes for the same things now run on the same services, with no change in behaviour.
- Original files are in the v1 API and in MCP: list, read one record, upload (a raw byte stream, JSON `contentBase64`, or a URL for the server to fetch — private targets still governed by `WEBHOOK_ALLOW_PRIVATE`), download (streamed, or `as=base64` for agents up to 8 MB) and delete. Storage, deduplication and deletion run through one service shared by page uploads, the API and MCP.
- Notifications are in the v1 API and MCP: `GET /api/v1/notifications`, `POST /api/v1/notifications/read` and the `list_notifications` / `mark_notifications_read` tools let an agent read the token owner's inbox and mark it read; reading needs an account-level token and marking read also needs the `write` scope.
- Team management is in the shared service layer, the v1 API and MCP: creating and changing a team, transferring ownership, members and roles, user groups, member invitations, join links with public preview/accept, join requests and decisions, the project access matrix and team audit are available through `/api/v1/teams...` and 27 team MCP tools. Reads use an account-level token's `read`; every change needs the `team` scope and is still bounded by the caller's current team role (admins manage only members below them, and the last owner cannot be removed). The page's existing routes and the registration-via-invite flow keep their responses and wording unchanged.
- Backups are unencrypted by default and should be kept somewhere with controlled access.

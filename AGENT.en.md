[简体中文](AGENT.md) | English

# Agent workflows

Lantu itself does not call a model. It exposes designs, comments, delivery checks, tokens and visual verification to the user's own agent (Claude Code, Cursor, Codex, Copilot, etc.) through [MCP](MCP.md). This guide is task-oriented: it tells the agent what to read, which tools to call, and when a task is actually done.

## Setup

- Connect through local stdio or remote `/mcp` as described in [MCP.en.md](MCP.en.md).
- Read-only review works with `read` (a project token is enough). Creating or editing comments needs `write`; managing projects/tokens needs `manage`; team management needs an account-level token with `team`. Grant the least scope needed.
- Remote `/mcp` must use HTTPS on the public internet; keep the token in the agent's environment/config, never in a repository.
- External Lanhu/Figma imports stay in the page; cookies and Figma tokens never pass through MCP. Import in the page first, then read the result with MCP.

## Task prompts

Both remote `/mcp` and `mcp/server.js` implement MCP `prompts/list` and `prompts/get`, so clients can show reusable tasks:

| Prompt | Purpose | Arguments |
| --- | --- | --- |
| `review_design_changes` | Review semantic changes and leave focused comments | `projectId`, `designId`, `from`, `to` (all optional) |
| `implement_design` | Implement a design, run QA first, then verify with localized pixel diffs | `designId` required; optional `projectId`, `boardIndex`, `target` |
| `sync_design_tokens` | Export tokens, check repository drift, update | optional `projectId`, `format`, `prefix`, `fileContent` |
| `triage_comments` | Group comments by design/board and process them | optional `projectId`, `status`, `designId` |

Prompts are text templates only; they never call a model. The model and subscription come from the user's own agent.

## Recommended workflows

### 1. Design change review

Goal: understand what changed in a new version and leave actionable review notes without duplicating threads.

1. Find the target with `get_project_overview` or `list_projects` / `list_designs`.
2. Call `get_design_changes` for the semantic diff (boards, layers, text styles and token additions/removals/changes).
3. Call `get_design_context` (`resources: "boards,text,tokens,comments"`, start with a small `maxTokens`) for only the affected boards.
4. Call `list_comments` (`status: "open"`) to check existing discussions.
5. Only when the user asks, create comments with `create_comment`; then list again to confirm.

Acceptance: summary grouped by board, quoting real text and tokens; each new comment carries `designId`, `boardIndex` and sensible `x`/`y`; no duplicate comments.

Covered by `review_and_comment` in `test/agent-eval-test.js`.

### 2. Implement a design and verify it visually

Goal: turn a board into code and prove the match with a real screenshot and layer-level localization, not by eye.

1. Call `get_design_context` (`designId` + `boardIndex`); read `get_design` / `get_delivery` only for details still missing.
2. Run `check_design_qa` (optionally with `boardIndex`) for contrast, touch-target, text-overflow and style consistency issues; use `render_region` with `layerIndex` or `x,y,w,h` to inspect a local region.
3. Align tokens with `export_design_tokens` in the repository's format; use `get_resources` for real cross-project colours/fonts.
4. Make the smallest coherent change in the existing code style.
5. Get the baseline with `render_design`; after building/running the implementation, upload a screenshot with `compare_screenshot` (include `commit`, `branch`, `label` for traceability).
6. Iterate using `diffRatio`, difference regions, `diffLayers` (layer name, path/component, expected style, token hints and `crop` box) and the highlighted diff image; inspect baseline crops with `render_region` and saved screenshot/diff crops with `get_verification_image` (`x,y,w,h`); use `list_verifications` for history.
7. Claim a match only when `compare_screenshot.ok === true`; otherwise report the remaining regions and matching layers.

Acceptance: a saved verification record tied to the current commit/branch; implementation screenshot aspect ratio matches the board; remaining mismatch reports cite layers and coordinates from `diffLayers`.

Covered by `visual_verify` in `test/agent-eval-test.js` (including `check_design_qa` and `render_region`). CI can reuse `ci/verify-implementation.yml`.

### 3. Design QA checks and fixes

Goal: find accessibility and style-consistency issues with deterministic rules before handoff or implementation, and point to the exact layer.

1. Call `check_design_qa` (`designId`, optional `boardIndex`, `category`, `severity`, `minTouchSize`) for issues grouped by board; every issue carries an `id`, category, severity, layer index/name/box, measurements and a suggestion. Pass `format: "markdown" | "csv"` for a report file.
2. Contrast follows WCAG AA (4.5:1 body text, 3:1 large text); touch targets below 24px are errors and below 44px warnings; text overflow is an estimate based on font size/line height/wrapping; consistency checks near-duplicate colours, font sizes and radii, naming the project token alias when available.
3. Inspect suspected issues locally with `render_region` (`layerIndex` or `x,y,w,h`) before changing code or raising them with design; not every warning must be fixed.
4. After fixing, call `check_design_qa` again; aim for `ok === true` (no errors) and explain any warnings intentionally kept.

Acceptance: the report cites issue ids, boards, layers and coordinates; after fixes errors are 0 or remaining ones are explicitly explained.

Covered by `test/design-qa-test.js` (rules, filters, exports, CLI and MCP) and `test/design-qa-ui-test.js` (project page QA panel).

### 4. Design token sync and drift repair

Goal: keep the repository token file in sync with the project's real tokens.

1. Call `export_design_tokens` (`format`: `dtcg` / `css` / `tailwind` / `tailwind4` / `json`, optional `prefix`); project aliases apply automatically.
2. Pass the repository file content to `check_token_drift` to get `drifted`, added/removed/changed tokens and the fresh content.
3. After user confirmation, update the repository file and check drift again until clean.
4. To change aliases: inspect canonical keys with `list_token_aliases`, then `set_token_aliases` (needs `write`).

Acceptance: `drifted === false` after the update; report renamed tokens (potentially breaking); state the file path and format clearly.

Covered by `token_sync` in `test/agent-eval-test.js`; automated PR example in `ci/token-drift.yml`.

### 5. Comment triage and approval

1. Read pending comments with `list_comments` (`status: "open"`, optionally filtered by design/status).
2. Add visual context with `get_design_context` (a comment is a coordinate, not a picture).
3. Report blockers, duplicates and questions needing a human decision; do not change statuses without confirmation.
4. After confirmation: `update_comment` edits only the token owner's own comment; `resolve_comment` / `reopen_comment` need `write`; `approve_comment` requires the named reviewer or a project manager in an approval-enabled project.
5. Re-list comments to verify statuses.

Acceptance: every change includes the comment id and new status; reviewer permissions are never bypassed.

Covered by `review_and_comment` in `test/agent-eval-test.js`.

### 6. Team and access review (account-level token)

- Read team state with `list_teams`, `list_team_members`, `list_team_groups`, `get_team_access`, `get_team_audit`; these need an account-level token, management reads/changes also need `team` scope and follow the caller's team role.
- Before changing roles, invitations, join links or join requests, make sure the last owner is not removed and admins do not manage peers/higher roles.
- Use `get_project_audit` for project access audit (`manage` scope and a project manager role).

## Operating principles

- **Read before write**: `get_design_context` / `get_design_changes` / `list_*` first, then write comments, tokens or management changes.
- **Budget first**: start `get_design_context` at 4000 `maxTokens`; fetch more per board instead of dumping a whole design.
- **Verify**: design rules with `check_design_qa`; pixel match with `compare_screenshot` plus `diffLayers` / `render_region`; tokens with `check_token_drift`; comment changes by listing again.
- **Stay in scope**: insufficient tokens return `forbidden` / `project_token` / missing-scope errors; never try another token to bypass them.
- **Confirm destructive actions**: deleting designs, purging projects, clearing webhook deliveries, changing team permissions or testing webhooks should be explained to the user and explicitly confirmed first.
- **No credential leaks**: never write tokens into repositories or logs; never pass Lanhu cookies / Figma tokens through MCP.
- **Never fake results**: report tool errors and failed checks with their codes; never claim a tool ran or verification passed when it did not.

## Agent evaluation

The repository includes a deterministic task evaluation over the real remote `/mcp`, checking tool-call budgets and persisted server results:

```bash
npm run test:agent-eval
```

`test/agent-eval-test.js` creates a temporary project, design versions and token, runs `prompt_workflows`, `review_and_comment`, `token_sync` and `visual_verify` (which also covers `check_design_qa` and `render_region`), and prints each task's checks, tool calls, MCP requests and duration. It calls no model, so it is stable in CI and catches workflow regressions after MCP or v1 API changes. For end-to-end evaluation with a real model, reuse these tasks and acceptance checks with the same budgets.

## Boundaries and limits

- The Lantu server does not call models, manage model keys, or pay for model usage.
- Lanhu/Figma import credentials stay in the page; MCP only reads the imported design.
- Online design editing, CRDT collaboration and multi-tenant billing are out of scope; agent imports use `import_design`, and replaced copies go to version history.
- Webhook tests and outbound URLs still obey `WEBHOOK_ALLOW_PRIVATE` and the SSRF guard.

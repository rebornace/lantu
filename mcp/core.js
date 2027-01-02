/* Shared MCP tool layer for Lantu.

   The same tools are exposed over stdio (mcp/server.js) and over Streamable
   HTTP (POST /mcp on the Lantu server). They call the existing project-scoped
   v1 API, so permissions and token checks stay in one place. */
"use strict";

const pkg = require("../package.json");
const SERVER_VERSION = pkg.version || "1.0.0";

/* Task prompts are templates an MCP client can show as reusable workflows.
   They contain no model call; they tell the user's own agent which tools to
   use and what to check before reporting success. */
const PROMPTS = [
  {
    name: "review_design_changes",
    title: "Review design changes",
    description: "Review a Lantu design's semantic changes and leave focused review comments.",
    arguments: [
      { name: "projectId", description: "Project id; defaults to the token's project.", required: false },
      { name: "designId", description: "Design id; leave out to choose from list_designs.", required: false },
      { name: "from", description: "Older version number or current; default is the latest archived version.", required: false },
      { name: "to", description: "Newer version number or current; default current.", required: false }
    ],
    build(args) {
      return [
        "Review the latest design changes in Lantu as a careful design reviewer.",
        "Project: " + (args.projectId || "the token's project") + ". Design: " + (args.designId || "choose the relevant design") + ".",
        "From: " + (args.from || "latest archived version") + ". To: " + (args.to || "current") + ".",
        "Steps:",
        "1. If projectId or designId is missing, call list_projects / list_designs and choose the relevant targets.",
        "2. Call get_design_changes for the design and inspect the summary and details (boards, layers, text styles, tokens).",
        "3. Call get_design_context with resources \"boards,text,tokens,comments\" and a modest maxTokens budget for the affected board(s).",
        "4. Call list_comments to avoid duplicating existing threads, then summarize the change grouped by board: copy/text, layout/layer changes, colour/token changes, open comments.",
        "5. Do not modify anything unless the user explicitly asks. If asked and the token has write scope, create_comment with a concrete boardIndex, x/y and a short actionable message quoting the exact text/token.",
        "Return a concise summary, risks, affected board names, and any comments you created with their ids."
      ].join("\n");
    }
  },
  {
    name: "implement_design",
    title: "Implement a design and verify it",
    description: "Turn a Lantu design into code, then compare a screenshot against the board and iterate until it matches.",
    arguments: [
      { name: "projectId", description: "Project id; defaults to the token's project.", required: false },
      { name: "designId", description: "Design id from list_designs.", required: true },
      { name: "boardIndex", description: "Artboard index; default 0.", required: false },
      { name: "target", description: "Framework, component path, or implementation notes.", required: false }
    ],
    build(args) {
      return [
        "Implement the requested Lantu design board in the workspace code and verify it visually.",
        "Project: " + (args.projectId || "the token's project") + ". Design: " + args.designId + ". Board index: " + (args.boardIndex === undefined ? "0" : String(args.boardIndex)) + ".",
        args.target ? "Target: " + args.target : "Choose the implementation target from the repository conventions.",
        "Steps:",
        "1. Call get_design_context for the design and boardIndex with resources \"boards,text,tokens,comments\" (start around 4000 tokens; raise it only if needed).",
        "2. Read existing code and tokens first; call get_delivery / get_design for details only where the context is not enough.",
        "3. For design tokens, call export_design_tokens in the repository's format and pair with check_token_drift rather than inventing values.",
        "4. Implement the smallest coherent change in the existing code style. Do not rewrite unrelated files.",
        "5. Run check_design_qa early to catch contrast, touch-target, text-overflow and token/style consistency issues with layers, boxes and concrete suggestions.",
        "6. Render the board with render_design, compare an implementation screenshot with compare_screenshot (include commit/branch/label when available), and inspect diffRatio, boxes, diffLayers and the diff image.",
        "7. Iterate using diffLayers (layer path, expected style, token hints and crop box): inspect the baseline crop with render_region and the saved diff/screenshot crop with get_verification_image, then fix and re-run.",
        "8. Iterate until compare_screenshot reports ok, or report the remaining mismatch with concrete regions and layers. Use list_verifications / get_verification_image to check history when useful.",
        "Never claim the implementation matches without running compare_screenshot. Lantu does not call a model; keep credentials in the user's environment."
      ].join("\n");
    }
  },
  {
    name: "sync_design_tokens",
    title: "Sync design tokens",
    description: "Export Lantu design tokens, compare them with a repository token file, and update the file when asked.",
    arguments: [
      { name: "projectId", description: "Project id; defaults to the token's project.", required: false },
      { name: "format", description: "dtcg, css, tailwind, tailwind4 or json; default dtcg.", required: false },
      { name: "prefix", description: "Optional token name prefix already used in the repository.", required: false },
      { name: "fileContent", description: "Current repository token file content; omit to first export the baseline.", required: false }
    ],
    build(args) {
      return [
        "Synchronize the repository's design tokens with Lantu.",
        "Project: " + (args.projectId || "the token's project") + ". Format: " + (args.format || "dtcg") + ". Prefix: " + (args.prefix || "none") + ".",
        "Steps:",
        "1. Call export_design_tokens with projectId, format and prefix to get the expected current output, including the project's token aliases.",
        "2. If the user provides or the repository has the token file, call check_token_drift with that file content, format and prefix. Otherwise, save or compare the baseline from step 1.",
        "3. Summarize added, removed and changed tokens and explain breaking renames.",
        "4. If the user asked to update the repository, write the returned current content preserving the repository's surrounding conventions, then run check_token_drift again and confirm drifted is false.",
        "5. Use list_token_aliases to inspect canonical keys; only call set_token_aliases when the user explicitly asks for alias changes (needs write scope).",
        "6. Report the file path, changed token names, verification result and remaining drift."
      ].join("\n");
    }
  },
  {
    name: "triage_comments",
    title: "Triage review comments",
    description: "Read Lantu comments for a project, group them by design and board, and resolve or approve only when asked.",
    arguments: [
      { name: "projectId", description: "Project id; defaults to the token's project.", required: false },
      { name: "status", description: "open, resolved or approved; default open.", required: false },
      { name: "designId", description: "Only comments on this design.", required: false }
    ],
    build(args) {
      return [
        "Triage Lantu review comments for the project.",
        "Project: " + (args.projectId || "the token's project") + ". Status: " + (args.status || "open") + ". Design: " + (args.designId || "all designs") + ".",
        "Steps:",
        "1. Call list_comments with the status and designId filters (increase limit only when needed).",
        "2. Group comments by design and board; call get_design_context for the affected boards to understand the visual context.",
        "3. Report blockers, duplicates, unclear requests and suggested replies. Do not change status unless the user explicitly asks.",
        "4. When asked to update: update_comment only edits the token owner's own comment; resolve_comment and reopen_comment need write scope; approve_comment requires the named reviewer or a project manager and an approval-enabled project.",
        "5. After changes, call list_comments again to verify each comment's status and report the ids you changed."
      ].join("\n");
    }
  }
];

const TOOLS = [
  {
    name: "list_projects",
    title: "List projects",
    description: "List the Lantu projects visible to the configured project API token. Paged: returns up to 100 projects by default (maximum 500) with total and hasMore.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Projects per page; default 100, maximum 500." },
        offset: { type: "integer", minimum: 0, description: "Projects to skip; default 0." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_project",
    title: "Get project",
    description: "Read basic information about one Lantu project.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "create_project",
    title: "Create project",
    description: "Create a new project; the token's owner becomes its manager. Needs an account-level token with manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        folder: { type: "string", description: "Folder id; leave out for no folder." },
        category: { type: "string", enum: ["mobile", "web"] },
        cover: { type: "string", description: "One of phone, web, system, brand, flow, doc, folder; or a PNG, JPEG or WebP data URL." },
        canvas: { type: "object", description: "Canvas groups, which group each design belongs to, elements and the prototype." },
        teamId: { type: "string", description: "The team to create it in; leave out for the owner's own team." }
      },
      required: ["name"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "update_project",
    title: "Update project",
    description: "Change a project's name, folder, category, cover, comment approval or canvas. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        name: { type: "string" },
        folder: { type: "string" },
        category: { type: "string", enum: ["mobile", "web"] },
        cover: { type: "string", description: "One of the cover presets, or a PNG, JPEG or WebP data URL; an empty string clears it." },
        approvalEnabled: { type: "boolean", description: "With it on, a comment can name a reviewer and be approved." },
        canvas: { type: "object", description: "Replaces the whole canvas: groups, design groups, elements and prototype." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "delete_project",
    title: "Delete project",
    description: "Move a project to the trash, where it can be restored for 30 days. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "get_project_audit",
    title: "Get project audit",
    description: "Read who opened, downloaded, shared or changed a project. Requires manage scope and the token owner to be a project manager (team owner/admin, project manager or creator).",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        actor: { type: "string", description: "Only events by this user id." },
        kind: { type: "string", description: "Only events of this kind." },
        from: { type: "string", description: "Only events at or after this ISO time." },
        to: { type: "string", description: "Only events at or before this ISO time." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Default 50, maximum 500." },
        offset: { type: "integer", minimum: 0 }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "copy_project",
    title: "Copy project",
    description: "Copy a project as a template: its designs and, by default, the original files. Comments, versions, shares, tokens and webhooks stay behind. Requires write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        name: { type: "string", description: "Name of the copy; defaults to the source name plus 副本." },
        includeFiles: { type: "boolean" },
        includeMembers: { type: "boolean", description: "Off by default: only the copier is a member of the copy." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "star_project",
    title: "Star project",
    description: "Add a project to the token owner's favourites.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "unstar_project",
    title: "Unstar project",
    description: "Remove a project from the token owner's favourites.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "list_project_members",
    title: "List project members",
    description: "List a project's members with their roles (manager, editor, viewer), and what the token owner may do in it.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "add_project_member",
    title: "Add project member",
    description: "Add a team member to a project by user id or account with a role (manager, editor or viewer; defaults to viewer). Requires manage scope, and the person must already be in the team. The creator always keeps manager.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        account: { type: "string", description: "Email, phone number or account; give this or userId." },
        userId: { type: "string", description: "User id; give this or account." },
        role: { type: "string", enum: ["manager", "editor", "viewer"], description: "Defaults to viewer." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "add_project_members",
    title: "Add project members",
    description: "Add several team members to a project at once with one role; the creator and people outside the team are skipped. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        userIds: { type: "array", items: { type: "string" } },
        role: { type: "string", enum: ["manager", "editor", "viewer"], description: "Defaults to viewer." }
      },
      required: ["userIds"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "update_project_member_role",
    title: "Update project member role",
    description: "Change a project member's role among manager, editor and viewer. Requires manage scope; the creator must stay manager.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        userId: { type: "string" },
        role: { type: "string", enum: ["manager", "editor", "viewer"] }
      },
      required: ["userId", "role"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "remove_project_member",
    title: "Remove project member",
    description: "Remove one member from a project. Removing someone else takes manage scope; leaving the project yourself takes write or manage scope. The creator cannot be removed.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        userId: { type: "string" }
      },
      required: ["userId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "remove_project_members",
    title: "Remove project members",
    description: "Remove several members from a project at once; the creator and non-members are skipped. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        userIds: { type: "array", items: { type: "string" } }
      },
      required: ["userIds"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_designs",
    title: "List designs",
    description: "List design files in a project with their artboard/layer counts and metadata.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_project_overview",
    title: "Get project overview",
    description: "Get a compact overview of a project: project metadata, design list, recent comments, component and file counts.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_design_summary",
    title: "Get design summary",
    description: "Get a compact summary of a design: boards, delivery checklist totals, comment and component counts. Use this before requesting the full design JSON.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_design",
    title: "Get design JSON",
    description: "Read the full parsed design JSON for one design. This can be large; prefer get_design_summary first.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_delivery",
    title: "Get delivery data",
    description: "Read the delivery payload for one design: boards, layers, checklist, comments, files, and confirmed components. Can be large; prefer get_design_summary for an overview.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_design_context",
    title: "Get design context",
    description: "Read a compact, budgeted brief of one design for an agent: boards, text with styles, real tokens, comments, optional prototype and layers. Trims the biggest sections to fit maxTokens and reports truncated/counts. Deterministic; no model is called.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." },
        maxTokens: { type: "integer", minimum: 256, maximum: 32000, description: "Approximate token budget; default 4000." },
        resources: { type: "string", description: "Comma-separated sections: boards,text,tokens,comments,prototype,layers. Default boards,text,tokens,comments." },
        boardIndex: { type: "integer", minimum: 0, description: "Only this board's boards, text, comments and layers." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_design_changes",
    title: "Get design changes",
    description: "Semantic diff of a design between two versions or a version and the current design: board metadata, layer field changes, added/removed layers and design token changes. Defaults to the latest archived version versus the current design.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." },
        from: { type: "string", description: "Version number or current; leave out for the latest archived version." },
        to: { type: "string", description: "Version number or current; default current." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Maximum detail items per list; default 100." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "render_design",
    title: "Render design board",
    description: "Render one design board to PNG for visual checks: returns base64 (up to 8 MB) with its contentPath and dimensions. Works from the board's preview image without Chromium; vector-only boards need a server renderer. Use render_region to crop a layer or region. Needs read scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." },
        boardIndex: { type: "integer", minimum: 0, description: "Artboard index; default 0." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "render_region",
    title: "Render design region or layer",
    description: "Crop one design board to a pixel region or a layer and return PNG base64 (up to 8 MB) with output dimensions, source size, crop box and layer metadata. Give either layerIndex or x, y, w, h in board pixels; optional scale 0.25–4 and padding 0–64. Useful for inspecting a diffLayers crop box or a QA issue without loading the whole board. Needs read scope; no model is called.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." },
        boardIndex: { type: "integer", minimum: 0, description: "Artboard index; default 0." },
        layerIndex: { type: "integer", minimum: 0, description: "Layer index in board.layers; takes precedence over x/y/w/h." },
        x: { type: "number", description: "Crop left in board pixels (provide with y, w, h)." },
        y: { type: "number", description: "Crop top in board pixels." },
        w: { type: "number", description: "Crop width in board pixels; must be positive." },
        h: { type: "number", description: "Crop height in board pixels; must be positive." },
        scale: { type: "number", minimum: 0.25, maximum: 4, description: "Output scale; default 1." },
        padding: { type: "number", minimum: 0, maximum: 64, description: "Extra pixels around the crop before clipping to the board; default 0." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "check_design_qa",
    title: "Check design QA",
    description: "Run deterministic rule-based design QA on one design or board: WCAG AA text contrast, touch target size (24px minimum, 44px recommended), estimated text overflow, and token/style consistency (near-duplicate colours, font sizes and radii). Returns issues grouped by board with layer, box, measurements and suggestions; format json (default) returns the report, markdown or csv returns an export wrapper with content. Needs read scope; no model is called.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." },
        boardIndex: { type: "integer", minimum: 0, description: "Only check this board; omit to check the whole design." },
        category: { type: "string", description: "Comma-separated categories: contrast, touch, overflow, consistency; omit for all." },
        severity: { type: "string", description: "Comma-separated severities: error, warning; omit for both." },
        minTouchSize: { type: "integer", minimum: 24, maximum: 96, description: "Recommended minimum touch target in px; default 44. Below 24px is always an error." },
        format: { type: "string", enum: ["json", "markdown", "csv"], description: "Output format; default json." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "compare_screenshot",
    title: "Compare implementation screenshot",
    description: "Compare an implementation screenshot with a design board, save the verification with its baseline, screenshot and highlighted diff image, and return mismatch ratio, difference box, busiest diff regions, diffLayers (the most specific design layers containing each differing pixel, with name, path/component, box, crop, expected style and token hints), unmatchedDiffPixels and whether the aspect ratio matched. Give screenshotBase64 (up to 8 MB) or screenshotUrl. The check passes only when both the mismatch threshold and aspect ratio match. Requires read scope; no model is called.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." },
        boardIndex: { type: "integer", minimum: 0, description: "Artboard index; default 0." },
        screenshotBase64: { type: "string", description: "Implementation screenshot bytes in base64 (data URL prefix allowed); give this or screenshotUrl." },
        screenshotUrl: { type: "string", description: "URL for the server to fetch the screenshot from; private addresses follow WEBHOOK_ALLOW_PRIVATE." },
        threshold: { type: "number", minimum: 0, maximum: 1, description: "Allowed ratio of differing pixels; default 0.02." },
        tolerance: { type: "number", minimum: 0, maximum: 255, description: "Per-channel colour tolerance; default 24." },
        commit: { type: "string", description: "Optional Git commit SHA or revision to attach to the record." },
        branch: { type: "string", description: "Optional branch name to attach to the record." },
        label: { type: "string", description: "Optional label for this run." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "list_verifications",
    title: "List implementation verifications",
    description: "List saved visual verification records for a design, newest first, optionally filtered by board. Returns mismatch ratios, dimensions, commit/branch metadata and image paths.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." },
        boardIndex: { type: "integer", minimum: 0, description: "Only this board's checks." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Page size; default 20." },
        offset: { type: "integer", minimum: 0, description: "Rows to skip; default 0." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_verification",
    title: "Get an implementation verification",
    description: "Read one saved verification record with its check result, metadata and image paths.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        verificationId: { type: "string", description: "Verification id from compare_screenshot or list_verifications." }
      },
      required: ["verificationId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_verification_image",
    title: "Read a verification image",
    description: "Read one saved verification image (baseline, screenshot or diff) as base64 PNG, up to 8 MB, plus metadata. Optional x, y, w, h crop box (image pixels, e.g. from a diffLayers crop) and scale 0.25–4 return only that region with crop/dimension metadata.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        verificationId: { type: "string", description: "Verification id from compare_screenshot or list_verifications." },
        kind: { type: "string", enum: ["baseline", "screenshot", "diff"], description: "Which image to read; default diff." },
        x: { type: "number", description: "Crop left in image pixels (provide with y, w, h)." },
        y: { type: "number", description: "Crop top in image pixels." },
        w: { type: "number", description: "Crop width in image pixels; must be positive." },
        h: { type: "number", description: "Crop height in image pixels; must be positive." },
        scale: { type: "number", minimum: 0.25, maximum: 4, description: "Output scale; default 1." }
      },
      required: ["verificationId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "list_comments",
    title: "List comments",
    description: "List comments in a project: all of them, or only those with a status (open, resolved, approved) or on one design, and at most the newest N.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        status: { type: "string", enum: ["open", "resolved", "approved"], description: "Only comments with this status." },
        designId: { type: "string", description: "Only comments on this design." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Maximum number of comments to return (default 100)." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_components",
    title: "Get confirmed components",
    description: "List confirmed components in a project with sizes, tokens, variants, and sources.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "list_files",
    title: "List original files",
    description: "List original uploaded files in a project.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_file",
    title: "Get file",
    description: "Read one original file's record: name, size, hash, kind, metadata and contentPath.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        fileId: { type: "string", description: "File id from list_files." }
      },
      required: ["fileId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "upload_file",
    title: "Upload file",
    description: "Upload an original file (image, sketch, psd, figma, font, doc) to a project: send the bytes as base64, or give an http/https URL for the server to fetch. The same content is kept once per project. Requires write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        name: { type: "string", description: "File name with extension; defaults to the URL's file name." },
        contentBase64: { type: "string", description: "The file's bytes in base64; give this or url." },
        url: { type: "string", description: "An http/https URL for the server to fetch; give this or contentBase64." },
        kind: { type: "string", description: "image, sketch, psd, figma, font, doc and so on." },
        boards: { type: "integer", minimum: 0 },
        meta: { type: "object", description: "What the page knows of the file, such as board names and sizes." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "download_file",
    title: "Download file",
    description: "Read a file's bytes as base64, up to 8 MB, with its record. Requires download scope. Larger files are refused; fetch contentPath with a Bearer token instead.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        fileId: { type: "string", description: "File id from list_files." }
      },
      required: ["fileId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "delete_file",
    title: "Delete file",
    description: "Remove a file from a project; its stored bytes go when no other file uses them. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        fileId: { type: "string", description: "File id from list_files." }
      },
      required: ["fileId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_design_versions",
    title: "List design versions",
    description: "List archived versions of a design.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        designId: { type: "string" }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_design_version",
    title: "Get design version",
    description: "Read one archived version of a design.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        designId: { type: "string" },
        versionNo: { type: "integer", minimum: 1 }
      },
      required: ["designId", "versionNo"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "restore_design_version",
    title: "Restore design version",
    description: "Restore an archived design version; the current version is archived first. Requires write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        designId: { type: "string" },
        versionNo: { type: "integer", minimum: 1 }
      },
      required: ["designId", "versionNo"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
  },
  {
    name: "get_share",
    title: "Get project share",
    description: "Read the project's share link settings. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "save_share",
    title: "Create or update project share",
    description: "Create or update the project's share link (expiry, password, download/version/watermark options). Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        expiresInDays: { type: ["number", "null"], description: "Positive days, or null to never expire." },
        password: { type: "string", description: "Empty string removes the password." },
        allowDownload: { type: "boolean" },
        allowVersions: { type: "boolean" },
        watermark: { type: "boolean" }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "delete_share",
    title: "Delete project share",
    description: "Delete the project's share link. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } }
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_tokens",
    title: "List project tokens",
    description: "List project-scoped API tokens. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "create_token",
    title: "Create project token",
    description: "Create a project-scoped API token with selected scopes. Requires manage scope. The raw token is returned once.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        name: { type: "string" },
        scopes: { type: "array", items: { type: "string", enum: ["read", "download", "write", "manage"] } },
        expiresInDays: { type: "integer", minimum: 1 }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "revoke_token",
    title: "Revoke project token",
    description: "Revoke a project-scoped API token. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        tokenId: { type: "string" }
      },
      required: ["tokenId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_folders",
    title: "List folders",
    description: "List the team's project folders with how many projects sit in each. Needs an account-level token.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string", description: "Leave out for the account's first team." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "create_folder",
    title: "Create folder",
    description: "Make a project folder, at the top level or inside another. Needs an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Up to 40 characters." },
        parentId: { type: "string", description: "The folder to create it in; leave out for the top level." },
        teamId: { type: "string", description: "Leave out for the account's first team." }
      },
      required: ["name"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "update_folder",
    title: "Update folder",
    description: "Rename a folder, or move it under another folder. Needs an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        folderId: { type: "string" },
        name: { type: "string" },
        parentId: { type: "string", description: "The new parent; an empty string moves it to the top level." }
      },
      required: ["folderId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "delete_folder",
    title: "Delete folder",
    description: "Delete a folder. The projects and folders in it move up one level; no project is deleted. Needs an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: { folderId: { type: "string" } },
      required: ["folderId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_trash",
    title: "List trash",
    description: "List removed projects with who removed them and how many days are left before they are gone for good. Needs an account-level token.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: "restore_project",
    title: "Restore project",
    description: "Bring a project back from the trash. Needs an account-level token with manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } },
      required: ["projectId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "purge_project",
    title: "Purge project",
    description: "Remove a project from the trash for good, with its files. This cannot be undone. Needs an account-level token with manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } },
      required: ["projectId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "search",
    title: "Search",
    description: "Search project names and designs by name, board, layer, text and colour; design hits carry the lines that matched. A token made for one project searches that project. An account-level token searches every project it can reach, or one project, one team, or the owner's favourites.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        projectId: { type: "string", description: "Search only this project." },
        teamId: { type: "string", description: "Account-level token only: one team." },
        starred: { type: "boolean", description: "Account-level token only: the token owner's favourites." },
        limit: { type: "integer", description: "Design hits per page, 1 to 50; default 20." },
        offset: { type: "integer" }
      },
      required: ["query"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_resources",
    title: "Get team resources",
    description: "The real colours, fonts, corner radii and shadows used across the designs the token can reach, with where they come from. Needs an account-level token.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string", description: "Leave out for every team." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "export_design_tokens",
    title: "Export design tokens",
    description: "Export real design tokens as W3C Design Tokens (dtcg), CSS variables, a Tailwind v3 config (tailwind), a Tailwind v4 @theme stylesheet (tailwind4) or plain JSON. With projectId it exports only that project, applies the project's token aliases and works with project tokens; without it, it exports all accessible projects and needs an account-level token. An optional prefix is prepended to every token name.",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["dtcg", "css", "tailwind", "tailwind4", "json"], description: "Output format; default dtcg." },
        teamId: { type: "string", description: "Only this team's projects; leave out for all accessible projects." },
        projectId: { type: "string", description: "Only this project; defaults to the token's project when one is set. Applies project token aliases." },
        prefix: { type: "string", description: "Optional lowercase prefix prepended to every token name, e.g. ds -> ds-color-1." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "list_token_aliases",
    title: "List token aliases",
    description: "List a project's custom design token aliases together with the current token inventory and canonical token keys. Needs read scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "set_token_aliases",
    title: "Set token aliases",
    description: "Create, update or remove custom names for a project's design tokens. Pass an object mapping canonical token keys (from list_token_aliases) to aliases; use null or an empty string to remove an alias. Aliases are lowercase and unique per project. Needs write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        aliases: {
          type: "object",
          additionalProperties: { type: ["string", "null"] },
          description: "Map of tokenKey to alias (or null/empty to remove)."
        }
      },
      required: ["aliases"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "check_token_drift",
    title: "Check design token drift",
    description: "Compare a token file already in a repository with the project's current real tokens, applying the project's aliases and optional prefix. Parses dtcg, css, tailwind, tailwind4 or json and reports added, removed and changed tokens plus the freshly generated file content.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        format: { type: "string", enum: ["dtcg", "css", "tailwind", "tailwind4", "json"], description: "Format of the repository token file; default dtcg." },
        content: { type: "string", description: "The repository token file content to compare (up to 5 MB)." },
        prefix: { type: "string", description: "Optional token name prefix; must match the prefix used when the repository file was generated." }
      },
      required: ["content"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_component_usage",
    title: "Get component usage and coverage",
    description: "Component library coverage against code maps: confirmed components with their usage sources and groups, mapped/unmapped counts, occurrence coverage, orphan code maps and group coverage. Optionally scope the report to one project or design. Needs an account-level token.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string", description: "Only this team's library; leave out for all accessible teams." },
        projectId: { type: "string", description: "Only this project's designs and components." },
        designId: { type: "string", description: "Only this design's components (combine with projectId when design ids may repeat)." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "list_account_tokens",
    title: "List account tokens",
    description: "List the account's tokens — personal ones and those given to OAuth clients — without their values. Needs an account-level token.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: "create_account_token",
    title: "Create account token",
    description: "Make a token for the whole account, for another agent or a CLI. It can only be given the scopes this token has. Requires an account-level token with manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        scopes: { type: "array", items: { type: "string", enum: ["read", "download", "write", "manage", "team"] }, description: "read is always included; leave out for read only." },
        expiresInDays: { type: "number", description: "Positive days; leave out for a token that does not expire." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "revoke_account_token",
    title: "Revoke account token",
    description: "Revoke an account token by its id, so that it stops working at once. Requires an account-level token with manage scope.",
    inputSchema: {
      type: "object",
      properties: { tokenId: { type: "string", description: "The id of the token, as list_account_tokens gives it." } },
      required: ["tokenId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_component_library",
    title: "List component library",
    description: "List component candidates mined from the designs the account can open, with ignored and confirmed flags, team groups, stats and projects. Paged: defaults to 50 candidates (maximum 200) and says total and hasMore; q filters by name or key. Needs an account-level token; teamId narrows the library to one team.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string", description: "Only this team's library; leave out for all accessible teams." },
        q: { type: "string", description: "Only candidates whose name or key contains this text (case-insensitive)." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Candidates per page; default 50, maximum 200." },
        offset: { type: "integer", minimum: 0, description: "Candidates to skip; default 0." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_component_preview",
    title: "Get component preview",
    description: "Read a real pixel preview (PNG) of one component candidate as base64 with its key and mime type. Needs an account-level token.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Candidate key from list_component_library, cand:..." },
        teamId: { type: "string" }
      },
      required: ["key"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "ignore_component",
    title: "Ignore component candidate",
    description: "Hide a component candidate from this account's own library view; the team's library is not changed. Requires an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Candidate key, cand:..." }
      },
      required: ["key"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "unignore_component",
    title: "Unignore component candidate",
    description: "Stop hiding a component candidate from this account's own library view. Requires an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Candidate key, cand:..." }
      },
      required: ["key"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "confirm_component",
    title: "Confirm component",
    description: "Confirm a component candidate into the team's shared component library. Requires an account-level token with write scope; viewers and non-members cannot curate a team.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Candidate key, cand:..." },
        teamId: { type: "string", description: "The team library to curate; leave out for the account's shared scope." }
      },
      required: ["key"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "unconfirm_component",
    title: "Unconfirm component",
    description: "Remove a component candidate from the team's confirmed library. Requires an account-level token with write scope; viewers and non-members cannot curate a team.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Candidate key, cand:..." },
        teamId: { type: "string" }
      },
      required: ["key"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "create_component_group",
    title: "Create component group",
    description: "Merge up to 50 component candidates into one team group; candidates already in other groups are merged with them. Requires an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        keys: { type: "array", items: { type: "string" }, description: "Candidate keys to group, cand:..." },
        name: { type: "string", description: "Group name; up to 80 characters." },
        teamId: { type: "string" }
      },
      required: ["keys"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "suggest_component_groups",
    title: "Suggest component groups",
    description: "Save the current same-name, same-size candidate suggestions as team groups, skipping candidates already grouped. Requires an account-level token with write scope and a library that has been scanned (list it first).",
    inputSchema: {
      type: "object",
      properties: {
        confidence: { type: "string", enum: ["high", "medium", "all"], description: "Which confidence levels to include; defaults to high." },
        teamId: { type: "string" }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "delete_component_group",
    title: "Delete component group",
    description: "Split (delete) a team component group; the candidates themselves stay. Requires an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        groupKey: { type: "string", description: "Group key, grp:..." },
        teamId: { type: "string" }
      },
      required: ["groupKey"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_component_code_maps",
    title: "List component code maps",
    description: "List component-to-code maps for the team, with targets, props and generated Code Connect files. Paged: returns 50 maps by default (maximum 200) with total and hasMore; q filters by component name or structure hash. Needs an account-level token.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        q: { type: "string", description: "Only maps whose component name or structure hash contains this text (case-insensitive)." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Maps per page; default 50, maximum 200." },
        offset: { type: "integer", minimum: 0, description: "Maps to skip; default 0." }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "save_component_code_map",
    title: "Save component code map",
    description: "Create or update a component's code map (structure hash, component name, React/Vue targets, props, optional Figma URL); Code Connect files are generated unless overrides are given. Requires an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        structureHash: { type: "string", description: "16 hex characters identifying the component structure." },
        map: { type: "object", description: "The map without structureHash: componentName, figmaUrl, targets, props, candidateKey." },
        codeConnect: { type: "object", description: "Optional overrides for generated files: { react, vue }." },
        teamId: { type: "string" }
      },
      required: ["structureHash"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "delete_component_code_map",
    title: "Delete component code map",
    description: "Delete a component's code map. Requires an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        structureHash: { type: "string" },
        teamId: { type: "string" }
      },
      required: ["structureHash"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "import_code_connect",
    title: "Import Code Connect files",
    description: "Parse Code Connect source files (up to 20, 64 KB each) into component map parts without saving them; use save_component_code_map to keep them. Requires an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        files: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "File name." },
              text: { type: "string", description: "File source." }
            }
          }
        }
      },
      required: ["files"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "list_notifications",
    title: "List notifications",
    description: "List the most recent notifications for the account, newest first, with the unread count. Needs an account-level token.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: "mark_notifications_read",
    title: "Mark notifications read",
    description: "Mark the given notifications read, or all of them when no ids are given. Needs an account-level token with write scope.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "Notification ids from list_notifications; leave out to mark all read." }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "list_teams",
    title: "List teams",
    description: "List the teams the account belongs to, with the role it holds in each. Needs an account-level token.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: "create_team",
    title: "Create team",
    description: "Create a team; the account becomes its owner. Requires an account-level token with team scope.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Up to 40 characters." } },
      required: ["name"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "get_team",
    title: "Get team",
    description: "Read a team's name, owner, join approval setting, seat limit and the caller's role. Needs an account-level token.",
    inputSchema: {
      type: "object",
      properties: { teamId: { type: "string" } },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "update_team",
    title: "Update team",
    description: "Change a team's name or join approval setting. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        name: { type: "string" },
        joinApproval: { type: "boolean", description: "With it on, joining asks an owner or admin to approve." }
      },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "transfer_team_owner",
    title: "Transfer team ownership",
    description: "Make another member the owner of the team; the caller becomes admin. Only the current owner may do this. Requires an account-level token with team scope.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        userId: { type: "string", description: "The member who becomes owner." }
      },
      required: ["teamId", "userId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "list_team_members",
    title: "List team members",
    description: "List a team's members with role, last seen time, joined date and user groups. Needs an account-level token.",
    inputSchema: {
      type: "object",
      properties: { teamId: { type: "string" } },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "invite_team_member",
    title: "Invite team member",
    description: "Add an existing account to the team at once, or leave a pending invitation for an account that has not registered yet. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        account: { type: "string", description: "Email, phone number or account name." },
        role: { type: "string", enum: ["admin", "member", "viewer"], description: "Defaults to member." }
      },
      required: ["teamId", "account"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "update_team_member_role",
    title: "Update team member role",
    description: "Change a member's role among admin, member and viewer. An admin may only change members below them; the owner's role cannot be changed here. Requires an account-level token with team scope.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        userId: { type: "string" },
        role: { type: "string", enum: ["admin", "member", "viewer"] }
      },
      required: ["teamId", "userId", "role"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "remove_team_member",
    title: "Remove team member",
    description: "Remove a member from the team. An admin may only remove members below them; the last owner cannot be removed. Requires an account-level token with team scope.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        userId: { type: "string" }
      },
      required: ["teamId", "userId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "set_team_member_groups",
    title: "Set team member groups",
    description: "Replace the whole list of user groups a member belongs to. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        userId: { type: "string" },
        groupIds: { type: "array", items: { type: "string" }, description: "Group ids; an empty array removes all groups." }
      },
      required: ["teamId", "userId", "groupIds"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "list_team_groups",
    title: "List team groups",
    description: "List a team's user groups with how many members each has. Needs an account-level token.",
    inputSchema: {
      type: "object",
      properties: { teamId: { type: "string" } },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "create_team_group",
    title: "Create team group",
    description: "Create a user group in a team. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        name: { type: "string", description: "Up to 30 characters." }
      },
      required: ["teamId", "name"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "rename_team_group",
    title: "Rename team group",
    description: "Rename a user group in a team. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        groupId: { type: "string" },
        name: { type: "string" }
      },
      required: ["teamId", "groupId", "name"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "delete_team_group",
    title: "Delete team group",
    description: "Delete a user group from a team. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        groupId: { type: "string" }
      },
      required: ["teamId", "groupId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_team_invites",
    title: "List team invitations",
    description: "List pending invitations to the team. Requires an account-level token with team scope and the admin role or higher.",
    inputSchema: {
      type: "object",
      properties: { teamId: { type: "string" } },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "cancel_team_invite",
    title: "Cancel team invitation",
    description: "Cancel a pending invitation to the team. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        inviteId: { type: "string" }
      },
      required: ["teamId", "inviteId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_team_join_links",
    title: "List team join links",
    description: "List a team's invitation links with their role, expiry and whether they are active. Requires an account-level token with team scope and the admin role or higher.",
    inputSchema: {
      type: "object",
      properties: { teamId: { type: "string" } },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "create_team_join_link",
    title: "Create team join link",
    description: "Make a link that lets people ask to join or join the team directly. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        role: { type: "string", enum: ["viewer", "member"], description: "Role granted through the link; defaults to member." },
        expiresInDays: { type: "integer", minimum: 1, maximum: 30, description: "Defaults to 7 days." }
      },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "revoke_team_join_link",
    title: "Revoke team join link",
    description: "Revoke a team join link so it stops working. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        linkId: { type: "string" }
      },
      required: ["teamId", "linkId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "preview_join_link",
    title: "Preview join link",
    description: "See which team a join link is for, the role it grants, whether approval is needed and when it expires.",
    inputSchema: {
      type: "object",
      properties: { token: { type: "string", description: "The token from the join link." } },
      required: ["token"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "accept_join_link",
    title: "Accept join link",
    description: "Join a team through its invitation link, or ask to join when approval is required. Requires an account-level token with team scope.",
    inputSchema: {
      type: "object",
      properties: { token: { type: "string", description: "The token from the join link." } },
      required: ["token"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "join_team",
    title: "Join team",
    description: "Join a team directly, or ask to join when the team requires approval. Requires an account-level token with team scope.",
    inputSchema: {
      type: "object",
      properties: { teamId: { type: "string" } },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "list_team_join_requests",
    title: "List team join requests",
    description: "List requests to join the team, pending by default. Requires an account-level token with team scope and the admin role or higher.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        status: { type: "string", description: "pending, approved or rejected; defaults to pending." }
      },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "approve_team_join_request",
    title: "Approve team join request",
    description: "Approve a request to join the team; the person becomes a member. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        requestId: { type: "string" }
      },
      required: ["teamId", "requestId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "reject_team_join_request",
    title: "Reject team join request",
    description: "Reject a request to join the team. Requires an account-level token with team scope and at least the admin role.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        requestId: { type: "string" }
      },
      required: ["teamId", "requestId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "get_team_access",
    title: "Get team access matrix",
    description: "See which team members have which role in each project. Requires an account-level token with team scope and the admin role or higher.",
    inputSchema: {
      type: "object",
      properties: { teamId: { type: "string" } },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_team_audit",
    title: "Get team audit",
    description: "Read the team's cross-project audit events, including projects that were purged, with the team's members and projects for filtering. Requires an account-level token with team scope and the admin role or higher.",
    inputSchema: {
      type: "object",
      properties: {
        teamId: { type: "string" },
        actor: { type: "string", description: "Only events by this user id." },
        kind: { type: "string", description: "Only events of this kind, such as project.purged." },
        project: { type: "string", description: "Only events of this project id." },
        from: { type: "string", description: "Only events at or after this ISO time." },
        to: { type: "string", description: "Only events at or before this ISO time." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Default 50, maximum 500." },
        offset: { type: "integer", minimum: 0 }
      },
      required: ["teamId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_webhook",
    title: "Get project webhook",
    description: "Read the project's webhook configuration. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "save_webhook",
    title: "Create or update project webhook",
    description: "Create, update, enable, or disable the project webhook. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        url: { type: "string" },
        secret: { type: "string" },
        events: { type: "array", items: { type: "string" } },
        format: { type: "string" },
        enabled: { type: "boolean" },
        notifyFailures: { type: "boolean" }
      },
      required: ["url"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "delete_webhook",
    title: "Delete project webhook",
    description: "Delete the project's webhook configuration. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } }
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "list_webhook_deliveries",
    title: "List webhook deliveries",
    description: "List recent webhook deliveries for the project. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        event: { type: "string" },
        ok: { type: "boolean" }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "clear_webhook_deliveries",
    title: "Clear webhook deliveries",
    description: "Delete the project's webhook delivery history. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } }
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "resend_webhook_delivery",
    title: "Resend webhook delivery",
    description: "Send a stored webhook delivery again. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        deliveryId: { type: "string", description: "Delivery id from list_webhook_deliveries." }
      },
      required: ["deliveryId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "test_webhook",
    title: "Test project webhook",
    description: "Send a test webhook delivery. Requires manage scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "get_slice_job",
    title: "Get slice job",
    description: "Read the status and manifest of a slice job created by create_slice_job.",
    inputSchema: {
      type: "object",
      properties: {
        jobId: { type: "string", description: "Slice job id." }
      },
      required: ["jobId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "get_slice_cache",
    title: "Get slice cache usage",
    description: "Read how many files and bytes of slices the project caches, and its limit. Needs read scope.",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string", description: "Project id; defaults to the token's project." } }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "download_slices",
    title: "Download slice archive",
    description: "Read a finished slice job's ZIP as base64, up to 8 MB. Requires download scope. Larger archives are refused; fetch contentPath with a Bearer token instead.",
    inputSchema: {
      type: "object",
      properties: { jobId: { type: "string", description: "Slice job id from create_slice_job or get_slice_job." } },
      required: ["jobId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "download_slice",
    title: "Download one slice",
    description: "Read one PNG slice as base64, up to 8 MB, with its job id, slice id and scale. Requires download scope; larger files are refused and should be fetched from contentPath with a Bearer token.",
    inputSchema: {
      type: "object",
      properties: {
        jobId: { type: "string", description: "Slice job id." },
        sliceId: { type: "string", description: "Slice id from the job's manifest." },
        scale: { type: "number", description: "Output scale; defaults to 1." }
      },
      required: ["jobId", "sliceId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "delete_design",
    title: "Delete a design",
    description: "Delete one design from a project, with its archived versions. Requires write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id from list_designs." }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  },
  {
    name: "import_design",
    title: "Import or replace a design",
    description: "Import a parsed design JSON as a new design, or replace an existing design with the same id (previous versions are archived). Requires a project API token with write permission.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        design: { type: "object", description: "Parsed design JSON: id, name, format, parserVersion, artboards; same shape as CLI import/export." }
      },
      required: ["design"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
  },
  {
    name: "create_slice_job",
    title: "Create a slice job",
    description: "Create a PNG slice job for one design. Use get_slice_job to read progress and manifest. The token needs download permission to fetch the resulting files.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        designId: { type: "string", description: "Design id." },
        boardIndex: { type: "integer", minimum: 0, description: "Artboard index (default 0)." },
        mode: { type: "string", enum: ["auto", "board", "manual", "marked"], description: "Slice selection mode." },
        renderMode: { type: "string", enum: ["auto", "plate", "full"], description: "Slicing render mode." },
        scales: { type: "array", items: { type: "number", minimum: 1, maximum: 4 }, description: "Output scales, e.g. [1,2]." },
        boxes: { type: "array", items: { type: "object", description: "Manual boxes for mode=manual: {name,x,y,w,h,scales?}." } }
      },
      required: ["designId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "create_comment",
    title: "Create a comment",
    description: "Add a comment to a project or design, in the name of the token's owner. The project is told of it as of a comment made in the page. Requires the write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        body: { type: "string", description: "Comment text." },
        designId: { type: "string", description: "Optional design id." },
        parentId: { type: "string", description: "Optional parent comment id for a reply." },
        boardIndex: { type: "integer", minimum: 0, description: "Artboard index (default 0)." },
        x: { type: "number", description: "Percentage x coordinate." },
        y: { type: "number", description: "Percentage y coordinate." },
        mentions: { type: "array", items: { type: "string" }, description: "Names or accounts to mention, who are then told; up to 20." },
        reviewerId: { type: "string", description: "User id of who is to approve the comment. Only where comment approval is on for the project." }
      },
      required: ["body"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  },
  {
    name: "get_comment",
    title: "Get a comment",
    description: "Read one comment: its words, status, reviewer, who wrote it and when.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        commentId: { type: "string", description: "Comment id from list_comments." }
      },
      required: ["commentId"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "update_comment",
    title: "Update a comment",
    description: "Change the words of a comment. Only a comment written by the owner of the token can be changed. Requires the write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        commentId: { type: "string", description: "Comment id from list_comments." },
        body: { type: "string", description: "The new words; they cannot be empty." }
      },
      required: ["commentId", "body"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "resolve_comment",
    title: "Resolve a comment",
    description: "Mark a comment as resolved. Requires the write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        commentId: { type: "string", description: "Comment id from list_comments." }
      },
      required: ["commentId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "reopen_comment",
    title: "Reopen a comment",
    description: "Reopen a comment that was resolved or approved. Requires the write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        commentId: { type: "string", description: "Comment id from list_comments." }
      },
      required: ["commentId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "approve_comment",
    title: "Approve a comment",
    description: "Approve a comment: its named reviewer, or a manager of the project, and only where comment approval is on. Requires the write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        commentId: { type: "string", description: "Comment id from list_comments." }
      },
      required: ["commentId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  {
    name: "assign_reviewer",
    title: "Assign a reviewer",
    description: "Name who is to approve a comment, or take the reviewer away with an empty reviewerId. Only where comment approval is on for the project, and the reviewer has to be a member of it. Requires the write scope.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        commentId: { type: "string", description: "Comment id from list_comments." },
        reviewerId: { type: "string", description: "User id of the reviewer; empty to clear." }
      },
      required: ["commentId", "reviewerId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  }
];

const TOOL_NAMES = new Set(TOOLS.map((tool) => tool.name));

function createApi(options) {
  if (!options || typeof options.request !== "function") {
    throw new Error("createApi requires a request function");
  }
  return {
    request: options.request,
    defaultProject: String(options.defaultProject || "").trim()
  };
}

function encode(value) {
  return encodeURIComponent(String(value));
}

function requiredText(value, name) {
  const text = String(value == null ? "" : value).trim();
  if (!text) throw new Error("Missing required argument: " + name);
  return text;
}

async function resolveProjectId(api, args) {
  const explicit = String((args && args.projectId) || "").trim();
  if (explicit) return explicit;
  if (api.defaultProject) return api.defaultProject;
  const payload = await api.request("/api/v1/projects");
  const first = payload && payload.projects && payload.projects[0];
  if (!first || !first.id) throw new Error("This token has no project");
  return first.id;
}

function projectPrefix(projectId) {
  return "/api/v1/projects/" + encode(projectId);
}

function teamPrefix(teamId) {
  return "/api/v1/teams/" + encode(requiredText(teamId, "teamId"));
}

function compactDeliverySummary(delivery) {
  const checklist = delivery.checklist || {};
  const boards = (delivery.boards || []).map((board) => ({
    index: board.index,
    name: board.name,
    width: board.width,
    height: board.height,
    layers: Array.isArray(board.layers) ? board.layers.length : 0
  }));
  const checkBoards = (checklist.boards || []).map((board) => ({
    index: board.index,
    name: board.name,
    errors: board.errors || 0,
    warnings: board.warnings || 0,
    issues: (board.issues || []).slice(0, 20)
  }));
  return {
    project: delivery.project,
    design: delivery.design,
    boards,
    checklist: {
      ok: Boolean(checklist.ok),
      deliverable: Boolean(checklist.deliverable),
      totals: checklist.totals || {},
      categories: checklist.categories || {},
      global: (checklist.global || []).slice(0, 40),
      boards: checkBoards
    },
    commentsCount: (delivery.comments || []).length,
    componentsCount: Number(delivery.componentsCount || (delivery.components || []).length || 0),
    files: (delivery.files || []).map((file) => ({
      id: file.id,
      name: file.name,
      ext: file.ext,
      kind: file.kind,
      size: file.size,
      contentPath: file.contentPath
    }))
  };
}

async function callTool(api, name, args) {
  const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  if (!TOOL_NAMES.has(name)) throw new Error("Unknown tool: " + name);

  if (name === "list_projects") {
    const params = new URLSearchParams();
    params.set("limit", String(Math.max(1, Math.min(500, Number(input.limit) || 100))));
    params.set("offset", String(Math.max(0, Number(input.offset) || 0)));
    return api.request("/api/v1/projects?" + params.toString());
  }
  if (name === "get_project") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId));
  }
  if (name === "create_project") {
    const body = { name: requiredText(input.name, "name") };
    for (const key of ["folder", "category", "cover", "canvas", "teamId"]) {
      if (input[key] !== undefined && input[key] !== null) body[key] = input[key];
    }
    return api.request("/api/v1/projects", { method: "POST", body });
  }
  if (name === "update_project") {
    const projectId = await resolveProjectId(api, input);
    const body = {};
    for (const key of ["name", "folder", "category", "cover", "approvalEnabled", "canvas"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request(projectPrefix(projectId), { method: "PATCH", body });
  }
  if (name === "delete_project") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId), { method: "DELETE" });
  }
  if (name === "get_project_audit") {
    const projectId = await resolveProjectId(api, input);
    const params = new URLSearchParams();
    for (const key of ["actor", "kind", "from", "to", "limit", "offset"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") params.set(key, String(input[key]));
    }
    const query = params.toString();
    return api.request(projectPrefix(projectId) + "/audit" + (query ? "?" + query : ""));
  }
  if (name === "copy_project") {
    const projectId = await resolveProjectId(api, input);
    const body = {};
    for (const key of ["name", "includeFiles", "includeMembers"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request(projectPrefix(projectId) + "/copy", { method: "POST", body });
  }
  if (name === "star_project" || name === "unstar_project") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/star", { method: name === "star_project" ? "PUT" : "DELETE" });
  }
  if (name === "list_project_members") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/members");
  }
  if (name === "add_project_member") {
    const projectId = await resolveProjectId(api, input);
    const body = {};
    for (const key of ["account", "userId", "role"]) {
      if (input[key] !== undefined && input[key] !== null) body[key] = input[key];
    }
    if (!body.account && !body.userId) throw new Error("Give account or userId");
    return api.request(projectPrefix(projectId) + "/members", { method: "POST", body });
  }
  if (name === "add_project_members") {
    const projectId = await resolveProjectId(api, input);
    if (!Array.isArray(input.userIds)) throw new Error("Missing required array argument: userIds");
    const body = { userIds: input.userIds };
    if (input.role !== undefined) body.role = input.role;
    return api.request(projectPrefix(projectId) + "/members/batch", { method: "POST", body });
  }
  if (name === "update_project_member_role") {
    const projectId = await resolveProjectId(api, input);
    const userId = requiredText(input.userId, "userId");
    const role = requiredText(input.role, "role");
    return api.request(projectPrefix(projectId) + "/members/" + encode(userId), { method: "PATCH", body: { role } });
  }
  if (name === "remove_project_member") {
    const projectId = await resolveProjectId(api, input);
    const userId = requiredText(input.userId, "userId");
    return api.request(projectPrefix(projectId) + "/members/" + encode(userId), { method: "DELETE" });
  }
  if (name === "remove_project_members") {
    const projectId = await resolveProjectId(api, input);
    if (!Array.isArray(input.userIds)) throw new Error("Missing required array argument: userIds");
    return api.request(projectPrefix(projectId) + "/members/remove", { method: "POST", body: { userIds: input.userIds } });
  }
  if (name === "list_designs") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/designs");
  }
  if (name === "get_project_overview") {
    const projectId = await resolveProjectId(api, input);
    const [project, designsPayload, componentsPayload, commentsPayload, filesPayload] = await Promise.all([
      api.request(projectPrefix(projectId)),
      api.request(projectPrefix(projectId) + "/designs"),
      api.request(projectPrefix(projectId) + "/components"),
      api.request(projectPrefix(projectId) + "/comments"),
      api.request(projectPrefix(projectId) + "/files")
    ]);
    const comments = Array.isArray(commentsPayload.comments) ? commentsPayload.comments : [];
    const components = Array.isArray(componentsPayload.components) ? componentsPayload.components : [];
    const files = Array.isArray(filesPayload.files) ? filesPayload.files : [];
    const designs = Array.isArray(designsPayload.designs) ? designsPayload.designs : [];
    return {
      project: project.project,
      counts: { designs: designs.length, components: components.length, comments: comments.length, files: files.length },
      designs,
      recentComments: comments.slice(-10),
      components
    };
  }
  if (name === "get_design_summary") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const payload = await api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/delivery");
    return compactDeliverySummary(payload.delivery || {});
  }
  if (name === "get_design") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const payload = await api.request(projectPrefix(projectId) + "/designs/" + encode(designId));
    return payload.design;
  }
  if (name === "get_delivery") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const payload = await api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/delivery");
    return payload.delivery;
  }
  if (name === "get_design_context") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const params = new URLSearchParams();
    for (const key of ["maxTokens", "resources", "boardIndex"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") params.set(key, String(input[key]));
    }
    const query = params.toString();
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/context" + (query ? "?" + query : ""));
  }
  if (name === "get_design_changes") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const params = new URLSearchParams();
    for (const key of ["from", "to", "limit"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") params.set(key, String(input[key]));
    }
    const query = params.toString();
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/changes" + (query ? "?" + query : ""));
  }
  if (name === "render_design") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const params = new URLSearchParams({ as: "base64" });
    if (input.boardIndex !== undefined && input.boardIndex !== null) params.set("boardIndex", String(input.boardIndex));
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/render?" + params.toString());
  }
  if (name === "render_region") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const params = new URLSearchParams({ as: "base64" });
    for (const key of ["boardIndex", "layerIndex", "x", "y", "w", "h", "scale", "padding"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") params.set(key, String(input[key]));
    }
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/render?" + params.toString());
  }
  if (name === "check_design_qa") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const params = new URLSearchParams();
    for (const key of ["boardIndex", "category", "severity", "minTouchSize", "format"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") params.set(key, String(input[key]));
    }
    const query = params.toString();
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/qa" + (query ? "?" + query : ""));
  }
  if (name === "compare_screenshot") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const body = {};
    for (const key of ["boardIndex", "screenshotBase64", "screenshotUrl", "threshold", "tolerance", "commit", "commitSha", "branch", "label"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") body[key] = input[key];
    }
    const payload = await api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/verify", { method: "POST", body });
    return payload.check;
  }
  if (name === "list_verifications") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const params = new URLSearchParams();
    for (const key of ["boardIndex", "limit", "offset"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") params.set(key, String(input[key]));
    }
    const query = params.toString();
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/verifications" + (query ? "?" + query : ""));
  }
  if (name === "get_verification") {
    const projectId = await resolveProjectId(api, input);
    const verificationId = requiredText(input.verificationId, "verificationId");
    return api.request(projectPrefix(projectId) + "/verifications/" + encode(verificationId));
  }
  if (name === "get_verification_image") {
    const projectId = await resolveProjectId(api, input);
    const verificationId = requiredText(input.verificationId, "verificationId");
    const kind = ["baseline", "screenshot", "diff"].includes(String(input.kind || "")) ? String(input.kind) : "diff";
    const params = new URLSearchParams({ as: "base64" });
    for (const key of ["x", "y", "w", "h", "scale"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") params.set(key, String(input[key]));
    }
    return api.request(projectPrefix(projectId) + "/verifications/" + encode(verificationId) + "/images/" + encode(kind) + "?" + params.toString());
  }
  if (name === "list_comments") {
    const projectId = await resolveProjectId(api, input);
    const limit = Math.max(1, Math.min(500, Number(input.limit) || 100));
    const params = new URLSearchParams();
    if (input.status !== undefined) params.set("status", String(input.status));
    if (input.designId !== undefined) params.set("designId", String(input.designId));
    const query = params.toString();
    const payload = await api.request(projectPrefix(projectId) + "/comments" + (query ? "?" + query : ""));
    /* the server lists them oldest first; the newest N are the last N */
    const comments = Array.isArray(payload.comments) ? payload.comments : [];
    return { total: comments.length, comments: comments.slice(-limit) };
  }
  if (name === "get_components") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/components");
  }
  if (name === "list_files") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/files");
  }
  if (name === "get_file") {
    const projectId = await resolveProjectId(api, input);
    const fileId = requiredText(input.fileId, "fileId");
    return api.request(projectPrefix(projectId) + "/files/" + encode(fileId));
  }
  if (name === "upload_file") {
    const projectId = await resolveProjectId(api, input);
    const body = {};
    for (const key of ["name", "contentBase64", "url", "kind", "boards", "meta"]) {
      if (input[key] !== undefined && input[key] !== null) body[key] = input[key];
    }
    if (!body.contentBase64 && !body.url) throw new Error("Give contentBase64 or url");
    return api.request(projectPrefix(projectId) + "/files", { method: "POST", body });
  }
  if (name === "download_file") {
    const projectId = await resolveProjectId(api, input);
    const fileId = requiredText(input.fileId, "fileId");
    return api.request(projectPrefix(projectId) + "/files/" + encode(fileId) + "/content?as=base64");
  }
  if (name === "delete_file") {
    const projectId = await resolveProjectId(api, input);
    const fileId = requiredText(input.fileId, "fileId");
    return api.request(projectPrefix(projectId) + "/files/" + encode(fileId), { method: "DELETE" });
  }
  if (name === "list_design_versions") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/versions");
  }
  if (name === "get_design_version") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const versionNo = Number(input.versionNo);
    if (!Number.isInteger(versionNo) || versionNo < 1) throw new Error("versionNo must be a positive integer");
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/versions/" + String(versionNo));
  }
  if (name === "restore_design_version") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const versionNo = Number(input.versionNo);
    if (!Number.isInteger(versionNo) || versionNo < 1) throw new Error("versionNo must be a positive integer");
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/versions/" + String(versionNo) + "/restore", { method: "POST" });
  }
  if (name === "get_share") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/share");
  }
  if (name === "save_share") {
    const projectId = await resolveProjectId(api, input);
    const body = {};
    for (const key of ["expiresInDays", "password", "allowDownload", "allowVersions", "watermark"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request(projectPrefix(projectId) + "/share", { method: "POST", body });
  }
  if (name === "delete_share") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/share", { method: "DELETE" });
  }
  if (name === "list_tokens") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/tokens");
  }
  if (name === "create_token") {
    const projectId = await resolveProjectId(api, input);
    const body = {};
    if (input.name !== undefined) body.name = input.name;
    if (input.scopes !== undefined) body.scopes = input.scopes;
    if (input.expiresInDays !== undefined) body.expiresInDays = input.expiresInDays;
    return api.request(projectPrefix(projectId) + "/tokens", { method: "POST", body });
  }
  if (name === "revoke_token") {
    const projectId = await resolveProjectId(api, input);
    const tokenId = requiredText(input.tokenId, "tokenId");
    return api.request(projectPrefix(projectId) + "/tokens/" + encode(tokenId), { method: "DELETE" });
  }
  if (name === "list_folders") {
    const query = new URLSearchParams();
    if (input.teamId !== undefined) query.set("teamId", String(input.teamId));
    const text = query.toString();
    return api.request("/api/v1/folders" + (text ? "?" + text : ""));
  }
  if (name === "create_folder") {
    const body = { name: requiredText(input.name, "name") };
    for (const key of ["parentId", "teamId"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request("/api/v1/folders", { method: "POST", body });
  }
  if (name === "update_folder") {
    const folderId = requiredText(input.folderId, "folderId");
    const body = {};
    for (const key of ["name", "parentId"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request("/api/v1/folders/" + encode(folderId), { method: "PATCH", body });
  }
  if (name === "delete_folder") {
    const folderId = requiredText(input.folderId, "folderId");
    return api.request("/api/v1/folders/" + encode(folderId), { method: "DELETE" });
  }
  if (name === "list_trash") return api.request("/api/v1/trash");
  if (name === "restore_project") {
    const projectId = requiredText(input.projectId, "projectId");
    return api.request("/api/v1/trash/" + encode(projectId) + "/restore", { method: "POST" });
  }
  if (name === "purge_project") {
    const projectId = requiredText(input.projectId, "projectId");
    return api.request("/api/v1/trash/" + encode(projectId), { method: "DELETE" });
  }
  if (name === "search") {
    const params = new URLSearchParams({ q: requiredText(input.query, "query") });
    for (const key of ["projectId", "teamId", "limit", "offset"]) {
      if (input[key] !== undefined) params.set(key, String(input[key]));
    }
    if (input.starred === true) params.set("starred", "1");
    return api.request("/api/v1/search?" + params.toString());
  }
  if (name === "get_resources") {
    const query = new URLSearchParams();
    if (input.teamId !== undefined) query.set("teamId", String(input.teamId));
    const text = query.toString();
    return api.request("/api/v1/resources" + (text ? "?" + text : ""));
  }
  if (name === "export_design_tokens") {
    const query = new URLSearchParams();
    if (input.format !== undefined) query.set("format", String(input.format));
    if (input.prefix !== undefined && input.prefix !== null && input.prefix !== "") query.set("prefix", String(input.prefix));
    const projectId = String(input.projectId || api.defaultProject || "").trim();
    if (projectId) {
      const text = query.toString();
      return api.request(projectPrefix(projectId) + "/design-tokens/export" + (text ? "?" + text : ""));
    }
    if (input.teamId !== undefined) query.set("teamId", String(input.teamId));
    const text = query.toString();
    return api.request("/api/v1/resources/export" + (text ? "?" + text : ""));
  }
  if (name === "list_token_aliases") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/design-tokens/aliases");
  }
  if (name === "set_token_aliases") {
    const projectId = await resolveProjectId(api, input);
    if (!input.aliases || typeof input.aliases !== "object" || Array.isArray(input.aliases)) {
      throw new Error("aliases must be an object mapping token keys to aliases");
    }
    return api.request(projectPrefix(projectId) + "/design-tokens/aliases", { method: "PUT", body: { aliases: input.aliases } });
  }
  if (name === "check_token_drift") {
    const projectId = await resolveProjectId(api, input);
    const body = {
      format: input.format === undefined ? "dtcg" : String(input.format),
      content: String(input.content == null ? "" : input.content)
    };
    if (input.prefix !== undefined && input.prefix !== null && input.prefix !== "") body.prefix = String(input.prefix);
    return api.request(projectPrefix(projectId) + "/design-tokens/drift", { method: "POST", body });
  }
  if (name === "get_component_usage") {
    const query = new URLSearchParams();
    for (const key of ["teamId", "projectId", "designId"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") query.set(key, String(input[key]));
    }
    const text = query.toString();
    return api.request("/api/v1/components/usage" + (text ? "?" + text : ""));
  }
  if (name === "list_account_tokens") return api.request("/api/v1/tokens");
  if (name === "create_account_token") {
    const body = {};
    for (const key of ["name", "scopes", "expiresInDays"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request("/api/v1/tokens", { method: "POST", body });
  }
  if (name === "revoke_account_token") {
    const tokenId = requiredText(input.tokenId, "tokenId");
    return api.request("/api/v1/tokens/" + encode(tokenId), { method: "DELETE" });
  }
  if (name === "list_component_library") {
    const query = new URLSearchParams();
    for (const key of ["teamId", "q", "limit", "offset"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") query.set(key, String(input[key]));
    }
    const text = query.toString();
    return api.request("/api/v1/components" + (text ? "?" + text : ""));
  }
  if (name === "get_component_preview") {
    const key = requiredText(input.key, "key");
    const query = new URLSearchParams({ as: "base64" });
    if (input.teamId !== undefined) query.set("teamId", String(input.teamId));
    return api.request("/api/v1/components/preview/" + encode(key) + "?" + query.toString());
  }
  if (name === "ignore_component" || name === "unignore_component") {
    const key = requiredText(input.key, "key");
    return api.request("/api/v1/components/feedback", {
      method: "POST",
      body: { key, ignored: name === "ignore_component" }
    });
  }
  if (name === "confirm_component" || name === "unconfirm_component") {
    const body = { key: requiredText(input.key, "key"), confirmed: name === "confirm_component" };
    if (input.teamId !== undefined) body.teamId = input.teamId;
    return api.request("/api/v1/components/confirm", { method: "POST", body });
  }
  if (name === "create_component_group") {
    if (!Array.isArray(input.keys)) throw new Error("Missing required array argument: keys");
    const body = { keys: input.keys };
    if (input.name !== undefined) body.name = input.name;
    if (input.teamId !== undefined) body.teamId = input.teamId;
    return api.request("/api/v1/components/groups", { method: "POST", body });
  }
  if (name === "suggest_component_groups") {
    const body = {};
    for (const key of ["confidence", "teamId"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request("/api/v1/components/groups/suggested", { method: "POST", body });
  }
  if (name === "delete_component_group") {
    const groupKey = requiredText(input.groupKey, "groupKey");
    const query = new URLSearchParams();
    if (input.teamId !== undefined) query.set("teamId", String(input.teamId));
    const text = query.toString();
    return api.request("/api/v1/components/groups/" + encode(groupKey) + (text ? "?" + text : ""), { method: "DELETE" });
  }
  if (name === "list_component_code_maps") {
    const query = new URLSearchParams();
    for (const key of ["teamId", "q", "limit", "offset"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") query.set(key, String(input[key]));
    }
    const text = query.toString();
    return api.request("/api/v1/components/code-maps" + (text ? "?" + text : ""));
  }
  if (name === "save_component_code_map") {
    const structureHash = requiredText(input.structureHash, "structureHash");
    const body = {};
    for (const key of ["map", "codeConnect", "teamId"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request("/api/v1/components/code-maps/" + encode(structureHash), { method: "PUT", body });
  }
  if (name === "delete_component_code_map") {
    const structureHash = requiredText(input.structureHash, "structureHash");
    const query = new URLSearchParams();
    if (input.teamId !== undefined) query.set("teamId", String(input.teamId));
    const text = query.toString();
    return api.request("/api/v1/components/code-maps/" + encode(structureHash) + (text ? "?" + text : ""), { method: "DELETE" });
  }
  if (name === "import_code_connect") {
    if (!Array.isArray(input.files)) throw new Error("Missing required array argument: files");
    return api.request("/api/v1/components/code-maps/import", { method: "POST", body: { files: input.files } });
  }
  if (name === "list_notifications") return api.request("/api/v1/notifications");
  if (name === "mark_notifications_read") {
    const body = {};
    if (input.ids !== undefined) {
      if (!Array.isArray(input.ids)) throw new Error("ids must be an array");
      body.ids = input.ids;
    }
    return api.request("/api/v1/notifications/read", { method: "POST", body });
  }
  if (name === "list_teams") return api.request("/api/v1/teams");
  if (name === "create_team") {
    return api.request("/api/v1/teams", { method: "POST", body: { name: requiredText(input.name, "name") } });
  }
  if (name === "get_team") return api.request(teamPrefix(input.teamId));
  if (name === "update_team") {
    const body = {};
    for (const key of ["name", "joinApproval"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request(teamPrefix(input.teamId), { method: "PATCH", body });
  }
  if (name === "transfer_team_owner") {
    return api.request(teamPrefix(input.teamId), {
      method: "PATCH",
      body: { ownerId: requiredText(input.userId, "userId") }
    });
  }
  if (name === "list_team_members") return api.request(teamPrefix(input.teamId) + "/members");
  if (name === "invite_team_member") {
    const body = { account: requiredText(input.account, "account") };
    if (input.role !== undefined) body.role = input.role;
    return api.request(teamPrefix(input.teamId) + "/members", { method: "POST", body });
  }
  if (name === "update_team_member_role") {
    const userId = requiredText(input.userId, "userId");
    const role = requiredText(input.role, "role");
    return api.request(teamPrefix(input.teamId) + "/members/" + encode(userId), { method: "PATCH", body: { role } });
  }
  if (name === "remove_team_member") {
    const userId = requiredText(input.userId, "userId");
    return api.request(teamPrefix(input.teamId) + "/members/" + encode(userId), { method: "DELETE" });
  }
  if (name === "set_team_member_groups") {
    const userId = requiredText(input.userId, "userId");
    if (!Array.isArray(input.groupIds)) throw new Error("Missing required array argument: groupIds");
    return api.request(teamPrefix(input.teamId) + "/members/" + encode(userId) + "/groups", {
      method: "PUT",
      body: { groupIds: input.groupIds }
    });
  }
  if (name === "list_team_groups") return api.request(teamPrefix(input.teamId) + "/groups");
  if (name === "create_team_group") {
    return api.request(teamPrefix(input.teamId) + "/groups", {
      method: "POST",
      body: { name: requiredText(input.name, "name") }
    });
  }
  if (name === "rename_team_group") {
    const groupId = requiredText(input.groupId, "groupId");
    return api.request(teamPrefix(input.teamId) + "/groups/" + encode(groupId), {
      method: "PATCH",
      body: { name: requiredText(input.name, "name") }
    });
  }
  if (name === "delete_team_group") {
    const groupId = requiredText(input.groupId, "groupId");
    return api.request(teamPrefix(input.teamId) + "/groups/" + encode(groupId), { method: "DELETE" });
  }
  if (name === "list_team_invites") return api.request(teamPrefix(input.teamId) + "/invites");
  if (name === "cancel_team_invite") {
    const inviteId = requiredText(input.inviteId, "inviteId");
    return api.request(teamPrefix(input.teamId) + "/invites/" + encode(inviteId), { method: "DELETE" });
  }
  if (name === "list_team_join_links") return api.request(teamPrefix(input.teamId) + "/join-links");
  if (name === "create_team_join_link") {
    const body = {};
    for (const key of ["role", "expiresInDays"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request(teamPrefix(input.teamId) + "/join-links", { method: "POST", body });
  }
  if (name === "revoke_team_join_link") {
    const linkId = requiredText(input.linkId, "linkId");
    return api.request(teamPrefix(input.teamId) + "/join-links/" + encode(linkId), { method: "DELETE" });
  }
  if (name === "preview_join_link") {
    const token = requiredText(input.token, "token");
    return api.request("/api/v1/join/" + encode(token));
  }
  if (name === "accept_join_link") {
    const token = requiredText(input.token, "token");
    return api.request("/api/v1/join/" + encode(token), { method: "POST" });
  }
  if (name === "join_team") return api.request(teamPrefix(input.teamId) + "/join", { method: "POST" });
  if (name === "list_team_join_requests") {
    const params = new URLSearchParams();
    if (input.status !== undefined) params.set("status", String(input.status));
    const query = params.toString();
    return api.request(teamPrefix(input.teamId) + "/requests" + (query ? "?" + query : ""));
  }
  if (name === "approve_team_join_request" || name === "reject_team_join_request") {
    const requestId = requiredText(input.requestId, "requestId");
    const action = name === "approve_team_join_request" ? "approve" : "reject";
    return api.request(teamPrefix(input.teamId) + "/requests/" + encode(requestId) + "/" + action, { method: "POST" });
  }
  if (name === "get_team_access") return api.request(teamPrefix(input.teamId) + "/access");
  if (name === "get_team_audit") {
    const params = new URLSearchParams();
    for (const key of ["actor", "kind", "project", "from", "to", "limit", "offset"]) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== "") params.set(key, String(input[key]));
    }
    const query = params.toString();
    return api.request(teamPrefix(input.teamId) + "/audit" + (query ? "?" + query : ""));
  }
  if (name === "get_webhook") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/webhook");
  }
  if (name === "save_webhook") {
    const projectId = await resolveProjectId(api, input);
    const body = { url: requiredText(input.url, "url") };
    for (const key of ["secret", "events", "format", "enabled", "notifyFailures"]) {
      if (input[key] !== undefined) body[key] = input[key];
    }
    return api.request(projectPrefix(projectId) + "/webhook", { method: "PUT", body });
  }
  if (name === "delete_webhook") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/webhook", { method: "DELETE" });
  }
  if (name === "list_webhook_deliveries") {
    const projectId = await resolveProjectId(api, input);
    const params = new URLSearchParams();
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    if (input.event !== undefined) params.set("event", String(input.event));
    if (input.ok !== undefined) params.set("ok", input.ok ? "1" : "0");
    const query = params.toString();
    return api.request(projectPrefix(projectId) + "/webhook/deliveries" + (query ? "?" + query : ""));
  }
  if (name === "test_webhook") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/webhook/test", { method: "POST" });
  }
  if (name === "clear_webhook_deliveries") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/webhook/deliveries", { method: "DELETE" });
  }
  if (name === "resend_webhook_delivery") {
    const projectId = await resolveProjectId(api, input);
    const deliveryId = requiredText(input.deliveryId, "deliveryId");
    return api.request(projectPrefix(projectId) + "/webhook/deliveries/" + encode(deliveryId) + "/resend", { method: "POST" });
  }
  if (name === "get_slice_job") {
    const jobId = requiredText(input.jobId, "jobId");
    const payload = await api.request("/api/v1/slice-jobs/" + encode(jobId));
    return payload.job;
  }
  if (name === "get_slice_cache") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/slice-cache");
  }
  if (name === "download_slices") {
    const jobId = requiredText(input.jobId, "jobId");
    return api.request("/api/v1/slice-jobs/" + encode(jobId) + "/download?as=base64");
  }
  if (name === "download_slice") {
    const jobId = requiredText(input.jobId, "jobId");
    const sliceId = requiredText(input.sliceId, "sliceId");
    const params = new URLSearchParams({ as: "base64" });
    if (input.scale !== undefined) params.set("scale", String(input.scale));
    return api.request("/api/v1/slice-jobs/" + encode(jobId) + "/slices/" + encode(sliceId) + "?" + params.toString());
  }
  if (name === "delete_design") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId), { method: "DELETE" });
  }
  if (name === "import_design") {
    const projectId = await resolveProjectId(api, input);
    if (!input.design || typeof input.design !== "object" || Array.isArray(input.design)) {
      throw new Error("Missing required object argument: design");
    }
    return api.request(projectPrefix(projectId) + "/designs", { method: "POST", body: input.design });
  }
  if (name === "create_slice_job") {
    const projectId = await resolveProjectId(api, input);
    const designId = requiredText(input.designId, "designId");
    const body = {};
    if (input.boardIndex !== undefined) body.boardIndex = input.boardIndex;
    if (input.mode !== undefined) body.mode = input.mode;
    if (input.renderMode !== undefined) body.renderMode = input.renderMode;
    if (input.scales !== undefined) body.scales = input.scales;
    if (input.boxes !== undefined) body.boxes = input.boxes;
    return api.request(projectPrefix(projectId) + "/designs/" + encode(designId) + "/slices", { method: "POST", body });
  }
  if (name === "create_comment") {
    const projectId = await resolveProjectId(api, input);
    const body = { body: requiredText(input.body, "body") };
    if (input.designId !== undefined) body.designId = input.designId;
    if (input.parentId !== undefined) body.parentId = input.parentId;
    if (input.boardIndex !== undefined) body.boardIndex = input.boardIndex;
    if (input.x !== undefined) body.x = input.x;
    if (input.y !== undefined) body.y = input.y;
    if (Array.isArray(input.mentions)) body.mentions = input.mentions;
    if (input.reviewerId !== undefined) body.reviewerId = input.reviewerId;
    return api.request(projectPrefix(projectId) + "/comments", { method: "POST", body });
  }
  if (name === "get_comment") {
    const projectId = await resolveProjectId(api, input);
    const commentId = requiredText(input.commentId, "commentId");
    const payload = await api.request(projectPrefix(projectId) + "/comments/" + encode(commentId));
    return payload.comment;
  }
  if (name === "update_comment") {
    return changeComment(api, input, { body: requiredText(input.body, "body") });
  }
  if (name === "resolve_comment") return changeComment(api, input, { resolved: true });
  if (name === "reopen_comment") return changeComment(api, input, { resolved: false });
  if (name === "approve_comment") return changeComment(api, input, { status: "approved" });
  if (name === "assign_reviewer") {
    return changeComment(api, input, { reviewerId: String(input.reviewerId || "").trim() });
  }
  throw new Error("Unknown tool: " + name);
}

/* What a change to one comment comes to; the server says whether the token's owner may. */
async function changeComment(api, input, change) {
  const projectId = await resolveProjectId(api, input);
  const commentId = requiredText(input.commentId, "commentId");
  const payload = await api.request(projectPrefix(projectId) + "/comments/" + encode(commentId), { method: "PATCH", body: change });
  return payload.comment;
}

function textContent(value) {
  if (typeof value === "string") return value;
  return JSON.stringify(value == null ? null : value, null, 2);
}

function toolResult(value, isError) {
  return {
    content: [{ type: "text", text: textContent(value) }],
    isError: Boolean(isError)
  };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id === undefined ? null : id, error: { code, message } };
}

async function handleRpc(api, message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return rpcError(null, -32600, "Invalid Request");
  }
  if (message.jsonrpc !== "2.0") {
    return rpcError(message.id, -32600, "Invalid Request");
  }
  const id = message.id;
  const method = String(message.method || "");
  const params = message.params && typeof message.params === "object" ? message.params : {};

  /* Notifications never get a JSON-RPC response. */
  if (id === undefined || id === null) {
    return null;
  }

  try {
    if (method === "initialize") {
      const requested = String(params.protocolVersion || "").trim();
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: requested || "2024-11-05",
          capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
          serverInfo: { name: "lantu", version: SERVER_VERSION },
          instructions: "Lantu design handoff tools. Start with list_projects or get_project_overview, then list_designs, get_design_summary, get_design_context, get_delivery or get_design; get_design_changes shows semantic diffs between versions, check_design_qa runs deterministic contrast, touch-target, text-overflow and token/style consistency checks with layer boxes and suggestions, render_design and render_region inspect a board or cropped layer/region, and compare_screenshot verifies an implementation against a board and saves history with diffLayers localization (list_verifications, get_verification, get_verification_image also accepts crop boxes), export_design_tokens turns real tokens into DTCG/CSS/Tailwind v3/v4/JSON, check_token_drift compares a repository token file with current tokens, list_token_aliases and set_token_aliases manage custom token names, and get_component_usage reports component coverage. search finds projects and designs. Write tools (import_design, create_comment, create_slice_job, copy_project) take write scope; changing or deleting a project or managing its members takes manage (leaving a project yourself takes write). Making a project, folders, the trash, search across projects and team resources take an account-level token, which also works for everything a project token does. The component library is available through list_component_library, get_component_preview, component confirmation and grouping tools, and the component code map tools. list_notifications and mark_notifications_read show and clear the account's inbox. Teams are managed through list_teams, team members, groups, invitations, join links, join requests, the access matrix and audit; changing a team also takes team scope and the caller's role in the team decides what they may do."
        }
      };
    }
    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    }
    if (method === "tools/call") {
      const name = String(params.name || "");
      if (!TOOL_NAMES.has(name)) return rpcError(id, -32602, "Unknown tool: " + name);
      try {
        const result = await callTool(api, name, params.arguments || {});
        return { jsonrpc: "2.0", id, result: toolResult(result, false) };
      } catch (error) {
        const message = (error && error.message) || String(error);
        const result = toolResult(message, true);
        result.content.push({
          type: "text",
          text: JSON.stringify({ error: message, code: (error && error.code) || "tool_error", status: (error && error.status) || null })
        });
        return { jsonrpc: "2.0", id, result };
      }
    }
    if (method === "prompts/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          prompts: PROMPTS.map((prompt) => ({
            name: prompt.name,
            title: prompt.title,
            description: prompt.description,
            arguments: prompt.arguments
          }))
        }
      };
    }
    if (method === "prompts/get") {
      const name = String(params.name || "");
      const prompt = PROMPTS.find((item) => item.name === name);
      if (!prompt) return rpcError(id, -32602, "Unknown prompt: " + name);
      const promptArgs = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {};
      return {
        jsonrpc: "2.0",
        id,
        result: {
          description: prompt.description,
          messages: [{ role: "user", content: { type: "text", text: prompt.build(promptArgs) } }]
        }
      };
    }
    if (method === "resources/list" || method === "resources/templates/list") {
      return { jsonrpc: "2.0", id, result: method === "resources/list" ? { resources: [] } : { resourceTemplates: [] } };
    }
    return rpcError(id, -32601, "Method not found: " + method);
  } catch (error) {
    return rpcError(id, -32603, (error && error.message) || String(error));
  }
}

module.exports = {
  SERVER_VERSION,
  TOOLS,
  PROMPTS,
  createApi,
  callTool,
  handleRpc,
  toolResult
};

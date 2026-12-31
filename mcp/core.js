/* Shared MCP tool layer for Lantu.

   The same tools are exposed over stdio (mcp/server.js) and over Streamable
   HTTP (POST /mcp on the Lantu server). They call the existing project-scoped
   v1 API, so permissions and token checks stay in one place. */
"use strict";

const pkg = require("../package.json");
const SERVER_VERSION = pkg.version || "1.0.0";

const TOOLS = [
  {
    name: "list_projects",
    title: "List projects",
    description: "List the Lantu projects visible to the configured project API token.",
    inputSchema: { type: "object", properties: {} },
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
    name: "list_comments",
    title: "List comments",
    description: "List comments in a project, optionally limited to the newest N comments.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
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
    description: "Add a comment to a project or design. Requires a project API token with write permission.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id; defaults to the token's project." },
        body: { type: "string", description: "Comment text." },
        designId: { type: "string", description: "Optional design id." },
        parentId: { type: "string", description: "Optional parent comment id for a reply." },
        boardIndex: { type: "integer", minimum: 0, description: "Artboard index (default 0)." },
        x: { type: "number", description: "Percentage x coordinate." },
        y: { type: "number", description: "Percentage y coordinate." }
      },
      required: ["body"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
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
    return api.request("/api/v1/projects");
  }
  if (name === "get_project") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId));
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
  if (name === "list_comments") {
    const projectId = await resolveProjectId(api, input);
    const limit = Math.max(1, Math.min(500, Number(input.limit) || 100));
    const payload = await api.request(projectPrefix(projectId) + "/comments");
    const comments = Array.isArray(payload.comments) ? payload.comments : [];
    return { total: comments.length, comments: comments.slice(0, limit) };
  }
  if (name === "get_components") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/components");
  }
  if (name === "list_files") {
    const projectId = await resolveProjectId(api, input);
    return api.request(projectPrefix(projectId) + "/files");
  }
  if (name === "get_slice_job") {
    const jobId = requiredText(input.jobId, "jobId");
    const payload = await api.request("/api/v1/slice-jobs/" + encode(jobId));
    return payload.job;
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
    return api.request(projectPrefix(projectId) + "/comments", { method: "POST", body });
  }
  throw new Error("Unknown tool: " + name);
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
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "lantu", version: SERVER_VERSION },
          instructions: "Lantu design handoff tools. Start with get_project_overview or list_designs, then get_design_summary / get_delivery / get_design. Write tools (import_design, create_comment, create_slice_job) require a project API token with write permission. Tokens are project-scoped."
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
        return { jsonrpc: "2.0", id, result: toolResult((error && error.message) || String(error), true) };
      }
    }
    if (method === "resources/list" || method === "resources/templates/list" || method === "prompts/list") {
      return { jsonrpc: "2.0", id, result: method === "resources/list" ? { resources: [] } : method === "resources/templates/list" ? { resourceTemplates: [] } : { prompts: [] } };
    }
    return rpcError(id, -32601, "Method not found: " + method);
  } catch (error) {
    return rpcError(id, -32603, (error && error.message) || String(error));
  }
}

module.exports = {
  SERVER_VERSION,
  TOOLS,
  createApi,
  callTool,
  handleRpc,
  toolResult
};

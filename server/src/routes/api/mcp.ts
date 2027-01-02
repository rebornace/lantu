import type { FastifyInstance } from "fastify";
import { publicOrigin } from "../../http";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* Remote MCP over Streamable HTTP, using the same project API token and the same tools as local stdio. */

export function apiMcpRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { resolveToken } = shared;
  /* Remote MCP over Streamable HTTP, using the same project API token and the
     same read-only tools as the local stdio server. Tool calls are executed
     through the existing v1 routes so permissions stay in one place. */
  const mcpCore = require("../../../../mcp/core.js");
  app.post("/mcp", async (req, reply) => {
    const authorization = String(req.headers.authorization || "");
    if (!/^bearer\s+/i.test(authorization)) {
      return reply
        .code(401)
        .header("www-authenticate", "Bearer resource_metadata=\"" + publicOrigin(req, ctx.config) + "/.well-known/oauth-protected-resource\"")
        .send({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing project API token" } });
    }
    const token = await resolveToken(req);
    if (!token) {
      return reply
        .code(401)
        .header("www-authenticate", "Bearer resource_metadata=\"" + publicOrigin(req, ctx.config) + "/.well-known/oauth-protected-resource\"")
        .send({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "API Token 无效或已过期" } });
    }
    const api = mcpCore.createApi({
      defaultProject: token.project_id || "",
      async request(pathname: string, options?: { method?: string; body?: unknown }) {
        const method = (options && options.method) || "GET";
        const headers: Record<string, string> = { authorization };
        let payload: string | undefined;
        if (options && options.body !== undefined) {
          headers["content-type"] = "application/json";
          payload = JSON.stringify(options.body);
        }
        const response = await app.inject({ method, url: pathname, headers, payload });
        let parsed: any = null;
        try { parsed = response.body ? JSON.parse(response.body) : null; } catch (error) { parsed = null; }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          const message = parsed && parsed.error && parsed.error.message
            ? parsed.error.message
            : "HTTP " + response.statusCode;
          const error = new Error(message) as Error & { code?: string; status?: number };
          error.code = parsed && parsed.error && parsed.error.code ? String(parsed.error.code) : "http_" + response.statusCode;
          error.status = response.statusCode;
          throw error;
        }
        return parsed;
      }
    });
    const body = req.body as unknown;
    const messages = Array.isArray(body) ? body : [body];
    const responses: unknown[] = [];
    for (const message of messages) {
      const response = await mcpCore.handleRpc(api, message);
      if (response) responses.push(response);
    }
    if (!responses.length) return reply.code(202).send();
    return reply
      .header("cache-control", "no-store")
      .send(Array.isArray(body) ? responses : responses[0]);
  });
  app.get("/mcp", async (_req, reply) => {
    return reply.code(405).header("allow", "POST").send({ error: "Use POST /mcp with an MCP JSON-RPC request" });
  });
  app.delete("/mcp", async (_req, reply) => {
    return reply.code(204).send();
  });
}

import type { FastifyReply, FastifyRequest } from "fastify";
import type { CommentRow, FileRow, ProjectRow } from "./types";
import type { Config } from "./config";
import { isLoopback } from "./services/trust-proxy";

export function fail(reply: FastifyReply, status: number, message: string, code = "error") {
  return reply.code(status).send({ error: { code, message } });
}

export function setSessionCookie(reply: FastifyReply, config: Config, token: string) {
  reply.setCookie("yt_session", token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    maxAge: config.sessionDays * 86400
  });
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie("yt_session", { path: "/" });
}

export function publicOrigin(req: FastifyRequest, config: Config): string {
  const configured = String(config.corsOrigin || "").split(",")[0].trim();
  if (configured) return configured.replace(/\/+$/, "");
  const host = String(req.headers.host || "127.0.0.1");
  return String(req.protocol || "http") + "://" + host;
}

export function bearerToken(req: FastifyRequest): string {
  const header = String(req.headers.authorization || "").replace(/^bearer\s+/i, "").trim();
  if (header) return header;
  const cookie = (req.cookies as Record<string, string> | undefined)?.yt_session;
  return cookie ? decodeURIComponent(cookie) : "";
}

/* Audit metadata: the client address Fastify settled on — a trusted proxy's
   X-Forwarded-For is believed as far as its last hop (see trustProxyFrom), and
   a peer that is no proxy speaks for itself — and a short user agent. */
export function requestMeta(req: FastifyRequest) {
  const agent = req.headers["user-agent"];
  return {
    ip: String(req.ip || ""),
    userAgent: String(Array.isArray(agent) ? agent[0] : agent || "").slice(0, 300)
  };
}

/* True when a request reached the server straight from its own address: the
   peer is on loopback and, after any trusted proxy has spoken for it, so is
   the client. A proxy on the same host leaves the peer on loopback, so there
   the client's address decides; and a peer elsewhere that only names a
   loopback client in a header never qualifies. */
export function fromOwnAddress(req: FastifyRequest): boolean {
  const peer = String((req.raw.socket && req.raw.socket.remoteAddress) || "");
  return isLoopback(peer) && isLoopback(String(req.ip || ""));
}

export function decodeHeader(value: unknown): string {
  if (!value) return "";
  try {
    return Buffer.from(String(value), "base64url").toString("utf8");
  } catch (error) {
    return "";
  }
}

export function publicFile(row: FileRow) {
  let meta: unknown = {};
  try {
    meta = JSON.parse(row.meta || "{}");
  } catch (error) {
    meta = {};
  }
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    ext: row.ext,
    kind: row.kind,
    size: row.size,
    sha256: row.sha256,
    boards: row.boards,
    meta,
    createdAt: row.created_at,
    contentPath: "/api/files/" + row.id + "/content"
  };
}

export function publicProjectCanvas(raw: string | null | undefined) {
  try {
    const value = raw ? JSON.parse(raw) : null;
    if (value && Array.isArray(value.groups) && value.designGroups && typeof value.designGroups === "object" && !Array.isArray(value.designGroups)) {
      return {
        groups: value.groups as Array<{ id: string; name: string; parentId: string }>,
        designGroups: value.designGroups as Record<string, string>,
        elements: Array.isArray(value.elements) ? value.elements : [],
        prototype: value.prototype && typeof value.prototype === "object" && !Array.isArray(value.prototype)
          ? value.prototype as { startBoardKey: string; hotspots: any[]; scroll?: Record<string, { top: number; bottom: number }>; device?: { type: string; statusBar?: boolean } }
          : { startBoardKey: "", hotspots: [] }
      };
    }
  } catch (error) { /* old or corrupt rows fall back to an empty canvas */ }
  return { groups: [], designGroups: {}, elements: [], prototype: { startBoardKey: "", hotspots: [] } };
}

export function publicProject(
  row: ProjectRow,
  userId: string,
  stats: { files: number; boards: number; lastFile: string | null },
  starred = false
) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    folder: row.folder,
    cover: row.cover,
    canvas: publicProjectCanvas(row.canvas_json),
    category: row.category || "mobile",
    approvalEnabled: row.approval_enabled === 1,
    creator: row.creator,
    teamId: row.team_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    files: stats.files,
    boards: stats.boards,
    starred,
    mine: row.creator === (userId || "")
  };
}

export function publicEvent(row: {
  id: number;
  kind: string;
  user_id: string | null;
  user_name?: string | null;
  project_id: string | null;
  project_name?: string | null;
  payload: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}) {
  let payload: unknown = {};
  try {
    payload = JSON.parse(row.payload || "{}");
  } catch (error) {
    payload = {};
  }
  return {
    id: row.id,
    kind: row.kind,
    userId: row.user_id,
    userName: row.user_name || "",
    projectId: row.project_id,
    projectName: row.project_name || "",
    payload,
    ip: row.ip || "",
    userAgent: row.user_agent || "",
    createdAt: row.created_at
  };
}

export function publicComment(row: CommentRow) {
  let mentions: string[] = [];
  try {
    mentions = row.mentions ? JSON.parse(row.mentions) : [];
  } catch (error) {
    mentions = [];
  }
  return {
    id: row.id,
    projectId: row.project_id,
    fileId: row.file_id,
    designId: row.design_id,
    boardIndex: row.board_index,
    x: row.x,
    y: row.y,
    body: row.body,
    userId: row.user_id,
    parentId: row.parent_id,
    status: row.status || (row.resolved_at ? "resolved" : "open"),
    reviewerId: row.reviewer_id || null,
    reviewerName: (row as CommentRow & { reviewer_name?: string | null }).reviewer_name || "",
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    approvedAt: row.approved_at || null,
    approvedBy: row.approved_by || null,
    mentions,
    createdAt: row.created_at
  };
}

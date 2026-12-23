import type { FastifyInstance } from "fastify";
import { bearerToken, fail } from "../http";
import type { Context } from "../context";
import { decodeEntities } from "../html-entities";
import { fetchChecked } from "../services/fetch-guard";

/* Lanhu's own web client reads a project through these endpoints. We reuse
   them so a project can be migrated without exporting anything by hand. The
   person pastes the project address and their Lanhu Cookie; the Cookie is only
   forwarded from this request to lanhuapp.com and is never stored or logged. */

const LANHU_BASE = "https://lanhuapp.com";
const LANHU_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  Referer: "https://lanhuapp.com/web/",
  Origin: "https://lanhuapp.com",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
  "request-from": "web",
  "real-path": "/item/project/product"
};
const REQUEST_TIMEOUT = 30_000;
const MAX_SCHEMA_BYTES = 40 * 1024 * 1024;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
/* A big Lanhu project holds several hundred designs; cutting at 120 dropped whole
   groups. The browser keeps a byte budget on top so one design stays savable. */
const MAX_DESIGNS = 500;
let lastLanhuAt = 0;

function parseProjectUrl(raw: string): { projectId: string; teamId: string } {
  const url = new URL(String(raw || "").trim());
  if (!/(^|\.)lanhuapp\.com$/i.test(url.hostname)) {
    throw new Error("请粘贴蓝湖项目链接（lanhuapp.com/web/#/item/project/…）");
  }
  const hash = url.hash.replace(/^#/, "");
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : hash;
  const params = new URLSearchParams(query);
  const projectId = params.get("pid") || params.get("project_id") || "";
  const teamId = params.get("tid") || params.get("team_id") || "";
  if (!projectId) throw new Error("链接里没有项目 id（pid），请打开具体项目后再复制地址");
  return { projectId, teamId };
}

function cleanCookie(raw: unknown): string {
  let cookie = String(raw == null ? "" : raw).trim();
  /* A full "Copy as cURL" is the easiest thing to grab from DevTools; pull
     the Cookie header out of it before cleaning. */
  if (/(^|\s)(curl|--header|-H)\b/i.test(cookie)) {
    const header = cookie.match(/(?:-H|--header)\s+['"]\s*cookie\s*:\s*([^'"]+)['"]/i) ||
      cookie.match(/cookie\s*:\s*([^\r\n'"]+)/i);
    if (header) cookie = header[1];
  }
  /* People often paste "Cookie: …", a quoted value, or a multi-line copy. */
  cookie = cookie.replace(/^cookie\s*:\s*/i, "").trim();
  cookie = cookie.replace(/^["']+|["']+$/g, "").trim();
  cookie = cookie.replace(/\s*\r?\n\s*/g, " ").trim();
  if (!cookie) throw new Error("缺少蓝湖 Cookie：登录 lanhuapp.com 后从开发者工具任意请求里复制整段 Cookie");
  if (!/=/.test(cookie)) throw new Error("Cookie 格式不对：需要复制 Request Headers 里的整段 name=value; name2=value2");
  if (cookie.length < 20) throw new Error("Cookie 太短，可能只复制了一部分，请复制整段");
  if (cookie.length > 8000) throw new Error("蓝湖 Cookie 过长");
  return cookie;
}

function imageHostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "lanhuapp.com" || host.endsWith(".lanhuapp.com") ||
    host.endsWith(".aliyuncs.com") || host.endsWith(".lhcdn.com") || host.endsWith(".lanhu.com");
}

function safeImageUrl(raw: string): string {
  const url = new URL(String(raw || ""));
  if (url.protocol !== "https:") throw new Error("图片地址必须是 https");
  if (url.username || url.password) throw new Error("图片地址不能带账号密码");
  if (url.port && url.port !== "443") throw new Error("图片地址只允许 443 端口");
  if (!imageHostAllowed(url.hostname)) throw new Error("不支持的图片主机");
  /* Prefer the original instead of the list thumbnail, but never drop an OSS
     signature: those URLs are rejected once their query is stripped. */
  if (url.searchParams.has("x-oss-process") &&
    !url.searchParams.has("Signature") && !url.searchParams.has("Expires") &&
    !url.searchParams.has("OSSAccessKeyId")) {
    url.searchParams.delete("x-oss-process");
  }
  return url.toString();
}

function isLanhuApi(target: string): boolean {
  try {
    return /(^|\.)lanhuapp\.com$/i.test(new URL(target).hostname);
  } catch (error) {
    return false;
  }
}

/* Where a request to Lanhu may go: https on 443, a host of Lanhu's own or of
   its picture CDN. It is checked before the request is sent and again for
   every redirect (fetchChecked), so a picture or an API answer that leads to
   another host, or down to plain http, is refused instead of followed. */
function lanhuTargetAllowed(url: URL): boolean {
  return url.protocol === "https:" && !url.username && !url.password &&
    (!url.port || url.port === "443") && imageHostAllowed(url.hostname);
}

/* The Cookie is Lanhu's login: it goes to Lanhu's own API and to no other host,
   not even one a redirect from there names. */
function lanhuHeaders(url: URL, cookie: string, extra: Record<string, string>): Record<string, string> {
  return { ...LANHU_HEADERS, ...extra, ...(cookie && isLanhuApi(url.href) ? { Cookie: cookie } : {}) };
}

async function fetchResponse(target: string, cookie: string, accept = "application/json"): Promise<Response> {
  let lastStatus = "";
  /* Only Lanhu's own API needs the Cookie and the request spacing. Layer
     pictures live on OSS/CDN hosts, where a burst of parallel reads is normal
     and the Cookie must not be forwarded. */
  const api = isLanhuApi(target);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    /* Lanhu's WAF answers rapid parallel calls with 418/429; keep at least a
       quarter second between requests and back off twice when it happens. */
    if (api) {
      const wait = Math.max(0, 260 - (Date.now() - lastLanhuAt));
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      lastLanhuAt = Date.now();
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const response = await fetchChecked(target, {
        allow: lanhuTargetAllowed,
        headers: (url) => lanhuHeaders(url, cookie, { Accept: accept }),
        signal: controller.signal
      });
      if (response.status === 418 || response.status === 429) {
        lastStatus = "HTTP " + response.status;
        await new Promise((resolve) => setTimeout(resolve, 1500 + 1500 * attempt));
        continue;
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("蓝湖限制了请求频率（" + (lastStatus || "HTTP 418") + "），请等 1–2 分钟再试");
}

async function fetchJson(target: string, cookie: string, what: string): Promise<any> {
  const response = await fetchResponse(target, cookie);
  if (response.status === 401 || response.status === 403) {
    throw new Error("蓝湖登录已过期，请重新复制 Cookie");
  }
  if (!response.ok) throw new Error(what + "读取失败（HTTP " + response.status + "）");
  const text = await response.text();
  if (text.length > MAX_SCHEMA_BYTES) throw new Error(what + "数据过大，无法导入");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(what + "返回的不是 JSON，Cookie 可能已经过期");
  }
}

async function postLanhuJson(pathname: string, cookie: string, body: unknown, what: string): Promise<any> {
  const target = LANHU_BASE + pathname;
  const wait = Math.max(0, 260 - (Date.now() - lastLanhuAt));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  lastLanhuAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    const response = await fetchChecked(target, {
      allow: lanhuTargetAllowed,
      method: "POST",
      headers: (url) => lanhuHeaders(url, cookie, { "content-type": "application/json", "real-path": "/item" }),
      body: JSON.stringify(body || {}),
      signal: controller.signal
    });
    if (response.status === 401 || response.status === 403) throw new Error("蓝湖登录已过期，请重新复制 Cookie");
    if (!response.ok) throw new Error(what + "读取失败（HTTP " + response.status + "）");
    const text = await response.text();
    if (text.length > MAX_SCHEMA_BYTES) throw new Error(what + "数据过大，无法导入");
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(what + "返回的不是 JSON，Cookie 可能已经过期");
    }
  } finally {
    clearTimeout(timer);
  }
}

function sniffImageType(bytes: Buffer): string {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (bytes.length > 3 && bytes.subarray(0, 3).toString("ascii") === "GIF") return "image/gif";
  return "application/octet-stream";
}

export function lanhuRoutes(app: FastifyInstance, ctx: Context) {
  /* The desktop demo runs on 127.0.0.1 with local projects and often has no
     cloud session. Allow that exact setup to use the proxy without a token;
     a server bound to 0.0.0.0 (the team deployment) still requires login. */
  const loopbackHost = (() => {
    const host = String(ctx.config.host || "").toLowerCase();
    return host === "127.0.0.1" || host === "::1" || host === "localhost";
  })();

  async function caller(req: Parameters<typeof bearerToken>[0]) {
    const user = await ctx.auth.userFromToken(bearerToken(req));
    if (user) return user;
    return loopbackHost ? { id: "local" } : null;
  }

  const TEAM_TREE_MAX_DEPTH = 8;
  const TEAM_TREE_MAX_PROJECTS = 500;
  const TEAM_TREE_MAX_FOLDERS = 500;
  const TEAM_TREE_MAX_REQUESTS = 1000;
  const TEAM_TREE_PAGE_SIZE = 100;

  function isLanhuFolder(item: any): boolean {
    return Boolean(item && (item.sourceType === "folder" || item.sourceType === "dc_folder" || item.type === "folder"));
  }

  async function listLanhuDirectory(teamId: string, cookie: string, folderId: string) {
    const projects: Array<Record<string, unknown>> = [];
    const folders: Array<Record<string, unknown>> = [];
    const seenFolders = new Set<string>();
    const seenProjects = new Set<string>();
    let requests = 0;
    let truncated = false;

    async function walk(id: string, path: string[], depth: number): Promise<void> {
      if (depth > TEAM_TREE_MAX_DEPTH || requests >= TEAM_TREE_MAX_REQUESTS) {
        truncated = true;
        return;
      }
      let pageNo = 1;
      while (requests < TEAM_TREE_MAX_REQUESTS) {
        requests += 1;
        const payload = await postLanhuJson(
          "/workbench/api/workbench/abstractfile/list",
          cookie,
          { tenantId: teamId, fid: id, pageNo, pageSize: TEAM_TREE_PAGE_SIZE },
          "蓝湖团队目录"
        );
        if (!payload || (payload.code !== "00000" && payload.code !== 0)) {
          throw new Error((payload && (payload.msg || payload.message)) || "蓝湖目录读取失败，请检查 Cookie 和团队权限");
        }
        const result = payload.result || payload.data || {};
        const rows: any[] = Array.isArray(result) ? result : Array.isArray(result.list) ? result.list : [];
        for (const item of rows) {
          const sourceId = String(item.sourceId || item.id || "");
          if (!sourceId) continue;
          if (isLanhuFolder(item)) {
            if (seenFolders.has(sourceId)) continue;
            if (folders.length >= TEAM_TREE_MAX_FOLDERS) {
              truncated = true;
              return;
            }
            seenFolders.add(sourceId);
            const name = decodeEntities(item.sourceName || item.name || "未命名文件夹");
            folders.push({ id: sourceId, name, path: path.join(" / ") });
            await walk(sourceId, path.concat(name), depth + 1);
            if (truncated) return;
          } else if (item.sourceType === "dc_prj") {
            if (seenProjects.has(sourceId)) continue;
            if (projects.length >= TEAM_TREE_MAX_PROJECTS) {
              truncated = true;
              return;
            }
            seenProjects.add(sourceId);
            projects.push({
              id: sourceId,
              name: decodeEntities(item.sourceName || "未命名项目"),
              thumbnail: String(item.sourceThumbnail || ""),
              updatedAt: String(item.updateTime || ""),
              folderId: id,
              folderPath: path.join(" / ")
            });
          }
        }
        const total = Number(result.total || result.totalCount || rows.length);
        if (rows.length < TEAM_TREE_PAGE_SIZE || pageNo * TEAM_TREE_PAGE_SIZE >= total) break;
        pageNo += 1;
      }
      if (requests >= TEAM_TREE_MAX_REQUESTS) truncated = true;
    }

    await walk(folderId || "all", [], 0);
    return { projects, folders, truncated };
  }

  app.post<{ Body: { teamId?: string; cookie?: string; folderId?: string } }>("/api/lanhu/team-tree", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录蓝兔账号", "unauthorized");
    const teamId = String((req.body || {}).teamId || "").trim();
    if (!teamId) return fail(reply, 400, "缺少蓝湖团队 id", "bad_team");
    let cookie: string;
    try {
      cookie = cleanCookie((req.body || {}).cookie);
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_cookie");
    }
    const folderId = String((req.body || {}).folderId || "all").trim() || "all";
    try {
      return reply.send(await listLanhuDirectory(teamId, cookie, folderId));
    } catch (error) {
      return fail(reply, 502, (error as Error).message, "lanhu_error");
    }
  });

  app.post<{ Body: { cookie?: string } }>("/api/lanhu/teams", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录蓝兔账号后才能读取蓝湖团队", "unauthorized");
    let cookie: string;
    try {
      cookie = cleanCookie((req.body || {}).cookie);
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_cookie");
    }
    try {
      const payload = await fetchJson(LANHU_BASE + "/api/account/user_teams", cookie, "蓝湖团队");
      const code = payload && payload.code;
      if (!payload || (code !== "00000" && code !== 0)) {
        const message = (payload && (payload.msg || payload.message)) || "没有返回团队数据";
        return fail(reply, 502, "蓝湖拒绝了这次读取：" + message + "。请确认 Cookie 未过期。", "lanhu_error");
      }
      const result = payload.result || payload.data || [];
      const rawList = Array.isArray(result) ? result : Array.isArray(result.teams) ? result.teams : [];
      const teams = rawList.map((team: any) => {
        let role = team.role;
        if (role && typeof role === "object") role = role.display || role.name || role.value || "";
        return {
          id: String(team.team_id || team.id || ""),
          name: decodeEntities(team.team_name || team.name || "蓝湖团队"),
          role: role ? String(role) : "",
          memberCount: Number(team.member_num || team.member_count) || 0
        };
      }).filter((team: { id: string }) => team.id);
      return reply.send({ teams });
    } catch (error) {
      return fail(reply, 502, (error as Error).message, "lanhu_error");
    }
  });

  app.post<{ Body: { teamId?: string; cookie?: string } }>("/api/lanhu/team-projects", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录蓝兔账号后才能读取蓝湖项目", "unauthorized");
    const teamId = String((req.body || {}).teamId || "").trim();
    if (!teamId) return fail(reply, 400, "缺少蓝湖团队 id", "bad_team");
    let cookie: string;
    try {
      cookie = cleanCookie((req.body || {}).cookie);
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_cookie");
    }
    try {
      const payload = await postLanhuJson(
        "/workbench/api/workbench/abstractfile/list",
        cookie,
        { tenantId: teamId, fid: "all" },
        "蓝湖项目列表"
      );
      const code = payload && payload.code;
      if (!payload || (code !== "00000" && code !== 0)) {
        const message = (payload && (payload.msg || payload.message)) || "没有返回项目数据";
        return fail(reply, 502, "蓝湖拒绝了这次读取：" + message + "。请确认 Cookie 未过期。", "lanhu_error");
      }
      const result = payload.result || payload.data || [];
      const rawList = Array.isArray(result) ? result : Array.isArray(result.list) ? result.list : [];
      const projects = rawList
        .filter((item: any) => item && item.sourceType === "dc_prj")
        .map((item: any) => ({
          id: String(item.sourceId || ""),
          name: decodeEntities(item.sourceName || "蓝湖项目"),
          thumbnail: String(item.sourceThumbnail || ""),
          updatedAt: String(item.updateTime || "")
        }))
        .filter((item: { id: string }) => item.id);
      return reply.send({ projects, total: projects.length });
    } catch (error) {
      return fail(reply, 502, (error as Error).message, "lanhu_error");
    }
  });

  app.post<{ Body: { url?: string; cookie?: string } }>("/api/lanhu/project", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录蓝兔账号后才能导入蓝湖项目", "unauthorized");
    let parsed;
    try {
      parsed = parseProjectUrl(String((req.body || {}).url || ""));
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_url");
    }
    let cookie;
    try {
      cookie = cleanCookie((req.body || {}).cookie);
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_cookie");
    }
    const query = new URLSearchParams({
      project_id: parsed.projectId,
      dds_status: "1",
      position: "1",
      show_cb_src: "1",
      comment: "1"
    });
    if (parsed.teamId) query.set("team_id", parsed.teamId);
    try {
      const payload = await fetchJson(LANHU_BASE + "/api/project/images?" + query.toString(), cookie, "蓝湖项目");
      if (!payload || payload.code !== "00000") {
        const code = payload && payload.code ? "[" + payload.code + "] " : "";
        const message = (payload && (payload.msg || payload.message)) || "没有返回项目数据";
        return fail(reply, 502, "蓝湖拒绝了这次读取：" + code + message + "。请确认 Cookie 未过期、复制的是 Request Headers 里的整段 Cookie。", "lanhu_error");
      }
      const data = payload.data || {};
      const images = Array.isArray(data.images) ? data.images
        : Array.isArray(data.list) ? data.list
          : Array.isArray(data) ? data : [];
      let sectors: Array<{ id: string; name: string; parentId: string; order: number; imageIds: string[] }> = [];
      try {
        const sectorPayload = await fetchJson(LANHU_BASE + "/api/project/project_sectors?project_id=" + encodeURIComponent(parsed.projectId), cookie, "蓝湖项目分组");
        const sectorData = sectorPayload && (sectorPayload.data || sectorPayload.result) || {};
        const rawSectors = Array.isArray(sectorData.sectors) ? sectorData.sectors : [];
        sectors = rawSectors.map((sector: any) => ({
          id: String(sector.id || ""),
          name: decodeEntities(sector.name || "未命名分组"),
          parentId: String(sector.parent_id || sector.parentId || ""),
          order: Number(sector.order || 0),
          imageIds: (Array.isArray(sector.images) ? sector.images : []).map(String)
        })).filter((sector: { id: string }) => sector.id);
      } catch (error) { /* grouping is optional; keep the design import usable */ }
      const sectorByImage: Record<string, { id: string; name: string; parentId: string; order: number; imageIds: string[] }> = {};
      sectors.forEach(function (sector) {
        sector.imageIds.forEach(function (imageId) { sectorByImage[imageId] = sector; });
      });
      const designs = images.slice(0, MAX_DESIGNS).map((image: any) => {
        let url = String(image.url || image.cover || image.thumb || image.preview ||
          image.image_url || image.thumbnail || image.previewUrl || "");
        if (url.indexOf("//") === 0) url = "https:" + url;
        else if (url && url.charAt(0) === "/") url = LANHU_BASE + url;
        const sector = sectorByImage[String(image.id)] || null;
        return {
          id: String(image.id),
          name: decodeEntities(image.name || "未命名设计"),
          width: Number(image.width) || 0,
          height: Number(image.height) || 0,
          url,
          updatedAt: image.update_time || "",
          sectorId: sector ? sector.id : "",
          sectorName: sector ? sector.name : "",
          sectorParentId: sector ? sector.parentId : "",
          sectorOrder: sector ? sector.order : 0
        };
      });
      return reply.send({
        project: {
          id: parsed.projectId,
          teamId: parsed.teamId,
          name: decodeEntities(data.name || data.project_name || "蓝湖项目")
        },
        designs,
        sectors,
        truncated: Math.max(0, images.length - designs.length)
      });
    } catch (error) {
      return fail(reply, 502, (error as Error).message, "lanhu_error");
    }
  });

  app.post<{ Body: { url?: string; cookie?: string; designId?: string } }>("/api/lanhu/design", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录蓝兔账号后才能导入蓝湖项目", "unauthorized");
    let parsed;
    try {
      parsed = parseProjectUrl(String((req.body || {}).url || ""));
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_url");
    }
    let cookie;
    try {
      cookie = cleanCookie((req.body || {}).cookie);
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_cookie");
    }
    const designId = String((req.body || {}).designId || "").trim();
    if (!designId) return fail(reply, 400, "缺少设计图 id", "bad_design");
    const query = new URLSearchParams({
      dds_status: "1",
      image_id: designId,
      project_id: parsed.projectId
    });
    if (parsed.teamId) query.set("team_id", parsed.teamId);
    try {
      const payload = await fetchJson(LANHU_BASE + "/api/project/image?" + query.toString(), cookie, "蓝湖设计图");
      if (!payload || payload.code !== "00000") {
        const code = payload && payload.code ? "[" + payload.code + "] " : "";
        const message = (payload && (payload.msg || payload.message)) || "没有读到这张设计图";
        return fail(reply, 502, "蓝湖拒绝了这次读取：" + code + message + "。请确认 Cookie 未过期。", "lanhu_error");
      }
      const versions = (payload.result && (payload.result.versions || payload.result.version_list)) || [];
      const latest = versions[0] || {};
      const result = payload.result || {};
      let imageUrl = String(result.url || result.image_url || result.cover ||
        (latest && (latest.image_url || latest.url)) || "");
      if (imageUrl.indexOf("//") === 0) imageUrl = "https:" + imageUrl;
      else if (imageUrl && imageUrl.charAt(0) === "/") imageUrl = LANHU_BASE + imageUrl;
      let schema: any = null;
      if (latest.json_url) {
        const schemaUrl = new URL(String(latest.json_url), LANHU_BASE);
        if (schemaUrl.protocol !== "https:" || schemaUrl.username || schemaUrl.password ||
          (schemaUrl.port && schemaUrl.port !== "443") || !imageHostAllowed(schemaUrl.hostname)) {
          throw new Error("图层数据地址不在蓝湖域名内，已拒绝读取");
        }
        schema = await fetchJson(schemaUrl.toString(), cookie, "图层数据");
      }
      return reply.send({
        designId, schema, imageUrl,
        source: schema ? (Array.isArray(schema.info) ? "lanhu" : (schema.artboard || schema.board ? "sketch" : "dds")) : "none"
      });
    } catch (error) {
      return fail(reply, 502, (error as Error).message, "lanhu_error");
    }
  });

  app.get<{ Querystring: { url?: string; process?: string } }>("/api/lanhu/image", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录蓝兔账号后才能导入蓝湖项目", "unauthorized");
    let target;
    try {
      target = safeImageUrl(String((req.query || {}).url || ""));
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_image");
    }
    /* The Cookie is what the import needed. A layer picture lies on a CDN that
       answers without it, so a person who has none saved still reads one; a
       Cookie that is sent has to be whole all the same. */
    let cookie = "";
    if (req.headers["x-lanhu-cookie"]) {
      try {
        cookie = cleanCookie(req.headers["x-lanhu-cookie"]);
      } catch (error) {
        return fail(reply, 400, (error as Error).message, "bad_cookie");
      }
    }
    /* Lanhu's own viewer asks OSS for a q90 WebP cover. Re-encoding the PNG in
       the browser softened text, so reuse the same conversion it uses. */
    const requested = String((req.query || {}).process || "");
    const processExpr = requested === "cover" ? "image/quality,q_90/format,webp" : "";
    try {
      const original = target;
      let response;
      if (processExpr && !/[?&]x-oss-process=/.test(target)) {
        const joiner = target.indexOf("?") > -1 ? "&" : "?";
        response = await fetchResponse(target + joiner + "x-oss-process=" + processExpr, cookie, "image/*");
        if (!response.ok) response = await fetchResponse(original, cookie, "image/*");
      } else {
        response = await fetchResponse(target, cookie, "image/*");
      }
      if (!response.ok) return fail(reply, 502, "蓝湖图片读取失败（HTTP " + response.status + "）", "lanhu_error");
      const declared = Number(response.headers.get("content-length") || 0);
      if (declared > MAX_IMAGE_BYTES) return fail(reply, 413, "图片过大，无法导入", "too_large");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_IMAGE_BYTES) return fail(reply, 413, "图片过大，无法导入", "too_large");
      const upstream = String(response.headers.get("content-type") || "");
      const type = upstream && upstream !== "application/octet-stream" ? upstream : sniffImageType(bytes);
      return reply
        .header("content-type", type)
        .header("cache-control", "no-store")
        .send(bytes);
    } catch (error) {
      return fail(reply, 502, (error as Error).message, "lanhu_error");
    }
  });
}

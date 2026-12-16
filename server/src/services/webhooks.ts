import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import type { WebhookDeliveryRow, WebhookRow } from "../types";
import type { webhooksRepo } from "../repositories/webhooks";

/* Project webhooks: comment/design/version/file events are POSTed to one URL.
   Deliveries are asynchronous, signed with HMAC-SHA256, retried twice, and
   refuse private/loopback/metadata targets unless WEBHOOK_ALLOW_PRIVATE=1. */

const KNOWN_EVENTS = [
  "comment.created",
  "comment.approved",
  "comment.resolved",
  "comment.reopened",
  "design.saved",
  "design.restored",
  "file.uploaded"
];
const DEFAULT_EVENTS = ["comment.created", "design.saved", "design.restored"];
const FORMATS = ["generic", "feishu", "wecom", "dingtalk"];
const EVENT_LABELS: Record<string, string> = {
  "comment.created": "新评论",
  "comment.approved": "评论通过",
  "comment.resolved": "评论解决",
  "comment.reopened": "评论重新打开",
  "design.saved": "设计稿更新",
  "design.restored": "版本恢复",
  "file.uploaded": "文件上传",
  "webhook.test": "Webhook 测试"
};
const MAX_ATTEMPTS = 3;
const MAX_QUEUE = 100;

export class WebhookError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface WebhookInput {
  url?: string;
  secret?: string;
  events?: string[];
  format?: string;
  enabled?: boolean;
  notifyFailures?: boolean;
}

export interface WebhookProject {
  id: string;
  name: string;
  teamId?: string;
}

function ipv4Parts(address: string): number[] | null {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return parts;
}

function isPrivateV4(address: string) {
  const parts = ipv4Parts(address);
  if (!parts) return false;
  const [a, b, c] = parts;
  return a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224;
}

function isPrivateV6(address: string) {
  const lower = address.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(lower)) return true;
  if (lower.startsWith("2001:db8")) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return isPrivateV4(mapped[1]);
  return false;
}

function isPrivateAddress(address: string) {
  const version = net.isIP(address);
  if (version === 4) return isPrivateV4(address);
  if (version === 6) return isPrivateV6(address);
  return true;
}

function isMetadataAddress(address: string) {
  const lower = address.toLowerCase();
  return lower === "169.254.169.254" ||
    lower === "169.254.170.2" ||
    lower === "fd00:ec2::254" ||
    lower === "metadata.google.internal";
}

function signature(secret: string, body: string) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
}

export function createWebhookService(deps: {
  repo: ReturnType<typeof webhooksRepo>;
  publicBase?: string;
  onFailure?: (
    project: WebhookProject,
    failure: {
      deliveryId: string;
      event: string;
      eventLabel: string;
      status: number;
      attempts: number;
      durationMs: number;
      error: string;
    }
  ) => Promise<void>;
}) {
  const allowPrivate = process.env.WEBHOOK_ALLOW_PRIVATE === "1";
  const timeoutMs = Math.max(1000, Number(process.env.WEBHOOK_TIMEOUT_MS) || 5000);
  const retryBase = Math.max(50, Number(process.env.WEBHOOK_RETRY_MS) || 2000);
  const publicBase = String(deps.publicBase || process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");

  const queue: Array<() => void> = [];
  let active = 0;
  const failureNotifiedAt = new Map<string, number>();
  const FAILURE_NOTICE_MS = 10 * 60 * 1000;

  function schedule(task: () => Promise<void>) {
    if (queue.length >= MAX_QUEUE) return;
    queue.push(() => { task().catch(() => undefined); });
    drain();
  }

  function drain() {
    while (active < 2 && queue.length) {
      const task = queue.shift();
      if (!task) return;
      active += 1;
      Promise.resolve()
        .then(task)
        .catch(() => undefined)
        .finally(() => {
          active -= 1;
          drain();
        });
    }
  }

  async function assertSafeUrl(raw: string) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch (error) {
      throw new WebhookError(400, "Webhook URL 无效", "bad_webhook");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new WebhookError(400, "Webhook 只支持 http/https", "bad_webhook");
    }
    if (url.username || url.password) {
      throw new WebhookError(400, "Webhook URL 不能包含账号密码", "bad_webhook");
    }
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!host) throw new WebhookError(400, "Webhook 域名无效", "bad_webhook");
    if (isMetadataAddress(host)) {
      throw new WebhookError(400, "Webhook 不能指向云元数据地址", "bad_webhook");
    }
    let addresses: Array<{ address: string }> = [];
    try {
      addresses = await dns.lookup(host, { all: true, verbatim: true });
    } catch (error) {
      throw new WebhookError(400, "Webhook 域名无法解析", "bad_webhook");
    }
    if (!addresses.length) throw new WebhookError(400, "Webhook 域名没有可用地址", "bad_webhook");
    for (const item of addresses) {
      if (isMetadataAddress(item.address)) {
        throw new WebhookError(400, "Webhook 不能指向云元数据地址", "bad_webhook");
      }
      if (!allowPrivate && isPrivateAddress(item.address)) {
        throw new WebhookError(400, "默认不允许 Webhook 指向内网地址；需要内网推送时设置 WEBHOOK_ALLOW_PRIVATE=1", "bad_webhook");
      }
    }
    return url;
  }

  function publicConfig(row: WebhookRow | undefined | null) {
    if (!row) return null;
    return {
      url: row.url,
      secret: row.secret,
      events: row.events ? row.events.split(",").filter(Boolean) : [],
      format: row.format,
      enabled: Boolean(row.enabled),
      notifyFailures: row.notify_failures === 1,
      lastStatus: row.last_status,
      lastError: row.last_error,
      lastAt: row.last_at,
      updatedAt: row.updated_at
    };
  }

  async function get(projectId: string) {
    return publicConfig(await deps.repo.byProject(projectId));
  }

  async function save(projectId: string, input: WebhookInput) {
    const url = String(input.url || "").trim();
    if (!url) throw new WebhookError(400, "请填写 Webhook URL", "bad_webhook");
    await assertSafeUrl(url);
    const existing = await deps.repo.byProject(projectId);
    const format = FORMATS.indexOf(String(input.format || "")) > -1
      ? String(input.format)
      : existing ? existing.format : "generic";
    const events = Array.isArray(input.events)
      ? input.events.filter((event) => KNOWN_EVENTS.indexOf(event) > -1)
      : existing
        ? existing.events.split(",").filter(Boolean)
        : DEFAULT_EVENTS.slice();
    const secret = input.secret === undefined
      ? existing ? existing.secret : ""
      : String(input.secret || "").slice(0, 200);
    const enabled = input.enabled === undefined
      ? existing ? existing.enabled : 1
      : input.enabled ? 1 : 0;
    const notifyFailures = input.notifyFailures === undefined
      ? existing ? existing.notify_failures : 1
      : input.notifyFailures ? 1 : 0;
    const at = new Date().toISOString();
    const row = await deps.repo.save({
      project_id: projectId,
      url,
      secret,
      events: events.join(","),
      format,
      enabled,
      notify_failures: notifyFailures,
      created_at: existing ? existing.created_at : at,
      updated_at: at,
      last_status: existing ? existing.last_status : null,
      last_error: existing ? existing.last_error : null,
      last_at: existing ? existing.last_at : null
    });
    return publicConfig(row);
  }

  async function remove(projectId: string) {
    return deps.repo.remove(projectId);
  }

  function summary(project: WebhookProject, event: string, data: Record<string, unknown>) {
    const lines = ["【云图】" + project.name, EVENT_LABELS[event] || event];
    if (data.name) lines.push("设计稿：" + data.name);
    else if (data.designId) lines.push("设计稿：" + data.designId);
    if (data.excerpt) lines.push("评论：" + data.excerpt);
    if (data.version) lines.push("版本：" + data.version);
    if (data.fileName) lines.push("文件：" + data.fileName);
    if (data.by) lines.push("操作人：" + data.by);
    if (publicBase) lines.push(publicBase + "/#/item/project/stage?pid=" + encodeURIComponent(project.id));
    return lines.join("\n");
  }

  function publicDelivery(row: WebhookDeliveryRow) {
    return {
      id: row.id,
      event: row.event,
      status: row.status,
      ok: row.ok === 1,
      attempts: row.attempts,
      durationMs: row.duration_ms,
      error: row.error || "",
      at: row.created_at
    };
  }

  async function remember(
    projectId: string,
    id: string,
    event: string,
    status: number,
    ok: boolean,
    attempts: number,
    durationMs: number,
    error: string,
    body: string,
    at: string
  ) {
    try {
      await deps.repo.recordDelivery({
        id,
        project_id: projectId,
        event,
        status,
        ok: ok ? 1 : 0,
        attempts,
        duration_ms: durationMs,
        error: error.slice(0, 300),
        body,
        created_at: at
      });
    } catch (recordError) {
      /* Delivery history must never break the action that triggered it. */
    }
  }

  function bodyWithId(body: string, id: string) {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && parsed.id) {
        parsed.id = id;
        return JSON.stringify(parsed);
      }
    } catch (error) {
      /* Feishu/wecom bodies are JSON too, but may not carry an id. */
    }
    return body;
  }

  function formatBody(row: WebhookRow, project: WebhookProject, event: string, payload: Record<string, unknown>, data: Record<string, unknown>) {
    if (row.format === "feishu") {
      return JSON.stringify({ msg_type: "text", content: { text: summary(project, event, data) } });
    }
    if (row.format === "wecom" || row.format === "dingtalk") {
      return JSON.stringify({ msgtype: "text", text: { content: summary(project, event, data) } });
    }
    return JSON.stringify(payload);
  }

  async function post(row: WebhookRow, event: string, deliveryId: string, body: string) {
    await assertSafeUrl(row.url);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "user-agent": "Yuntu-Webhook/1.0",
      "x-yuntu-event": event,
      "x-yuntu-delivery": deliveryId
    };
    if (row.secret) headers["x-yuntu-signature"] = signature(row.secret, body);
    const response = await fetch(row.url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await response.text().catch(() => "");
    return { ok: response.ok, status: response.status, text: text.slice(0, 300) };
  }

  async function deliver(
    row: WebhookRow,
    project: WebhookProject,
    event: string,
    deliveryId: string,
    body: string,
    attempt: number,
    started: number
  ) {
    const at = new Date().toISOString();
    try {
      const result = await post(row, event, deliveryId, body);
      if (result.ok) {
        failureNotifiedAt.delete(row.project_id);
        await remember(row.project_id, deliveryId, event, result.status, true, attempt, Date.now() - started, "", body, at);
        await deps.repo.result(row.project_id, result.status, "", at);
        return;
      }
      const failure = Object.assign(new Error("HTTP " + result.status + (result.text ? " " + result.text : "")), {
        httpStatus: result.status
      });
      throw failure;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt < MAX_ATTEMPTS) {
        const delay = retryBase * Math.pow(2, attempt - 1);
        const timer = setTimeout(() => {
          schedule(() => deliver(row, project, event, deliveryId, body, attempt + 1, started));
        }, delay);
        if (typeof (timer as NodeJS.Timeout).unref === "function") (timer as NodeJS.Timeout).unref();
        return;
      }
      const status = Number((error as { httpStatus?: number }).httpStatus) || 0;
      const durationMs = Date.now() - started;
      await remember(row.project_id, deliveryId, event, status, false, attempt, durationMs, message, body, at);
      await deps.repo.result(row.project_id, status, message.slice(0, 300), at).catch(() => undefined);
      const lastNotice = failureNotifiedAt.get(row.project_id) || 0;
      if (deps.onFailure && row.notify_failures === 1 && Date.now() - lastNotice >= FAILURE_NOTICE_MS) {
        failureNotifiedAt.set(row.project_id, Date.now());
        try {
          await deps.onFailure(project, {
            deliveryId,
            event,
            eventLabel: EVENT_LABELS[event] || event,
            status,
            attempts: attempt,
            durationMs,
            error: message
          });
        } catch (notifyError) {
          /* A notification must not break delivery bookkeeping. */
        }
      }
    }
  }

  async function emit(project: WebhookProject, event: string, data: Record<string, unknown>) {
    try {
      const row = await deps.repo.byProject(project.id);
      if (!row || !row.enabled) return;
      const events = row.events ? row.events.split(",") : [];
      if (events.indexOf(event) === -1) return;
      const deliveryId = "wh_" + crypto.randomBytes(9).toString("base64url");
      const payload = {
        id: deliveryId,
        event,
        project: { id: project.id, name: project.name },
        data,
        at: new Date().toISOString()
      };
      const body = formatBody(row, project, event, payload, data);
      const started = Date.now();
      schedule(() => deliver(row, project, event, deliveryId, body, 1, started));
    } catch (error) {
      /* A webhook must never break the action that triggered it. */
    }
  }

  async function test(project: WebhookProject) {
    const row = await deps.repo.byProject(project.id);
    if (!row) throw new WebhookError(400, "还没有配置 Webhook", "no_webhook");
    const deliveryId = "wh_test_" + crypto.randomBytes(6).toString("base64url");
    const data = { message: "云图 Webhook 测试" };
    const payload = {
      id: deliveryId,
      event: "webhook.test",
      project: { id: project.id, name: project.name },
      data,
      at: new Date().toISOString()
    };
    const body = formatBody(row, project, "webhook.test", payload, data);
    const started = Date.now();
    const at = new Date().toISOString();
    try {
      const result = await post(row, "webhook.test", deliveryId, body);
      const error = result.ok ? "" : "HTTP " + result.status + (result.text ? " " + result.text : "");
      await remember(project.id, deliveryId, "webhook.test", result.status, result.ok, 1, Date.now() - started, error, body, at);
      await deps.repo.result(project.id, result.status, result.ok ? "" : result.text, at);
      return { ok: result.ok, status: result.status, error };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await remember(project.id, deliveryId, "webhook.test", 0, false, 1, Date.now() - started, message, body, at);
      await deps.repo.result(project.id, 0, message.slice(0, 300), at).catch(() => undefined);
      return { ok: false, status: 0, error: message };
    }
  }

  async function deliveries(projectId: string, limit = 20, filters?: { event?: string; ok?: number }) {
    const rows = await deps.repo.listDeliveries(projectId, Math.max(1, Math.min(50, limit)), filters);
    return rows.map(publicDelivery);
  }

  async function clearDeliveries(projectId: string) {
    return deps.repo.clearDeliveries(projectId);
  }

  async function resend(project: WebhookProject, deliveryId: string) {
    const row = await deps.repo.byProject(project.id);
    if (!row) throw new WebhookError(400, "还没有配置 Webhook", "no_webhook");
    const original = await deps.repo.deliveryById(project.id, deliveryId);
    if (!original) throw new WebhookError(404, "投递记录不存在", "delivery_not_found");
    const newId = "wh_" + crypto.randomBytes(9).toString("base64url");
    const body = bodyWithId(original.body, newId);
    const started = Date.now();
    const at = new Date().toISOString();
    try {
      const result = await post(row, original.event, newId, body);
      const error = result.ok ? "" : "HTTP " + result.status + (result.text ? " " + result.text : "");
      await remember(project.id, newId, original.event, result.status, result.ok, 1, Date.now() - started, error, body, at);
      await deps.repo.result(project.id, result.status, result.ok ? "" : result.text, at);
      return { ok: result.ok, status: result.status, error, deliveryId: newId, event: original.event };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await remember(project.id, newId, original.event, 0, false, 1, Date.now() - started, message, body, at);
      await deps.repo.result(project.id, 0, message.slice(0, 300), at).catch(() => undefined);
      return { ok: false, status: 0, error: message, deliveryId: newId, event: original.event };
    }
  }

  return { get, save, remove, emit, test, deliveries, clearDeliveries, resend, publicConfig };
}

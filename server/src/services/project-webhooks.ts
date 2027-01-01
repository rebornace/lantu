import { now } from "../db";
import { WebhookError } from "./webhooks";
import type { createWebhookService } from "./webhooks";
import type { eventsRepo } from "../repositories/collab";

/* A project's webhook as its managers see it: reading, saving, deleting, delivery history, resend and test, with
   one audit trail. The page, the v1 API and, through it, MCP all run these same operations. */

export type ProjectWebhookFailure = { status: number; code: string; message: string };
export type ProjectWebhookResult<T> = ({ ok: true; value: T } | { ok: false; failure: ProjectWebhookFailure });

interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

interface WebhookProject {
  id: string;
  name: string;
  team_id: string;
}

function failureOf(error: unknown): ProjectWebhookFailure | null {
  if (error instanceof WebhookError) return { status: error.status, code: error.code, message: error.message };
  return null;
}

export function createProjectWebhookService(deps: {
  webhook: Pick<ReturnType<typeof createWebhookService>, "get" | "save" | "remove" | "deliveries" | "clearDeliveries" | "resend" | "test">;
  events: Pick<ReturnType<typeof eventsRepo>, "record">;
}) {
  async function get(projectId: string): Promise<ProjectWebhookResult<{ webhook: unknown }>> {
    return { ok: true, value: { webhook: await deps.webhook.get(projectId) } };
  }

  async function save(
    actorId: string,
    project: WebhookProject,
    body: Record<string, unknown>,
    meta?: RequestMeta
  ): Promise<ProjectWebhookResult<{ webhook: unknown }>> {
    const eventList = Array.isArray(body.events) ? body.events.map((item) => String(item)) : undefined;
    try {
      const config = await deps.webhook.save(project.id, {
        url: String(body.url || ""),
        secret: body.secret === undefined ? undefined : String(body.secret || ""),
        events: eventList,
        format: body.format === undefined ? undefined : String(body.format),
        enabled: body.enabled === undefined ? undefined : Boolean(body.enabled),
        notifyFailures: body.notifyFailures === undefined ? undefined : Boolean(body.notifyFailures)
      });
      let host = "";
      try { host = new URL(String(config && config.url)).hostname; } catch (error) { host = ""; }
      const saved = config as unknown as Record<string, unknown> | null;
      await deps.events.record(actorId, "webhook.updated", {
        project: project.id,
        host,
        events: saved ? saved.events : [],
        format: saved ? saved.format : "",
        enabled: saved ? saved.enabled : false,
        notifyFailures: saved ? saved.notifyFailures : false
      }, now(), project.id, meta);
      return { ok: true, value: { webhook: config } };
    } catch (error) {
      const failure = failureOf(error);
      if (failure) return { ok: false, failure };
      throw error;
    }
  }

  async function remove(actorId: string, projectId: string, meta?: RequestMeta): Promise<ProjectWebhookResult<{ ok: true; removed: boolean }>> {
    const removed = await deps.webhook.remove(projectId);
    if (removed) await deps.events.record(actorId, "webhook.removed", { project: projectId }, now(), projectId, meta);
    return { ok: true, value: { ok: true, removed } };
  }

  async function deliveries(projectId: string, query: { limit?: unknown; event?: unknown; ok?: unknown }): Promise<ProjectWebhookResult<{ deliveries: unknown[] }>> {
    const limit = Number(query.limit) || 20;
    const event = String(query.event || "").slice(0, 60);
    const okRaw = String(query.ok === undefined ? "" : query.ok);
    const ok = okRaw === "1" ? 1 : okRaw === "0" ? 0 : undefined;
    return {
      ok: true,
      value: { deliveries: await deps.webhook.deliveries(projectId, limit, { event: event || undefined, ok }) }
    };
  }

  async function clear(actorId: string, projectId: string, meta?: RequestMeta): Promise<ProjectWebhookResult<{ ok: true; removed: number }>> {
    const removed = await deps.webhook.clearDeliveries(projectId);
    await deps.events.record(actorId, "webhook.cleared", { project: projectId, removed }, now(), projectId, meta);
    return { ok: true, value: { ok: true, removed } };
  }

  async function resend(
    actorId: string,
    project: WebhookProject,
    rawDeliveryId: string,
    meta?: RequestMeta
  ): Promise<ProjectWebhookResult<{ result: Awaited<ReturnType<ReturnType<typeof createWebhookService>["resend"]>> }>> {
    try {
      const result = await deps.webhook.resend(
        { id: project.id, name: project.name, teamId: project.team_id },
        decodeURIComponent(rawDeliveryId)
      );
      await deps.events.record(actorId, "webhook.resent", {
        project: project.id,
        deliveryId: result.deliveryId,
        event: result.event || "",
        ok: result.ok,
        status: result.status
      }, now(), project.id, meta);
      return { ok: true, value: { result } };
    } catch (error) {
      const failure = failureOf(error);
      if (failure) return { ok: false, failure };
      throw error;
    }
  }

  async function test(
    actorId: string,
    project: WebhookProject,
    meta?: RequestMeta
  ): Promise<ProjectWebhookResult<{ result: Awaited<ReturnType<ReturnType<typeof createWebhookService>["test"]>> }>> {
    try {
      const result = await deps.webhook.test({ id: project.id, name: project.name, teamId: project.team_id });
      await deps.events.record(actorId, "webhook.tested", {
        project: project.id,
        ok: result.ok,
        status: result.status
      }, now(), project.id, meta);
      return { ok: true, value: { result } };
    } catch (error) {
      const failure = failureOf(error);
      if (failure) return { ok: false, failure };
      throw error;
    }
  }

  return { get, save, remove, deliveries, clear, resend, test };
}

export type ProjectWebhookService = ReturnType<typeof createProjectWebhookService>;

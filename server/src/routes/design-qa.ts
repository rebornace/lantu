import type { FastifyReply } from "fastify";
import { fail } from "../http";
import type { Context } from "../context";
import type { ProjectRow } from "../types";

/* Shared response handling for rule-based design QA: JSON by default, or Markdown / CSV exports with an optional
   download attachment. Both the session page route and the v1 API route use the same service. */

export interface DesignQaQuery {
  boardIndex?: string;
  category?: string;
  severity?: string;
  minTouchSize?: string;
  format?: string;
  download?: string;
}

export async function sendDesignQa(
  ctx: Context,
  reply: FastifyReply,
  project: ProjectRow,
  rawDesignId: string,
  query: DesignQaQuery
): Promise<FastifyReply> {
  const format = String(query.format == null || query.format === "" ? "json" : query.format).toLowerCase();
  if (format !== "json" && format !== "markdown" && format !== "csv") {
    return fail(reply, 400, "format 只能是 json、markdown 或 csv", "bad_format");
  }
  const run = await ctx.designQaService.run(project, rawDesignId, {
    boardIndex: query.boardIndex,
    category: query.category,
    severity: query.severity,
    minTouchSize: query.minTouchSize
  });
  if (!run.ok) return fail(reply, run.failure.status, run.failure.message, run.failure.code);
  if (format === "json" && String(query.download || "") !== "1") {
    return reply.header("cache-control", "no-store").send(run.value);
  }
  const formatted = ctx.designQaService.format(run.value, format);
  if (!formatted.ok) return fail(reply, formatted.failure.status, formatted.failure.message, formatted.failure.code);
  if (String(query.download || "") === "1") {
    return reply
      .header("content-type", formatted.value.mime + "; charset=utf-8")
      .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(formatted.value.fileName))
      .header("cache-control", "no-store")
      .send(formatted.value.content);
  }
  return reply.header("cache-control", "no-store").send(formatted.value);
}

import type { FastifyInstance } from "fastify";
import { sendDesignQa, type DesignQaQuery } from "../design-qa";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* v1 route for rule-based design QA; the response handling is shared with the signed-in page route. */

export function apiDesignQaRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  app.get<{ Params: { id: string; designId: string }; Querystring: DesignQaQuery }>(
    "/api/v1/projects/:id/designs/:designId/qa",
    async (req, reply) => {
      const found = await shared.projectFor(req, reply, req.params.id);
      if (!found) return;
      return sendDesignQa(ctx, reply, found.project, req.params.designId, req.query);
    }
  );
}

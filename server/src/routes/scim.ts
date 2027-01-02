import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { publicOrigin } from "../http";
import { SCIM_CONSTANTS, type ScimFailure } from "../services/scim";
import type { Context } from "../context";

/* SCIM 2.0 provisioning endpoints. A static SCIM_TOKEN bearer token protects every route; the service maps Users to
   team members and Groups to team user groups for one configured team. */

export function scimRoutes(app: FastifyInstance, ctx: Context) {
  const service = ctx.scimService;
  const { ERROR_SCHEMA, SCIM_ACCEPT } = SCIM_CONSTANTS;

  function sendFailure(reply: FastifyReply, failure: ScimFailure) {
    const body: Record<string, unknown> = {
      schemas: [ERROR_SCHEMA],
      detail: failure.detail,
      status: String(failure.status)
    };
    if (failure.scimType) body.scimType = failure.scimType;
    return reply.code(failure.status).type(SCIM_ACCEPT).send(body);
  }

  function guard(req: FastifyRequest, reply: FastifyReply): boolean {
    const result = service.authorize(req.headers.authorization);
    if (!result.ok) {
      if (result.challenge) reply.header("www-authenticate", result.challenge);
      sendFailure(reply, { status: result.status, detail: result.detail });
      return false;
    }
    return true;
  }

  function answer(reply: FastifyReply, result: { ok: true; value: unknown } | { ok: false; failure: ScimFailure }, status = 200) {
    if (!result.ok) return sendFailure(reply, result.failure);
    return reply.code(status).header("cache-control", "no-store").type(SCIM_ACCEPT).send(result.value);
  }

  app.get("/scim/v2/ServiceProviderConfig", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, { ok: true, value: service.serviceProviderConfig(publicOrigin(req, ctx.config)) });
  });

  app.get("/scim/v2/ResourceTypes", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, { ok: true, value: service.resourceTypes() });
  });

  app.get("/scim/v2/Schemas", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, { ok: true, value: service.schemas() });
  });

  app.get<{ Querystring: { filter?: string; startIndex?: string; count?: string } }>("/scim/v2/Users", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.listUsers(req.query));
  });

  app.get<{ Params: { id: string } }>("/scim/v2/Users/:id", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.getUser(decodeURIComponent(req.params.id)));
  });

  app.post<{ Body: unknown }>("/scim/v2/Users", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.createUser(req.body), 201);
  });

  app.put<{ Params: { id: string }; Body: unknown }>("/scim/v2/Users/:id", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.replaceUser(decodeURIComponent(req.params.id), req.body));
  });

  app.patch<{ Params: { id: string }; Body: unknown }>("/scim/v2/Users/:id", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.patchUser(decodeURIComponent(req.params.id), req.body));
  });

  app.delete<{ Params: { id: string } }>("/scim/v2/Users/:id", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const result = await service.deleteUser(decodeURIComponent(req.params.id));
    if (!result.ok) return sendFailure(reply, result.failure);
    return reply.code(204).send();
  });

  app.get<{ Querystring: { filter?: string; startIndex?: string; count?: string } }>("/scim/v2/Groups", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.listGroups(req.query));
  });

  app.get<{ Params: { id: string } }>("/scim/v2/Groups/:id", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.getGroup(decodeURIComponent(req.params.id)));
  });

  app.post<{ Body: unknown }>("/scim/v2/Groups", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.createGroup(req.body), 201);
  });

  app.put<{ Params: { id: string }; Body: unknown }>("/scim/v2/Groups/:id", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.replaceGroup(decodeURIComponent(req.params.id), req.body));
  });

  app.patch<{ Params: { id: string }; Body: unknown }>("/scim/v2/Groups/:id", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return answer(reply, await service.patchGroup(decodeURIComponent(req.params.id), req.body));
  });

  app.delete<{ Params: { id: string } }>("/scim/v2/Groups/:id", async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const result = await service.deleteGroup(decodeURIComponent(req.params.id));
    if (!result.ok) return sendFailure(reply, result.failure);
    return reply.code(204).send();
  });
}

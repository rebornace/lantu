import type { FastifyInstance } from "fastify";
import { fail } from "../../http";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* Teams: settings, members, groups, invitations, join links and requests, access matrix and audit. */

export function apiTeamRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { personToken } = shared;
  /* Teams: the account's teams, their members, groups, invitations, join links, join requests, access matrix and
     audit. Reads take any account-level token; every change takes a token with team scope, and the caller's
     current role in the team still decides what they may do. */
  app.get("/api/v1/teams", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.list(token.user_id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/teams", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.create(token.user_id, body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.detail(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.patch<{ Params: { teamId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    if (body.ownerId !== undefined) {
      const result = await ctx.teamService.transferOwner(token.user_id, req.params.teamId, body.ownerId);
      if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
      return reply.header("cache-control", "no-store").send(result.value);
    }
    const result = await ctx.teamService.updateSettings(token.user_id, req.params.teamId, {
      name: body.name,
      joinApproval: body.joinApproval
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/members", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.members(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/members", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.inviteMember(token.user_id, req.params.teamId, {
      account: body.account,
      role: body.role
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.patch<{ Params: { teamId: string; userId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/members/:userId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.changeMemberRole(token.user_id, req.params.teamId, req.params.userId, body.role);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { teamId: string; userId: string } }>("/api/v1/teams/:teamId/members/:userId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.removeMember(token.user_id, req.params.teamId, req.params.userId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.put<{ Params: { teamId: string; userId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/members/:userId/groups", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.setMemberGroups(token.user_id, req.params.teamId, req.params.userId, body.groupIds);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/groups", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.listGroups(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/groups", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.createGroup(token.user_id, req.params.teamId, body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.patch<{ Params: { teamId: string; groupId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/groups/:groupId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.renameGroup(token.user_id, req.params.teamId, req.params.groupId, body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { teamId: string; groupId: string } }>("/api/v1/teams/:teamId/groups/:groupId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.deleteGroup(token.user_id, req.params.teamId, req.params.groupId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/invites", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.listInvites(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { teamId: string; inviteId: string } }>("/api/v1/teams/:teamId/invites/:inviteId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.cancelInvite(token.user_id, req.params.teamId, req.params.inviteId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/join-links", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.listJoinLinks(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/join-links", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.createJoinLink(token.user_id, req.params.teamId, {
      role: body.role,
      expiresInDays: body.expiresInDays
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { teamId: string; linkId: string } }>("/api/v1/teams/:teamId/join-links/:linkId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.revokeJoinLink(token.user_id, req.params.teamId, req.params.linkId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { token: string } }>("/api/v1/join/:token", async (req, reply) => {
    const result = await ctx.teamService.previewJoinLink(req.params.token);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { token: string } }>("/api/v1/join/:token", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.acceptJoinLink(token.user_id, req.params.token);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(result.value.status).header("cache-control", "no-store").send(result.value.body);
  });

  app.post<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/join", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.join(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(result.value.status).header("cache-control", "no-store").send(result.value.body);
  });

  app.get<{ Params: { teamId: string }; Querystring: { status?: string } }>("/api/v1/teams/:teamId/requests", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.listRequests(token.user_id, req.params.teamId, req.query.status);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string; requestId: string } }>("/api/v1/teams/:teamId/requests/:requestId/approve", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.decideRequest(token.user_id, req.params.teamId, req.params.requestId, true);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string; requestId: string } }>("/api/v1/teams/:teamId/requests/:requestId/reject", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.decideRequest(token.user_id, req.params.teamId, req.params.requestId, false);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/access", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.accessMatrix(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{
    Params: { teamId: string };
    Querystring: { actor?: string; kind?: string; project?: string; from?: string; to?: string; limit?: string; offset?: string };
  }>("/api/v1/teams/:teamId/audit", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.audit(token.user_id, req.params.teamId, req.query);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });
}

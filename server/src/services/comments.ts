import { now, uid } from "../db";
import { publicComment } from "../http";
import type { CommentRow, ProjectRow } from "../types";
import type { commentsRepo, eventsRepo } from "../repositories/collab";
import type { projectsRepo, teamsRepo } from "../repositories/projects";
import type { usersRepo } from "../repositories/users";
import type { createNotifier } from "./notifier";
import type { createWebhookService } from "./webhooks";

/* A comment thread, made once for every way in: the page, the v1 API and, through it, the CLI and MCP. Whoever
   writes a comment, the project hears of it the same way — the audit trail, the notifications of the team, of
   who was mentioned and of the reviewer, and the webhook. A failure carries the answer to give. */

export type CommentStatus = "open" | "resolved" | "approved";

export type CommentFailure = { status: number; code: string; message: string };
export type CommentResult<T> = ({ ok: true; value: T } | { ok: false; failure: CommentFailure });

export interface CommentView {
  comment: ReturnType<typeof publicComment>;
  userName: string;
  reviewerName: string;
}

export interface CommentActor {
  id: string;
  name: string;
}

export interface CommentChange {
  /* The words; only their author may change them. */
  body?: string;
  /* open, resolved or approved; `resolved` is the short form of the last two. */
  status?: string;
  resolved?: boolean;
  reviewerId?: string | null;
}

export function createCommentService(deps: {
  comments: ReturnType<typeof commentsRepo>;
  users: ReturnType<typeof usersRepo>;
  events: ReturnType<typeof eventsRepo>;
  teams: ReturnType<typeof teamsRepo>;
  projects: Pick<ReturnType<typeof projectsRepo>, "projectMembers">;
  notifier: ReturnType<typeof createNotifier>;
  webhook: ReturnType<typeof createWebhookService>;
}) {
  /* Who is told of what happens in a project: the owners and admins of its team, and its own members. */
  async function audience(project: ProjectRow) {
    const members = await deps.teams.members(project.team_id);
    const projectMembers = await deps.projects.projectMembers(project.id);
    const allowed = new Set(projectMembers.map((member) => member.userId));
    return members.filter((member) => member.role === "owner" || member.role === "admin" || allowed.has(member.userId));
  }

  async function reviewerAllowed(project: ProjectRow, reviewerId: string) {
    const projectMembers = await deps.projects.projectMembers(project.id);
    return projectMembers.some((member) => member.userId === reviewerId) || project.creator === reviewerId;
  }

  async function view(row: CommentRow): Promise<CommentView> {
    const [author, reviewer] = await Promise.all([
      deps.users.byId(row.user_id),
      row.reviewer_id ? deps.users.byId(row.reviewer_id) : Promise.resolve(null)
    ]);
    return { comment: publicComment(row), userName: author ? author.name : "", reviewerName: reviewer ? reviewer.name : "" };
  }

  async function create(input: {
    project: ProjectRow;
    actor: CommentActor;
    body: string;
    fileId?: string | null;
    designId?: string | null;
    boardIndex?: number;
    x?: number;
    y?: number;
    parentId?: string | null;
    /* names or accounts as they were written; whoever matches is told */
    mentions?: readonly unknown[];
    reviewerId?: string | null;
    /* "api" for a token: the audit says so. */
    via?: "page" | "api";
    meta: { ip?: string; userAgent?: string };
  }): Promise<CommentResult<CommentView>> {
    const project = input.project;
    const text = String(input.body || "").trim();
    if (!text) return { ok: false, failure: { status: 400, code: "empty_comment", message: "评论不能为空" } };

    const parentId = input.parentId ? String(input.parentId) : null;
    if (parentId) {
      const parent = await deps.comments.byId(parentId);
      if (!parent || parent.project_id !== project.id) {
        return { ok: false, failure: { status: 400, code: "bad_parent", message: "回复的评论不存在" } };
      }
    }
    const mentions = Array.isArray(input.mentions)
      ? input.mentions.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 20)
      : [];
    let reviewerId: string | null = null;
    const reviewerRaw = input.reviewerId ? String(input.reviewerId).trim() : "";
    if (reviewerRaw) {
      if (project.approval_enabled !== 1) {
        return { ok: false, failure: { status: 400, code: "approval_disabled", message: "这个项目还没有启用评论验收" } };
      }
      if (!(await reviewerAllowed(project, reviewerRaw))) {
        return { ok: false, failure: { status: 400, code: "bad_reviewer", message: "验收人不在项目里" } };
      }
      reviewerId = reviewerRaw;
    }
    const designId = input.designId ? String(input.designId) : null;
    const row = await deps.comments.create({
      id: uid("cmt"),
      project_id: project.id,
      file_id: input.fileId ? String(input.fileId) : null,
      design_id: designId,
      board_index: Number(input.boardIndex) || 0,
      x: Number(input.x) || 0,
      y: Number(input.y) || 0,
      body: text.slice(0, 2000),
      user_id: input.actor.id,
      parent_id: parentId,
      status: "open",
      reviewer_id: reviewerId,
      resolved_at: null,
      resolved_by: null,
      approved_at: null,
      approved_by: null,
      mentions: mentions.length ? JSON.stringify(mentions) : null,
      created_at: now()
    });
    await deps.events.record(input.actor.id, "comment.created", {
      project: project.id,
      designId,
      commentId: row.id,
      parentId,
      reviewerId,
      excerpt: text.slice(0, 80),
      ...(input.via === "api" ? { via: "api" } : {})
    }, now(), project.id, input.meta);

    /* Who was named is told so; who did it is told of nothing. */
    const members = await audience(project);
    let mentionedIds: string[] = [];
    if (mentions.length) {
      const wanted = mentions.map((item) => item.toLowerCase());
      mentionedIds = members.filter((member) => {
        return wanted.indexOf(String(member.account || "").toLowerCase()) > -1 ||
          wanted.indexOf(String(member.name || "").toLowerCase()) > -1;
      }).map((member) => member.userId).filter((id) => id !== input.actor.id);
    }
    const place = { projectName: project.name, by: input.actor.name, excerpt: text.slice(0, 80) };
    /* the team hears of it, other than who was mentioned, who hears of it as a mention below */
    await deps.notifier.notify(members.map((member) => member.userId).filter((id) => mentionedIds.indexOf(id) === -1), {
      kind: "comment.created",
      projectId: project.id,
      designId,
      payload: { ...place, parentId, commentId: row.id, boardIndex: row.board_index, x: row.x, y: row.y },
      exceptUserId: input.actor.id
    });
    if (mentionedIds.length) {
      await deps.notifier.notify(mentionedIds, {
        kind: "comment.mentioned",
        projectId: project.id,
        designId,
        payload: { ...place, commentId: row.id, parentId, boardIndex: row.board_index, x: row.x, y: row.y },
        exceptUserId: input.actor.id
      });
    }
    if (reviewerId && reviewerId !== input.actor.id) {
      await deps.notifier.notify([reviewerId], {
        kind: "comment.review",
        projectId: project.id,
        designId,
        payload: { ...place, commentId: row.id, boardIndex: row.board_index, x: row.x, y: row.y },
        exceptUserId: input.actor.id
      });
    }
    void deps.webhook.emit({ id: project.id, name: project.name, teamId: project.team_id }, "comment.created", {
      designId,
      commentId: row.id,
      excerpt: text.slice(0, 120),
      boardIndex: row.board_index,
      by: input.actor.name
    });
    return { ok: true, value: await view(row) };
  }

  /* Edit the words, resolve, reopen or approve a thread, or name its reviewer. Editing someone else's words is
     not allowed; approval is for the named reviewer or for whoever manages the project. */
  async function change(input: {
    project: ProjectRow;
    actor: CommentActor;
    commentId: string;
    change: CommentChange;
    /* whether the actor manages the project: its creator, a project manager, or an owner or admin of the team */
    canManage: boolean;
    via?: "page" | "api";
    meta: { ip?: string; userAgent?: string };
  }): Promise<CommentResult<CommentView>> {
    const project = input.project;
    const row = await deps.comments.byId(input.commentId);
    if (!row || row.project_id !== project.id) {
      return { ok: false, failure: { status: 404, code: "not_found", message: "评论不存在" } };
    }
    const change = input.change || {};
    const fail = (status: number, code: string, message: string): CommentResult<CommentView> => ({ ok: false, failure: { status, code, message } });
    const patch: Parameters<typeof deps.comments.update>[1] = {};
    if (change.body !== undefined) {
      if (row.user_id !== input.actor.id) return fail(403, "forbidden", "只能修改自己的评论");
      const text = String(change.body || "").trim();
      if (!text) return fail(400, "empty_comment", "评论不能为空");
      patch.body = text.slice(0, 2000);
    }
    let nextStatus = "";
    if (change.status !== undefined) {
      const requested = String(change.status || "");
      if (requested !== "open" && requested !== "resolved" && requested !== "approved") {
        return fail(400, "bad_status", "评论状态无效");
      }
      nextStatus = requested;
    } else if (change.resolved !== undefined) {
      nextStatus = change.resolved ? "resolved" : "open";
    }
    if (project.approval_enabled !== 1) {
      if (nextStatus === "approved") return fail(400, "approval_disabled", "这个项目还没有启用评论验收");
      if (change.reviewerId !== undefined) return fail(400, "approval_disabled", "这个项目还没有启用评论验收");
    }
    const at = now();
    if (nextStatus === "approved") {
      const named = row.reviewer_id || "";
      const allowed = !named || named === input.actor.id || input.canManage;
      if (!allowed) return fail(403, "forbidden", "只有指定验收人或项目管理员可以通过");
      patch.status = "approved";
      patch.approved_at = at;
      patch.approved_by = input.actor.id;
      patch.resolved_at = at;
      patch.resolved_by = input.actor.id;
    } else if (nextStatus === "resolved") {
      patch.status = "resolved";
      patch.resolved_at = at;
      patch.resolved_by = input.actor.id;
      patch.approved_at = null;
      patch.approved_by = null;
    } else if (nextStatus === "open") {
      patch.status = "open";
      patch.resolved_at = null;
      patch.resolved_by = null;
      patch.approved_at = null;
      patch.approved_by = null;
    }
    if (change.reviewerId !== undefined) {
      const reviewerId = String(change.reviewerId || "").trim();
      if (reviewerId) {
        if (!(await reviewerAllowed(project, reviewerId))) return fail(400, "bad_reviewer", "验收人不在项目里");
        patch.reviewer_id = reviewerId;
      } else {
        patch.reviewer_id = null;
      }
    }
    if (!Object.keys(patch).length) return fail(400, "empty_patch", "没有要修改的内容");
    const updated = await deps.comments.update(row.id, patch);
    const result = await view(updated);

    if (nextStatus) {
      const kind = nextStatus === "approved" ? "comment.approved"
        : nextStatus === "resolved" ? "comment.resolved" : "comment.reopened";
      await deps.events.record(input.actor.id, kind, {
        project: project.id,
        designId: updated.design_id,
        commentId: updated.id,
        status: nextStatus,
        ...(input.via === "api" ? { via: "api" } : {})
      }, now(), project.id, input.meta);
      void deps.webhook.emit({ id: project.id, name: project.name, teamId: project.team_id }, kind, {
        designId: updated.design_id,
        commentId: updated.id,
        excerpt: updated.body.slice(0, 120),
        status: nextStatus,
        by: input.actor.name
      });
      const statusPayload = {
        projectName: project.name,
        by: input.actor.name,
        excerpt: updated.body.slice(0, 80),
        status: nextStatus,
        commentId: updated.id,
        boardIndex: updated.board_index,
        x: updated.x,
        y: updated.y
      };
      if (nextStatus === "approved" && updated.user_id !== input.actor.id) {
        await deps.notifier.notify([updated.user_id], {
          kind: "comment.approved",
          projectId: project.id,
          designId: updated.design_id,
          payload: statusPayload,
          exceptUserId: input.actor.id
        });
      }
      /* Everyone else in the project hears about status changes too, so an
         open delivery board refreshes even when the author approves their own
         comment or someone resolves it. The author got comment.approved above. */
      const members = await audience(project);
      const statusTargets = members
        .map((member) => member.userId)
        .filter((id) => id && id !== input.actor.id && !(nextStatus === "approved" && id === updated.user_id));
      if (statusTargets.length) {
        await deps.notifier.notify(statusTargets, {
          kind: "comment.status",
          projectId: project.id,
          designId: updated.design_id,
          payload: statusPayload,
          exceptUserId: input.actor.id
        });
      }
    }
    if (change.reviewerId !== undefined && updated.reviewer_id) {
      await deps.events.record(input.actor.id, "comment.reviewer", {
        project: project.id,
        designId: updated.design_id,
        commentId: updated.id,
        reviewerId: updated.reviewer_id,
        ...(input.via === "api" ? { via: "api" } : {})
      }, now(), project.id, input.meta);
      if (updated.reviewer_id !== row.reviewer_id && updated.reviewer_id !== input.actor.id) {
        await deps.notifier.notify([updated.reviewer_id], {
          kind: "comment.review",
          projectId: project.id,
          designId: updated.design_id,
          payload: {
            projectName: project.name,
            by: input.actor.name,
            excerpt: updated.body.slice(0, 80),
            commentId: updated.id,
            boardIndex: updated.board_index,
            x: updated.x,
            y: updated.y
          },
          exceptUserId: input.actor.id
        });
      }
    }
    return { ok: true, value: result };
  }

  return { create, change, view };
}

export type CommentService = ReturnType<typeof createCommentService>;

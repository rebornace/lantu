import type { FastifyInstance } from "fastify";
import type { Context } from "../context";
import { createApiShared } from "./api/shared";
import { apiPluginRoutes } from "./api/plugins";
import { apiDocsRoutes } from "./api/docs";
import { apiAccountRoutes } from "./api/account";
import { apiProjectRoutes } from "./api/projects";
import { apiWorkspaceRoutes } from "./api/workspace";
import { apiComponentRoutes } from "./api/components";
import { apiTeamRoutes } from "./api/teams";
import { apiProjectSettingsRoutes } from "./api/project-settings";
import { apiDesignRoutes } from "./api/designs";
import { apiCommentRoutes } from "./api/comments";
import { apiFileRoutes } from "./api/files";
import { apiVerificationRoutes } from "./api/verifications";
import { apiDesignQaRoutes } from "./api/design-qa";
import { apiDesignTokenRoutes } from "./api/design-tokens";
import { apiMcpRoutes } from "./api/mcp";

/* The v1 API of the server, for the CLI, CI, OAuth clients and MCP. Access tokens are hashed in the database; the
   raw token is only returned when it is issued. Each domain registers its own routes over the shared access and
   payload helpers. */

export function apiRoutes(app: FastifyInstance, ctx: Context) {
  const shared = createApiShared(ctx);
  apiPluginRoutes(app, ctx, shared);
  apiDocsRoutes(app);
  apiAccountRoutes(app, ctx, shared);
  apiProjectRoutes(app, ctx, shared);
  apiWorkspaceRoutes(app, ctx, shared);
  apiComponentRoutes(app, ctx, shared);
  apiTeamRoutes(app, ctx, shared);
  apiProjectSettingsRoutes(app, ctx, shared);
  apiDesignRoutes(app, ctx, shared);
  apiVerificationRoutes(app, ctx, shared);
  apiDesignQaRoutes(app, ctx, shared);
  apiDesignTokenRoutes(app, ctx, shared);
  apiCommentRoutes(app, ctx, shared);
  apiFileRoutes(app, ctx, shared);
  apiMcpRoutes(app, ctx, shared);
}

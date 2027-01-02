import { config, type Config } from "./config";
import { openDatabase, type Db } from "./db";
import { createStorage, type StorageDriver } from "./storage";
import { createAuth, type Auth } from "./services/auth";
import { sessionsRepo, usersRepo } from "./repositories/users";
import { projectsRepo, teamsRepo } from "./repositories/projects";
import { commentsRepo, eventsRepo, filesRepo, sharesRepo } from "./repositories/collab";
import { designsRepo } from "./repositories/designs";
import { componentsRepo } from "./repositories/components";
import { statsRepo } from "./repositories/stats";
import { notificationsRepo } from "./repositories/notifications";
import { tokensRepo } from "./repositories/tokens";
import { webhooksRepo } from "./repositories/webhooks";
import { oauthClientsRepo } from "./repositories/oauth";
import { verificationsRepo } from "./repositories/verifications";
import { tokenAliasesRepo } from "./repositories/token-aliases";
import { createNotifier } from "./services/notifier";
import { createSliceService } from "./services/slices";
import { createRenderer } from "./services/renderer";
import { createWebhookService } from "./services/webhooks";
import { createCommentService, type CommentService } from "./services/comments";
import { createProjectService, type ProjectService } from "./services/projects";
import { createTokenService, type TokenService } from "./services/tokens";
import { createFolderService, type FolderService } from "./services/folders";
import { createFileService, type FileService } from "./services/files";
import { createTeamService, type TeamService } from "./services/teams";
import { createNotificationService, type NotificationService } from "./services/notifications";
import { createComponentService, type ComponentService } from "./services/components";
import { createProjectMemberService, type ProjectMemberService } from "./services/project-members";
import { createShareService, type ShareService } from "./services/shares";
import { createDesignService, type DesignService } from "./services/designs";
import { createProjectTokenService, type ProjectTokenService } from "./services/project-tokens";
import { createProjectWebhookService, type ProjectWebhookService } from "./services/project-webhooks";
import { createTrashService, type TrashService } from "./services/trash";
import { createSearchService, type SearchService } from "./services/search";
import { createResourceService, type ResourceService } from "./services/resources";
import { createUploadSpool, type UploadSpool } from "./services/upload-spool";
import { createAgentContextService, type AgentContextService } from "./services/agent-context";
import { createVisualCheckService, type VisualCheckService } from "./services/visual-check";
import { createVerificationService, type VerificationService } from "./services/verifications";
import { createTokenAliasService, type TokenAliasService } from "./services/token-aliases";
import { createSsoService, type SsoService } from "./services/sso";
import { createScimService, type ScimService } from "./services/scim";
import { ssoStatesRepo } from "./repositories/sso";
import { connectRedis, type RedisHub } from "./redis";
import { createHttpMetrics, type HttpMetrics } from "./services/http-metrics";

export interface Context {
  config: Config;
  db: Db;
  redis: RedisHub | null;
  httpMetrics: HttpMetrics;
  auth: Auth;
  storage: StorageDriver;
  uploads: UploadSpool;
  users: ReturnType<typeof usersRepo>;
  sessions: ReturnType<typeof sessionsRepo>;
  teams: ReturnType<typeof teamsRepo>;
  projects: ReturnType<typeof projectsRepo>;
  files: ReturnType<typeof filesRepo>;
  designs: ReturnType<typeof designsRepo>;
  components: ReturnType<typeof componentsRepo>;
  comments: ReturnType<typeof commentsRepo>;
  shares: ReturnType<typeof sharesRepo>;
  events: ReturnType<typeof eventsRepo>;
  stats: ReturnType<typeof statsRepo>;
  notifications: ReturnType<typeof notificationsRepo>;
  tokens: ReturnType<typeof tokensRepo>;
  webhooks: ReturnType<typeof webhooksRepo>;
  oauthClients: ReturnType<typeof oauthClientsRepo>;
  webhook: ReturnType<typeof createWebhookService>;
  commentService: CommentService;
  projectService: ProjectService;
  tokenService: TokenService;
  folderService: FolderService;
  fileService: FileService;
  teamService: TeamService;
  notificationService: NotificationService;
  componentService: ComponentService;
  projectMemberService: ProjectMemberService;
  shareService: ShareService;
  designService: DesignService;
  projectTokenService: ProjectTokenService;
  projectWebhookService: ProjectWebhookService;
  trashService: TrashService;
  searchService: SearchService;
  resourceService: ResourceService;
  agentContextService: AgentContextService;
  visualCheckService: VisualCheckService;
  verifications: ReturnType<typeof verificationsRepo>;
  verificationService: VerificationService;
  tokenAliases: ReturnType<typeof tokenAliasesRepo>;
  tokenAliasService: TokenAliasService;
  ssoService: SsoService;
  scimService: ScimService;
  slices: ReturnType<typeof createSliceService>;
  renderer: ReturnType<typeof createRenderer>;
  notifier: ReturnType<typeof createNotifier>;
  startedAt: number;
}

export async function createContext(): Promise<Context> {
  const db = await openDatabase({ databaseUrl: config.databaseUrl, dbPath: config.dbPath });
  const redis = await connectRedis(config.redisUrl, config.redisPrefix);
  const httpMetrics = createHttpMetrics();
  const users = usersRepo(db);
  const sessions = sessionsRepo(db);
  const teams = teamsRepo(db);
  const events = eventsRepo(db);
  const auth = createAuth({ config, users, sessions, teams, events });
  const ssoStates = ssoStatesRepo(db);
  const ssoService = createSsoService({ config, auth, states: ssoStates });
  const notifications = notificationsRepo(db);
  const designs = designsRepo(db);
  const verifications = verificationsRepo(db);
  const tokenAliases = tokenAliasesRepo(db);
  const components = componentsRepo(db);
  const renderer = createRenderer({ port: config.port });
  const storage = createStorage(config.storage);
  const uploads = createUploadSpool({ dir: config.uploadTmpDir, maxBytes: config.maxUploadBytes });
  const webhooks = webhooksRepo(db);
  const projects = projectsRepo(db);
  const notifier = createNotifier(notifications, redis);
  await notifier.ready;
  const teamService = createTeamService({ teams, projects, users, events, notifier, auth });
  const notificationService = createNotificationService({ notifications });
  const webhook = createWebhookService({
    repo: webhooks,
    onFailure: async (project, failure) => {
      const targets = new Set<string>();
      const row = await projects.byId(project.id);
      if (row && row.creator) targets.add(row.creator);
      const projectMembers = await projects.projectMembers(project.id);
      for (const member of projectMembers) {
        if (member.role === "manager") targets.add(member.userId);
      }
      if (project.teamId) {
        const teamMembers = await teams.members(project.teamId);
        for (const member of teamMembers) {
          if (member.role === "owner" || member.role === "admin") targets.add(member.userId);
        }
      }
      await notifier.notify(Array.from(targets), {
        kind: "webhook.failed",
        projectId: project.id,
        payload: {
          projectName: project.name,
          event: failure.event,
          eventLabel: failure.eventLabel,
          deliveryId: failure.deliveryId,
          status: failure.status,
          attempts: failure.attempts,
          durationMs: failure.durationMs,
          error: failure.error
        }
      });
    }
  });
  const designService = createDesignService({ projects, teams, designs, events, notifier, webhook, storage });
  const projectWebhookService = createProjectWebhookService({ webhook, events });
  const comments = commentsRepo(db);
  const commentService = createCommentService({ comments, users, events, teams, projects, notifier, webhook });
  const files = filesRepo(db);
  const shares = sharesRepo(db);
  const projectService = createProjectService({
    projects, teams, designs, files, events, teamFor: (userId) => auth.teamFor(userId)
  });
  const folderService = createFolderService({ teams, projects, events });
  const trashService = createTrashService({ projects, files, verifications, storage, events });
  const fileService = createFileService({ files, projects, events, storage, uploads, webhook, config });
  const searchService = createSearchService({ projects, designs });
  const resourceService = createResourceService({ projects, designs });
  const tokens = tokensRepo(db);
  const tokenService = createTokenService({ tokens, events });
  const projectTokenService = createProjectTokenService({ tokens, tokenService });
  const slices = createSliceService({ designs, dataDir: config.dataDir, renderer });
  const agentContextService = createAgentContextService({ designs, comments });
  const visualCheckService = createVisualCheckService({ designs, slices });
  const verificationService = createVerificationService({ designs, visualCheckService, repo: verifications, storage, uploads });
  const tokenAliasService = createTokenAliasService({ repo: tokenAliases, events });
  const scimService = createScimService({ config, users, teams, events });
  const componentService = createComponentService({ projects, designs, components, teams, events, renderer, slices });
  const projectMemberService = createProjectMemberService({ projects, teams, users, events });
  const shareService = createShareService({ projects, shares, files, comments, designs, storage, events });
  return {
    config,
    db,
    redis,
    httpMetrics,
    auth,
    storage,
    uploads,
    users,
    sessions,
    teams,
    projects,
    files,
    designs,
    verifications,
    tokenAliases,
    components,
    comments,
    shares,
    events,
    stats: statsRepo(db),
    notifications,
    tokens,
    webhooks,
    oauthClients: oauthClientsRepo(db),
    webhook,
    commentService,
    projectService,
    tokenService,
    folderService,
    fileService,
    teamService,
    notificationService,
    componentService,
    projectMemberService,
    shareService,
    designService,
    projectTokenService,
    projectWebhookService,
    trashService,
    searchService,
    resourceService,
    agentContextService,
    visualCheckService,
    verificationService,
    tokenAliasService,
    ssoService,
    scimService,
    slices,
    renderer,
    notifier,
    startedAt: Date.now()
  };
}

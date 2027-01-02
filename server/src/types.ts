export interface TeamMemberRow {
  team_id: string;
  user_id: string;
  role: string;
}

export interface EventRow {
  id: Generated<number>;
  user_id: string | null;
  kind: string;
  payload: string | null;
  project_id: string | null;
  team_id: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface ComponentSnapshotRow {
  scope_key: string;
  payload: Buffer;
  generated_at: string;
  expires_at: number;
}

export interface ComponentFeedbackRow {
  user_id: string;
  candidate_key: string;
  ignored: number;
  created_at: string;
}

export interface ComponentSharedConfirmationRow {
  scope_key: string;
  candidate_key: string;
  updated_by: string;
  created_at: string;
}

export interface ComponentSharedGroupRow {
  scope_key: string;
  group_key: string;
  name: string;
  updated_by: string;
  source: string;
  created_at: string;
  updated_at: string;
}

export interface ComponentSharedGroupMemberRow {
  scope_key: string;
  group_key: string;
  candidate_key: string;
  created_at: string;
}

export interface OAuthClientRow {
  client_id: string;
  client_name: string;
  redirect_uris: string;
  created_at: string;
}

export interface ComponentCodeMapRow {
  scope_key: string;
  structure_hash: string;
  candidate_key: string | null;
  component_name: string;
  figma_url: string | null;
  targets: string;
  props: string;
  code_connect: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface MigrationRow {
  id: string;
  applied_at: string;
}

export interface SsoLoginStateRow {
  state: string;
  nonce: string;
  verifier: string;
  created_at: string;
  expires_at: string;
}

/* A parsed design: the artboards and layer tree the browser produced. The
   payload is gzipped JSON so a 10 MB design costs ~1 MB in the database. */
export interface DesignRow {
  id: string;
  project_id: string;
  file_id: string | null;
  name: string;
  format: string;
  parser_version: number;
  artboards: number;
  layers: number;
  bytes: number;
  revision: number;
  payload: Buffer;
  created_at: string;
  updated_at: string;
}

/* A superseded copy of a design: every save keeps the previous payload here, so
   a person can look back and put an earlier version back. */
export interface DesignVersionRow {
  project_id: string;
  design_id: string;
  version_no: number;
  name: string;
  format: string;
  parser_version: number;
  artboards: number;
  layers: number;
  bytes: number;
  payload: Buffer;
  created_at: string;
  archived_at: string;
}

/* The one place table names and column types are written down; every query gets
   its result type from here. Adding a table means adding one line. */
export interface Database {
  users: UserRow;
  sessions: SessionRow;
  teams: TeamRow;
  team_members: TeamMemberRow;
  team_invites: TeamInviteRow;
  team_join_links: TeamJoinLinkRow;
  team_groups: TeamGroupRow;
  team_group_members: TeamGroupMemberRow;
  team_join_requests: TeamJoinRequestRow;
  folders: FolderRow;
  projects: ProjectRow;
  project_members: ProjectMemberRow;
  project_stars: ProjectStarRow;
  files: FileRow;
  designs: DesignRow;
  design_versions: DesignVersionRow;
  design_search: DesignSearchRow;
  comments: CommentRow;
  shares: ShareRow;
  notifications: NotificationRow;
  events: EventRow;
  access_tokens: AccessTokenRow;
  webhooks: WebhookRow;
  webhook_deliveries: WebhookDeliveryRow;
  verifications: VerificationRow;
  design_token_aliases: DesignTokenAliasRow;
  component_snapshots: ComponentSnapshotRow;
  component_feedback: ComponentFeedbackRow;
  component_shared_confirmations: ComponentSharedConfirmationRow;
  component_shared_groups: ComponentSharedGroupRow;
  component_shared_group_members: ComponentSharedGroupMemberRow;
  component_code_maps: ComponentCodeMapRow;
  oauth_clients: OAuthClientRow;
  schema_migrations: MigrationRow;
  sso_login_states: SsoLoginStateRow;
}

import type { Generated } from "kysely";

export interface UserRow {
  id: string;
  account: string;
  name: string;
  created_at: string;
  last_seen_at: string | null;
  password_hash: string | null;
  password_salt: string | null;
  password_at: string | null;
}

/* the hash of the session token (SHA-256, as hex); the token itself is not kept */
export interface SessionRow {
  token: string;
  user_id: string;
  created_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
}

export interface TeamRow {
  id: string;
  name: string;
  owner_id: string;
  created_at: string;
  /* 1 when joining needs an owner's or admin's approval. */
  join_approval: number;
  /* How many collaboration seats the team may use. */
  seat_limit: number;
}

/* A named project folder inside one team. */
export interface FolderRow {
  id: string;
  team_id: string;
  name: string;
  parent_id: string | null;
  sort_order: number;
  created_at: string;
}

/* A shareable link that lets an existing account request or join the team. */
export interface TeamJoinLinkRow {
  id: string;
  team_id: string;
  token: string;
  role: string;
  created_by: string | null;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

/* A named group inside a team, for organising members. */
export interface TeamGroupRow {
  id: string;
  team_id: string;
  name: string;
  created_at: string;
}

export interface TeamGroupMemberRow {
  group_id: string;
  user_id: string;
}

/* Someone asking to join a team when join approval is on. */
export interface TeamJoinRequestRow {
  id: string;
  team_id: string;
  user_id: string;
  status: string;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
}

/* An invitation to a team for an account that may not have signed up yet: when
   that account registers, it joins with this role instead of getting a team of
   its own. */
export interface TeamInviteRow {
  id: string;
  team_id: string;
  account: string;
  role: string;
  invited_by: string | null;
  created_at: string;
  accepted_at: string | null;
}

export interface ProjectRow {
  id: string;
  team_id: string;
  name: string;
  type: string;
  folder: string;
  cover: string;
  /* Nested canvas groups and design-to-group assignments. */
  canvas_json: string;
  /* 手机项目 / 网页项目, shown on the project settings page. */
  category: string;
  /* Optional comment approval (reviewer / approved). Off by default. */
  approval_enabled: number;
  creator: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  /* Who moved it to the recycle bin, so the page can name the operator. */
  deleted_by: string | null;
}

/* A personal favourite in the workbench; one row per person per project. */
export interface ProjectStarRow {
  project_id: string;
  user_id: string;
  created_at: string;
}

/* Someone's role inside one project: manager / editor / viewer. */
export interface ProjectMemberRow {
  project_id: string;
  user_id: string;
  role: string;
  added_by: string | null;
  created_at: string;
}

export interface FileRow {
  id: string;
  project_id: string;
  user_id: string;
  name: string;
  ext: string;
  kind: string;
  size: number;
  sha256: string;
  storage_key: string;
  boards: number;
  meta: string;
  created_at: string;
}

/* One searchable line bundle per design: names, board names, layer names, text
   content and colours. Kept beside designs so search never unzips payloads. */
export interface DesignSearchRow {
  design_id: string;
  project_id: string;
  /* Searchable values only; labels live in `display` so a query for "图层"
     does not match every design. */
  text: string;
  display: string;
  updated_at: string;
}

export interface CommentRow {
  id: string;
  project_id: string;
  file_id: string | null;
  design_id: string | null;
  board_index: number;
  x: number;
  y: number;
  body: string;
  user_id: string;
  parent_id: string | null;
  status: string;
  reviewer_id: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  approved_at: string | null;
  approved_by: string | null;
  mentions: string | null;
  created_at: string;
}

export interface ShareRow {
  token: string;
  project_id: string;
  user_id: string;
  created_at: string;
  expires_at: string | null;
  password_hash: string | null;
  password_salt: string | null;
  allow_download: number;
  allow_versions: number;
  watermark: number;
  visits: number;
  last_visit_at: string | null;
}

export interface VerificationRow {
  id: string;
  project_id: string;
  design_id: string;
  design_name: string;
  board_index: number;
  board_name: string;
  created_at: string;
  created_by: string | null;
  source: string;
  commit_sha: string | null;
  branch: string | null;
  label: string | null;
  ok: number;
  diff_ratio: number;
  match_ratio: number;
  diff_pixels: number;
  total_pixels: number;
  width: number;
  height: number;
  screenshot_width: number;
  screenshot_height: number;
  aspect_matched: number;
  threshold: number;
  tolerance: number;
  algorithm: string;
  result_json: string;
  screenshot_key: string;
  baseline_key: string;
  diff_key: string;
  screenshot_bytes: number;
  baseline_bytes: number;
  diff_bytes: number;
}

export interface DesignTokenAliasRow {
  project_id: string;
  token_key: string;
  alias: string;
  updated_by: string | null;
  updated_at: string;
}

export interface AccessTokenRow {
  id: string;
  user_id: string;
  project_id: string | null;
  kind: string;
  client_id: string | null;
  name: string;
  token_hash: string;
  scopes: string;
  expires_at: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface WebhookRow {
  project_id: string;
  url: string;
  secret: string;
  events: string;
  format: string;
  enabled: number;
  created_at: string;
  updated_at: string;
  last_status: number | null;
  last_error: string | null;
  last_at: string | null;
  /* 1 when exhausted deliveries notify project managers. */
  notify_failures: number;
}

export interface WebhookDeliveryRow {
  id: string;
  project_id: string;
  event: string;
  status: number;
  ok: number;
  attempts: number;
  duration_ms: number;
  error: string | null;
  body: string;
  created_at: string;
}

export interface NotificationRow {
  id: string;
  user_id: string;
  kind: string;
  project_id: string | null;
  design_id: string | null;
  payload: string;
  read_at: string | null;
  created_at: string;
}

export interface PublicUser {
  id: string;
  account: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface PublicTeam {
  id: string;
  name: string;
  ownerId?: string;
  role?: string;
}

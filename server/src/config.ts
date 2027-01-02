import path from "node:path";
import { readFileSync } from "node:fs";

function int(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const root = path.join(__dirname, "..", "..");

function packageVersion(): string {
  try {
    return JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version || "1.0.0";
  } catch (error) {
    return "1.0.0";
  }
}

export interface StorageConfig {
  driver: string;
  dir: string;
  bucket: string;
  region: string;
  endpoint: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
  publicBase: string;
  signedUrlSeconds: number;
}

export interface Config {
  root: string;
  publicDir: string;
  dataDir: string;
  dbPath: string;
  /* PostgreSQL connection string. Empty means SQLite at dbPath. */
  databaseUrl: string;
  dbDriver: string;
  /* Optional Redis for shared rate limits, live events and multi-instance deployments. */
  redisUrl: string;
  redisPrefix: string;
  port: number;
  host: string;
  sessionDays: number;
  maxUploadBytes: number;
  maxDesignBytes: number;
  storage: StorageConfig;
  adminAccount: string;
  openRegistration: boolean;
  accessLog: boolean;
  corsOrigin: string;
  cookieSecure: boolean;
  metricsToken: string;
  /* Which peers are reverse proxies trusted on X-Forwarded-For; see
     trustProxyFrom. Unset means a peer on a loopback or private address. */
  trustProxy: string;
  /* More origins a page may load a picture from (Content-Security-Policy);
     see services/csp. Empty means this origin, data: and blob: only. */
  cspImageSources: string;
  /* Where a file is written while it is being uploaded; see
     services/upload-spool. */
  uploadTmpDir: string;
  publicBaseUrl: string;
  ssoIssuer: string;
  ssoClientId: string;
  ssoClientSecret: string;
  ssoProviderName: string;
  ssoScopes: string;
  ssoAllowedDomains: string;
  ssoTeamId: string;
  ssoRole: string;
  scimToken: string;
  scimTeamId: string;
  scimRole: string;
  version: string;
}

export const config: Config = {
  root,
  publicDir: process.env.PUBLIC_DIR || path.join(root, "dist"),
  dataDir: process.env.DATA_DIR || path.join(__dirname, "..", "data"),
  dbPath: "",
  databaseUrl: "",
  dbDriver: "sqlite",
  redisUrl: "",
  redisPrefix: "lantu:",
  uploadTmpDir: "",
  port: int(process.env.PORT, 8787),
  host: process.env.HOST || "0.0.0.0",
  sessionDays: int(process.env.SESSION_DAYS, 30),
  maxUploadBytes: int(process.env.MAX_UPLOAD_BYTES, 1024 * 1024 * 1024),
  /* Parsed designs arrive as JSON. A 200-board Figma file is a few tens of MB,
     and a 120-board Lanhu project carries one whole-board WebP per board, so
     ~60 MB is normal. Designs are gzipped before they reach the database. */
  maxDesignBytes: int(process.env.MAX_DESIGN_BYTES, 128 * 1024 * 1024),
  storage: {
    driver: (process.env.STORAGE_DRIVER || "local").toLowerCase(),
    dir: process.env.STORAGE_DIR || path.join(__dirname, "..", "data", "files"),
    bucket: process.env.S3_BUCKET || "",
    region: process.env.S3_REGION || "us-east-1",
    endpoint: (process.env.S3_ENDPOINT || "").replace(/\/+$/, ""),
    accessKey: process.env.S3_ACCESS_KEY || "",
    secretKey: process.env.S3_SECRET_KEY || "",
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "0",
    publicBase: (process.env.S3_PUBLIC_BASE || "").replace(/\/+$/, ""),
    signedUrlSeconds: int(process.env.S3_SIGNED_URL_SECONDS, 900)
  },
  adminAccount: process.env.ADMIN_ACCOUNT || "",
  /* The first account on an empty server creates it. After that only invited
     people get in unless a deployment explicitly opens registration. */
  openRegistration: process.env.OPEN_REGISTRATION === "1",
  /* Request logs go to stdout as one JSON object per API call. Deployments
     can turn them off with ACCESS_LOG=0; tests do. */
  accessLog: process.env.ACCESS_LOG !== "0",
  /* Empty means reflect the request origin (local development). Production
     sets this to the public origin so cookies/credentials aren't exposed to
     arbitrary sites. */
  corsOrigin: process.env.CORS_ORIGIN || "",
  cookieSecure: process.env.COOKIE_SECURE === "1",
  metricsToken: process.env.METRICS_TOKEN || "",
  trustProxy: process.env.TRUST_PROXY || "",
  cspImageSources: process.env.CSP_IMG_SOURCES || "",
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, ""),
  ssoIssuer: (process.env.SSO_ISSUER || "").replace(/\/+$/, ""),
  ssoClientId: process.env.SSO_CLIENT_ID || "",
  ssoClientSecret: process.env.SSO_CLIENT_SECRET || "",
  ssoProviderName: process.env.SSO_PROVIDER_NAME || "SSO",
  ssoScopes: process.env.SSO_SCOPES || "openid email profile",
  ssoAllowedDomains: process.env.SSO_ALLOWED_DOMAINS || "",
  ssoTeamId: process.env.SSO_TEAM_ID || "",
  ssoRole: process.env.SSO_ROLE || "member",
  scimToken: process.env.SCIM_TOKEN || "",
  scimTeamId: process.env.SCIM_TEAM_ID || "",
  scimRole: process.env.SCIM_ROLE || "member",
  version: packageVersion()
};

config.dbPath = process.env.DB_PATH || path.join(config.dataDir, "lantu.sqlite");
config.databaseUrl = String(process.env.DATABASE_URL || "").trim();
config.dbDriver = config.databaseUrl ? "postgres" : "sqlite";
config.redisUrl = String(process.env.REDIS_URL || "").trim();
config.redisPrefix = String(process.env.REDIS_PREFIX || "lantu:").trim() || "lantu:";
/* Next to the database, which is on the same disk as the files by default:
   a stored upload is then moved into place, not copied. */
config.uploadTmpDir = path.join(config.dataDir, "upload-tmp");

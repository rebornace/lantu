[简体中文](RELEASE.md) | English

# Release and ICP cutover checklist

Use this checklist before public launch (including the ICP waiting period) and on cutover day. It does not depend on public HTTPS being available yet; during the waiting period you can finish all local and HTTP checks and leave only the public-TLS steps for cutover.

## 0. Automated checks

```bash
# 1) Code, migrations and the whole test suite (PostgreSQL/Redis tests skip automatically when unavailable)
npm run build
npm run server:build
npm test

# 2) Production env check: reports missing, placeholder, weak or inconsistent values without printing secrets
npm run release:check
# or point at a file / use strict mode (warnings fail too)
node server/preflight.js --env .env.production --strict

# 3) Smoke check for a running instance (HTTP or HTTPS)
node server/smoke.js --base http://127.0.0.1:8787
# After cutover, include redirects
node server/smoke.js --base https://your-domain \
  --redirect http://your-domain/=https://your-domain/ \
  --redirect http://www.your-domain/=https://target/
```

`npm run release:check` checks `DOMAIN`/`PUBLIC_BASE_URL`, open registration, backup encryption, metrics token, SSO/SCIM configuration, PostgreSQL/Redis URLs and placeholders, S3 pairing and numeric bounds; it also warns when `.env.production` permissions are too broad.

## 1. Must finish before public launch (P0)

- [ ] **Rotate exposed credentials**: Tencent Cloud API AK/SK, server login password, and any token that appeared in chat/logs/commits; update deployment and CI credentials and keep only the new values.
- [ ] **Repository hygiene**: `npm run test:repo-hygiene` passes; no personal contact details, real design files, tokens, cookies or `.env.production` in the repository or its history.
- [ ] **Dependency audit**: review `npm audit`; after dependency changes run `npm run notices` and commit `THIRD-PARTY-NOTICES.md`.
- [ ] **Env check**: `node server/preflight.js --env .env.production --strict` passes; production has `OPEN_REGISTRATION=0`; create the first team owner account, then invite/SSO/SCIM everyone else.
- [ ] **Backup/restore drill (SQLite and PostgreSQL)**:
  - `npm run test:backup` covers online SQLite backup, encryption, restore and pre-restore copies;
  - `npm run test:postgres` covers PostgreSQL `pg_dump`, encrypted backup, `pg_restore` into a new database, and two-replica concurrent saves;
  - also run a real server drill: `deploy/backup-drill.sh --yes` creates a backup, restores it in a temporary container and compares counts (SQLite); for PostgreSQL use `pg_restore` into a temporary database and verify; record the restore time.
- [ ] **Real SSO/SCIM provider run**: follow [`deploy/idp/README.en.md`](deploy/idp/README.en.md) and verify with at least one real IdP (Keycloak, Auth0, Entra ID, Okta, etc.):
  - OIDC login, callback `https://domain/api/auth/sso/callback`, email/name mapping, `SSO_ALLOWED_DOMAINS`, new-user joining (invite/`SSO_TEAM_ID`/first user), replay and error messages;
  - SCIM Base URL `https://domain/scim/v2`, Bearer `SCIM_TOKEN`, create/update/deactivate/reactivate users, group sync, owner protection;
  - record the result in an issue or internal note; do not rely solely on the mock OIDC test.
- [ ] **Golden paths**:
  - New user: first account → import design → comment/approve → share link → delivery check;
  - Enterprise: SSO login → SCIM sync → team/project permissions → audit → backup;
  - Agent: remote `/mcp` → `get_design_context` / `get_design_changes` → `compare_screenshot` → token export/drift; `npm run test:agent-eval` passes.
- [ ] **Performance/stability baseline**: record large design saves, concurrent SSE, large uploads, and PostgreSQL+Redis two-replica CPU/memory/P95; verify one Redis outage fallback and recovery. Write results in release notes; extreme numbers are not required.
- [ ] **Monitoring/alerts**: Prometheus can scrape `/metrics` (`METRICS_TOKEN` set); start Prometheus/Alertmanager as described in [`deploy/monitoring/README.en.md`](deploy/monitoring/README.en.md) or connect existing monitoring, with alerts for `up`, `lantu_backup_ok`, `lantu_backup_age_seconds`, `lantu_http_5xx_total` and health checks; confirm disk, `/data` and `backups/` capacity.
- [ ] **Browser/UI check**: complete a desktop Chrome/Edge pass; mobile share view; share password/expiry/download limits; empty states, error messages, SSO callback and login page when SSO is disabled.
- [ ] **Legal/copy**: confirm existing domain redirects still match the agreed behavior (e.g. `www.raai.cloud` 301 to the landing page, `raai.cloud` to `www`; do not change them while waiting for ICP); review public copy and license.

## 2. Cutover steps after ICP approval

1. **Before DNS cutover**: confirm A/AAAA records point to the server and ports 80/443 are open; set `DOMAIN`, `PUBLIC_BASE_URL=https://domain`, `OPEN_REGISTRATION=0`, `BACKUP_ENCRYPTION_KEY`, etc. in `/srv/lantu/.env.production`; `node server/preflight.js --env .env.production --strict` passes.
2. **Update production compose**: keep server-specific parts (ICP redirects, certificate mounts, IP rules) and make sure it passes `PUBLIC_BASE_URL`, `SSO_*`, `SCIM_*`, `DATABASE_URL`, `REDIS_URL`, etc.; `docker compose --env-file .env.production -f docker-compose.prod.yml config >/dev/null` must succeed.
3. **Restart/rebuild and wait for health**:
   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
   docker compose --env-file .env.production -f docker-compose.prod.yml ps
   ```
   If PostgreSQL/Redis are enabled, confirm they are reachable and migrations succeeded; migrations run at startup.
4. **Verify HTTPS**: `curl -I https://domain/` works; Caddy obtains/renews certificates; `Set-Cookie` has `Secure`; HTTP redirects to HTTPS; SSO callback URL is reachable.
5. **Smoke**: `node server/smoke.js --base https://domain ...` passes (including the required 301 redirects).
6. **Real smoke account**: sign in with a normal account, open a sample project, comment, view a share link; quickly verify email/SSO/SCIM (if enabled) and backups.
7. **Observe for 24–48 hours**: check error logs, 5xx, 429, backup status and database size; mark the release official once clean.

### Rollback

- Keep the previous image/archive and `docker-compose.prod.yml`; on migration failure or a severe issue, roll back code/image first and restore from the pre-release backup if needed (SQLite via `deploy/restore.sh`, PostgreSQL via `pg_restore`).
- Avoid rolling back across migrations without a backup; the pre-release drill exists for this.
- Record current values before changing DNS or Caddy config and restore them on failure; never overwrite server-specific ICP redirect configuration with the application archive.

## 3. Suggested waiting-period order

1. Launch security and operations (section 1).
2. First-run experience: sample project, onboarding, empty states for import/share/comments.
3. Agent workflows: `AGENT.md`, MCP prompts, `npm run test:agent-eval` as a regression gate.
4. Stability/performance: PostgreSQL + Redis replicas, backup/restore, large files and concurrency.
5. Rehearse cutover/rollback; after ICP approval follow section 2 instead of retrying public port 443 during the wait.

## 4. References

- [deploy/README.en.md](deploy/README.en.md): Docker/Caddy deployment, backup/restore, monitoring and troubleshooting
- [SERVER.en.md](SERVER.en.md): environment variables, PostgreSQL/Redis/multi-instance, security boundaries
- [SSO.en.md](SSO.en.md): OIDC and SCIM setup and real provider integration
- [AGENT.en.md](AGENT.en.md): agent workflows and evaluation
- [deploy/idp/README.en.md](deploy/idp/README.en.md): real IdP integration checklist
- [deploy/monitoring/README.en.md](deploy/monitoring/README.en.md): Prometheus and Alertmanager setup
- [SECURITY.en.md](SECURITY.en.md): vulnerability reporting and scope

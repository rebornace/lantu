简体中文 | [English](RELEASE.en.md)

# 发布与备案切换清单

这份清单用于公网开放前（包括备案等待期）和备案通过后的切换。它不依赖公网 HTTPS 是否已经可用；备案期间可以先完成所有本地和 HTTP 验证，把不可验证的部分留到切换当天。

## 0. 自动化检查

```bash
# 1) 代码、迁移和全部测试（PostgreSQL / Redis 测试没有本机二进制或连接串时会自动跳过）
npm run build
npm run server:build
npm test

# 2) 生产环境变量检查：只报告缺失、占位符、弱口令和不一致，不打印敏感值
npm run release:check
# 或指定文件 / 严格模式（警告也视为失败）
node server/preflight.js --env .env.production --strict

# 3) 已运行实例的冒烟检查（HTTP 或 HTTPS）
node server/smoke.js --base http://127.0.0.1:8787
# 切换域名后连同跳转一起检查
node server/smoke.js --base https://你的域名 \
  --redirect http://你的域名/=https://你的域名/ \
  --redirect http://www.你的域名/=https://目标地址/
```

`npm run release:check` 会检查：`DOMAIN`/`PUBLIC_BASE_URL`、公开注册、备份加密、指标 Token、SSO/SCIM 配置、PostgreSQL/Redis 地址与占位符、S3 配置成对性和数值边界；也提醒 `.env.production` 权限过宽。

## 1. 公网开放前必须完成（P0）

- [ ] **轮换已暴露的凭证**：腾讯云 API AK/SK、服务器登录密码、任何出现在聊天/日志/提交里的 Token；更新部署机与 CI 的凭据，只在需要的地方保留新值。
- [ ] **仓库卫生**：`npm run test:repo-hygiene` 通过；仓库与历史里没有个人联系方式、真实设计文件、Token、Cookie 或 `.env.production`。
- [ ] **依赖审计**：查看 `npm audit`；新增依赖后运行 `npm run notices` 并提交 `THIRD-PARTY-NOTICES.md`。
- [ ] **环境检查**：`node server/preflight.js --env .env.production --strict` 通过；生产 `OPEN_REGISTRATION=0`，先创建首个团队所有者账号，再通过邀请/SSO/SCIM 加入其他人。
- [ ] **备份恢复演练（SQLite 与 PostgreSQL）**：
  - `npm run test:backup` 覆盖 SQLite 在线备份、加密、恢复和恢复前副本；
  - `npm run test:postgres` 覆盖 PostgreSQL `pg_dump`、加密备份、`pg_restore` 恢复到新库、双实例并发保存；
  - 在服务器上另做一次真实演练：运行 `deploy/backup-drill.sh --yes` 自动创建备份、在临时容器恢复并核对计数（SQLite）；PostgreSQL 用 `pg_restore` 恢复到临时库核对；记录恢复耗时。
- [ ] **SSO / SCIM 真实提供方联调**：按 [`deploy/idp/README.md`](deploy/idp/README.md) 清单，至少用一个真实 IdP（Keycloak、Auth0、Entra ID、Okta 等）验证：
  - OIDC 登录、回调地址 `https://域名/api/auth/sso/callback`、邮箱/名称映射、`SSO_ALLOWED_DOMAINS`、新用户加入（邀请/`SSO_TEAM_ID`/首个用户）、重放与错误提示；
  - SCIM Base URL `https://域名/scim/v2`、Bearer `SCIM_TOKEN`、创建/更新/停用/恢复用户、用户组同步、所有者不可停用；
  - 把验证结果记录到 issue 或内部文档，不只依赖 mock OIDC 测试。
- [ ] **核心路径验收**：
  - 新人：首个账号 → 导入设计稿 → 评论/验收 → 分享链接 → 交付检查；
  - 企业：SSO 登录 → SCIM 同步 → 团队/项目权限 → 审计 → 备份；
  - Agent：远程 `/mcp` 连接 → `get_design_context` / `get_design_changes` → `compare_screenshot` → Token 导出与漂移检查；`npm run test:agent-eval` 通过。
- [ ] **性能与稳定性基线**：记录大设计稿保存、并发 SSE、上传大文件、PostgreSQL+Redis 双实例的 CPU/内存/P95；至少验证一次 Redis 断线回退与恢复。测试结果写进发布说明，不要求追求极限数字。
- [ ] **监控与告警**：`/metrics` 可由 Prometheus 抓取（设置 `METRICS_TOKEN`）；按 [`deploy/monitoring/README.md`](deploy/monitoring/README.md) 启动 Prometheus/Alertmanager 或接入现有监控，配置 `up`、`lantu_backup_ok`、`lantu_backup_age_seconds`、`lantu_http_5xx_total` 和健康检查告警；确认磁盘、`/data`、`backups/` 容量。
- [ ] **浏览器与界面检查**：桌面 Chrome/Edge 完整走一遍；移动端分享查看页；分享密码/过期/下载限制；空状态、错误提示、SSO 回调和禁用 SSO 时的登录页。
- [ ] **法务与文案**：确认域名跳转仍符合既有约定（例如 `www.raai.cloud` 301 到目标页、`raai.cloud` 跳到 `www`，备案期间不要改动）；检查 README/登录页/分享页的对外文案和许可证。

## 2. 备案通过后的切换步骤

1. **切 DNS 前**：确认域名 A/AAAA 指向服务器，80/443 安全组放行；在 `/srv/lantu/.env.production` 设置 `DOMAIN`、`PUBLIC_BASE_URL=https://你的域名`、`OPEN_REGISTRATION=0`、`BACKUP_ENCRYPTION_KEY` 等；`node server/preflight.js --env .env.production --strict` 通过。
2. **更新生产 compose**：确认 `docker-compose.prod.yml` 保留服务器专用配置（备案跳转、证书挂载、IP 段等），且已透传 `PUBLIC_BASE_URL`、`SSO_*`、`SCIM_*`、`DATABASE_URL`、`REDIS_URL` 等变量；`docker compose --env-file .env.production -f docker-compose.prod.yml config >/dev/null` 无报错。
3. **重启/重建并等健康**：
   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
   docker compose --env-file .env.production -f docker-compose.prod.yml ps
   ```
   如果启用了 PostgreSQL/Redis，先确认外部服务可达、迁移成功；数据库迁移在启动时自动执行。
4. **HTTPS 验证**：`curl -I https://你的域名/` 返回正常；Caddy 证书签发/续期成功；`Set-Cookie` 带 `Secure`；HTTP 自动跳 HTTPS；SSO 回调地址可访问。
5. **冒烟**：`node server/smoke.js --base https://你的域名 ...` 全部通过（包括需要保留的 301 跳转）。
6. **真实冒烟账号**：用一个普通账号完成登录、打开示例项目、评论、分享链接查看；快速确认邮件/SSO/SCIM（若启用）和备份任务正常。
7. **观察 24–48 小时**：检查错误日志、5xx、429、备份状态和数据库体积；确认没有问题后再把新版本标记为正式发布。

### 回滚

- 保留上一版镜像/归档与 `docker-compose.prod.yml`；数据库迁移失败或出现严重问题时，先回退代码与镜像，再视情况从发布前备份恢复（SQLite 使用 `deploy/restore.sh`，PostgreSQL 使用 `pg_restore`）。
- 不建议在未备份的情况下回滚跨版本迁移；发布前备份与恢复演练就是为这一步准备的。
- 切换 DNS 或 Caddy 配置前记录当前值，出现问题时按记录恢复；备案跳转相关配置不要随应用镜像覆盖。

## 3. 备案等待期建议的迭代顺序

1. 发布前安全与运维（本清单第 1 节）。
2. 首次使用体验：示例项目、引导、导入/分享/评论空状态。
3. Agent 工作流：`AGENT.md`、MCP Prompts、`npm run test:agent-eval` 作为回归门槛。
4. 稳定性与性能：PostgreSQL + Redis 多实例、备份恢复、大文件与并发。
5. 准备切换与回滚演练；备案通过后按第 2 节执行，不在等待期反复尝试线上 443。

## 4. 参考

- [deploy/README.md](deploy/README.md)：Docker/Caddy 部署、备份恢复、监控与故障排查
- [SERVER.md](SERVER.md)：环境变量、PostgreSQL/Redis/多实例、安全边界
- [SSO.md](SSO.md)：OIDC 与 SCIM 配置和真实提供方对接
- [AGENT.md](AGENT.md)：Agent 工作流与评测
- [deploy/idp/README.md](deploy/idp/README.md)：真实 IdP 联调清单
- [deploy/monitoring/README.md](deploy/monitoring/README.md)：Prometheus 与 Alertmanager 配置
- [SECURITY.md](SECURITY.md)：漏洞报告与安全范围

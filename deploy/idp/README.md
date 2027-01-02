简体中文 | [English](README.en.md)

# 真实 IdP 联调清单（OIDC SSO + SCIM 2.0）

蓝兔的自动测试使用模拟 OIDC 提供方覆盖协议细节；上线前仍需用一个**真实**身份提供方（Keycloak、Microsoft Entra ID、Okta 等）做一次联调，并把结果记录下来。本清单不保存任何真实密钥。

## 1. 先准备 Lantu 端

在 `/srv/lantu/.env.production` 设置（按实际提供方替换）：

```bash
PUBLIC_BASE_URL=https://你的域名
SSO_ISSUER=https://id.example.com/realms/main
SSO_CLIENT_ID=lantu
SSO_CLIENT_SECRET=...
SSO_PROVIDER_NAME=Company SSO
SSO_SCOPES=openid email profile
SSO_ALLOWED_DOMAINS=example.com
# 新 SSO 用户默认加入的团队；不填则需要邀请、首用户或 OPEN_REGISTRATION
SSO_TEAM_ID=<team id>
SSO_ROLE=member
# SCIM（需要目录同步时）
SCIM_TOKEN=<至少 24 位随机字符串>
SCIM_TEAM_ID=<team id>
SCIM_ROLE=member
```

回调地址固定为：

```text
https://你的域名/api/auth/sso/callback
```

SCIM Base URL 固定为：

```text
https://你的域名/scim/v2
```

重启/重建应用后检查：

```bash
curl -s https://你的域名/api/auth/sso/status
# {"enabled":true,"providerName":"Company SSO"}
```

> 多实例部署时所有实例共享同一个 PostgreSQL（以及同一个 Redis）；SSO 的 state 存在数据库表，回调可以落在任意实例。请让 `PUBLIC_BASE_URL` 与反向代理的真实 Host/协议一致，并正确设置 `TRUST_PROXY`。

## 2. 常见提供方配置要点

### Keycloak（OIDC）

1. 创建 Realm 和 OIDC Client（Client authentication 开启，Standard flow）。
2. Valid redirect URI 填 `https://你的域名/api/auth/sso/callback`；Web Origins 按需填 `https://你的域名`。
3. `SSO_ISSUER` 填 `https://<keycloak-host>/realms/<realm>`，`SSO_CLIENT_ID`/`SSO_CLIENT_SECRET` 对应客户端凭据。
4. Scope 包含 `openid email profile`；在 Client scopes 中确保 ID token 带 `email`、`email_verified`、`name`（或通过 userinfo 提供）。
5. Keycloak 本身不内置 SCIM 服务端；SCIM 同步由支持 SCIM 的 IdP 或同步网关调用 Lantu 的 `/scim/v2`。

### Microsoft Entra ID（OIDC + SCIM）

1. App registrations → 新建应用 → Authentication → 添加 Web Redirect URI `https://你的域名/api/auth/sso/callback`；创建 Client secret。
2. `SSO_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0`，`SSO_CLIENT_ID=<Application client id>`，`SSO_CLIENT_SECRET=<secret>`。
3. Token configuration 中确认包含 `email`（或 `preferred_username`/`upn`）、`name`；`SSO_ALLOWED_DOMAINS` 填企业邮箱域名。
4. SCIM：Enterprise applications → 新建非应用库应用（如 Lantu）→ Provisioning → Automatic：
   - Tenant URL：`https://你的域名/scim/v2`
   - Secret Token：`SCIM_TOKEN`
   - 映射：`userPrincipalName`/`mail` → `userName`，`displayName` → `displayName`，`active` 按启停映射；组同步映射到 `Groups`（成员需已在团队中）。
5. 先点 Test Connection，再按需开启 Provisioning 并观察同步日志。

### Okta（OIDC + SCIM）

1. 创建 OIDC Web 应用：Sign-in redirect URI 填回调地址；`SSO_ISSUER=https://<org>.okta.com/oauth2/default`（或自定义授权服务器），Client ID/Secret 填入环境变量；scope 至少 `openid profile email`。
2. 创建 SCIM 2.0 应用：SCIM connector base URL `https://你的域名/scim/v2`，Unique identifier field 用 `userName`，Authentication 选 HTTP Header / Bearer 并填 `SCIM_TOKEN`。
3. 在 Provisioning 中启用 Create/Update/Deactivate Users；映射 `userName`、`displayName`、`active`，Group Push 映射到 `Groups`。
4. 先 Assign 一个测试账号，确认创建成功后再全量分配。

## 3. 联调验收清单

- [ ] `GET /api/auth/sso/status` 返回 `enabled: true` 与正确的 `providerName`。
- [ ] 浏览器访问登录页显示 SSO 入口；点击后跳转到提供方，再用测试账号登录回到 `/#/main/sso?token=...` 并进入工作台。
- [ ] 首次登录的新账号按策略加入：邀请 / `SSO_TEAM_ID` / 首用户 / 开放注册；未授权账号被拒绝并看到 `not_invited` 或域名不在白名单的提示。
- [ ] 再次登录复用同一账号，不会创建重复用户；重放或过期 state 被拒绝。
- [ ] 配置 `SSO_ALLOWED_DOMAINS` 后，外部域名账号无法登录。
- [ ] SCIM `ServiceProviderConfig` 可读取（`curl -H "Authorization: Bearer $SCIM_TOKEN" https://域名/scim/v2/ServiceProviderConfig`）。
- [ ] SCIM 创建测试用户（`application/scim+json`），能被列出/过滤；用该邮箱 SSO 登录成功。
- [ ] SCIM `PATCH active=false` 或 `DELETE` 后，该用户不能再登录或访问；`active=true` 可恢复；团队所有者不可被停用/删除。
- [ ] SCIM 用户组创建/改名/替换成员/删除正常，成员必须已是团队成员。
- [ ] 审计能看到 SSO 登录与 SCIM 变更事件（`auth.sso`、`scim.user.*`、`scim.group.*`）。
- [ ] 在服务器的 `GET /api/health`（容器内）或日志中确认没有 500/解密错误。

## 4. SCIM 冒烟命令

```bash
BASE=https://你的域名
TOKEN="$SCIM_TOKEN"
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/scim/v2/ServiceProviderConfig"
curl -s -X POST "$BASE/scim/v2/Users" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/scim+json" \
  -d '{"schemas":["urn:ietf:params:scim:schemas:core:2.0:User"],"userName":"sso-test@example.com","displayName":"SSO Test","active":true}'
# 从响应里取 id，然后测试停用（会移出团队）与恢复
curl -s -X PATCH "$BASE/scim/v2/Users/<id>" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/scim+json" \
  -d '{"schemas":["urn:ietf:params:scim:api:messages:2.0:PatchOp"],"Operations":[{"op":"replace","path":"active","value":false}]}'
```

测试完成后在 IdP 或 SCIM 中清理测试用户/组，并确认测试账号无法再登录。若验证失败，先查 `docker compose logs lantu` 与 `GET /api/auth/sso/status`，再核对回调地址、`PUBLIC_BASE_URL`、客户端密钥、允许域名和 `SCIM_TEAM_ID`。

## 5. 常见失败原因

| 现象 | 检查 |
| --- | --- |
| 登录按钮不显示 | `SSO_ISSUER`/`SSO_CLIENT_ID` 是否设置并重启容器；`/api/auth/sso/status` |
| 跳回 `error=redirect_uri_mismatch`（提供方页面） | 提供方的回调地址必须与 `https://域名/api/auth/sso/callback` 完全一致 |
| 跳回 `error=invalid_token` | 系统时间、issuer/audience、`SSO_CLIENT_ID`、JWKS 可达性、nonce |
| 跳回 `error=domain_not_allowed` | `SSO_ALLOWED_DOMAINS` 与邮箱域名是否一致 |
| 跳回 `error=not_invited` | 是否已邀请、`SSO_TEAM_ID` 是否存在，或是否需要开放注册 |
| SCIM 401 | `SCIM_TOKEN` 与 IdP 填写的 Bearer Token 是否一致 |
| SCIM 503 | `SCIM_TEAM_ID` 是否指向存在的团队；多个团队时不能留空 |
| SCIM 409 uniqueness | `userName` 已存在；先查询/更新已有用户 |

简体中文 | [English](SSO.en.md)

# SSO 与 SCIM

蓝兔支持通过标准 **OIDC（OpenID Connect）** 单点登录，以及 **SCIM 2.0** 自动同步用户和用户组。两者都只在服务端模式下生效，配置全部通过环境变量完成。

## OIDC SSO

### 配置

在身份提供方（Keycloak、Auth0、Azure AD / Entra ID、Okta、Google Workspace 等）创建一个 OIDC Web 应用，回调地址填：

```text
https://你的域名/api/auth/sso/callback
```

然后在服务端环境变量（例如 `.env.production`）中设置：

| 变量 | 说明 |
| --- | --- |
| `SSO_ISSUER` | OIDC Issuer URL，例如 `https://id.example.com/realms/main`；服务端会读取 `{issuer}/.well-known/openid-configuration` |
| `SSO_CLIENT_ID` | 客户端 ID |
| `SSO_CLIENT_SECRET` | 客户端密钥；公共客户端（只用 PKCE）可以留空 |
| `SSO_PROVIDER_NAME` | 登录页按钮上显示的名称，默认 `SSO` |
| `SSO_SCOPES` | 申请的 scope，默认 `openid email profile` |
| `SSO_ALLOWED_DOMAINS` | 可选，逗号分隔的邮箱域名白名单，例如 `example.com,corp.example.com` |
| `SSO_TEAM_ID` | 可选，新 SSO 用户加入的团队 id；不填时依赖邀请或 `OPEN_REGISTRATION=1` |
| `SSO_ROLE` | `SSO_TEAM_ID` 团队里的角色：`admin` / `member` / `viewer`，默认 `member`（不能通过 SSO 创建所有者） |
| `PUBLIC_BASE_URL` | 可选，服务端对外的地址，例如 `https://design.example.com`；用于拼回调地址，反向代理后建议设置 |

重启服务端后，登录页会自动显示 SSO 入口（`GET /api/auth/sso/status` 返回 `enabled: true` 时）。访问 `/api/auth/sso/login` 会跳转到身份提供方，回调成功后浏览器回到 `/#/main/sso?token=...&account=...` 并自动进入工作台。

### 新用户如何加入

- 服务器上还没有任何账号：第一个 SSO 用户会成为默认团队的所有者（首次部署可以直接用 SSO 创建管理员）。
- 管理员已用邮箱邀请该账号：自动接受邀请并加入被邀请的团队。
- 配置了 `SSO_TEAM_ID`：新建的 SSO 用户加入该团队，角色由 `SSO_ROLE` 决定。
- `OPEN_REGISTRATION=1`：按开放注册流程创建新用户和团队。
- 已存在的账号：直接登录，沿用原团队和角色；不会因为 SCIM 删除成员而自动重新加入。

### 安全说明

- 使用 Authorization Code Flow + PKCE（S256）与 `nonce`；state 与 PKCE verifier 保存在数据库表 `sso_login_states`，10 分钟过期，回调时以单条 `DELETE ... RETURNING` 原子取走，只能使用一次；多实例共享同一个数据库时，回调可以落在任意实例。
- 校验 ID token：通过发现文档的 `jwks_uri` 获取公钥并验签（支持 RS / PS / ES 的 256/384/512），检查 `iss`、`aud`、`exp`、`nbf`、`nonce` 与 `sub`。
- 默认要求 ID token（或 userinfo）里有邮箱/账号；`email_verified: false` 会被拒绝；配置 `SSO_ALLOWED_DOMAINS` 后只允许指定邮箱域名。
- 密码为空的外部账号只能通过 SSO 登录；管理员仍可通过 `reset-password.js` 为其设置本地密码。
- 登录入口按地址限流；回调地址由 `PUBLIC_BASE_URL` 或请求的公开地址决定，请确保反向代理只传递真实 Host / 协议。

## SCIM 2.0

蓝兔提供 SCIM 2.0 端点，供 Okta、Entra ID、Keycloak 等身份提供方自动开通/停用成员、同步用户组。

### 配置

| 变量 | 说明 |
| --- | --- |
| `SCIM_TOKEN` | 必填才启用 SCIM；请求需带 `Authorization: Bearer <SCIM_TOKEN>`，请使用足够长的随机字符串 |
| `SCIM_TEAM_ID` | SCIM 管理的团队 id；只有一个团队时可留空自动选中，多个团队时必须设置 |
| `SCIM_ROLE` | SCIM 新建成员的角色：`admin` / `member` / `viewer`，默认 `member` |

身份提供方里的 SCIM Base URL 填：

```text
https://你的域名/scim/v2
```

认证方式选 Bearer Token，填入 `SCIM_TOKEN`。

### 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/scim/v2/ServiceProviderConfig` | 服务能力（PATCH、过滤、认证方式） |
| GET | `/scim/v2/ResourceTypes`、`/scim/v2/Schemas` | 资源类型与属性定义 |
| GET / POST | `/scim/v2/Users` | 列出/创建成员；支持 `filter=userName eq "..."`、`startIndex`、`count`（默认 100，最大 200） |
| GET / PUT / PATCH / DELETE | `/scim/v2/Users/:id` | 读取、替换、修改（`displayName`、`userName`、`active`）、移除成员 |
| GET / POST | `/scim/v2/Groups` | 列出/创建用户组；支持 `filter=displayName eq "..."`、分页 |
| GET / PUT / PATCH / DELETE | `/scim/v2/Groups/:id` | 读取、替换、修改（`displayName`、`members`）与删除用户组 |

说明：

- SCIM `User` 对应团队成员：`userName`/邮箱就是蓝兔账号，`displayName` 是显示名；新建的用户没有本地密码，之后通过 OIDC SSO 登录即可。
- `active: false`（或 `DELETE /Users/:id`）会把成员移出团队，其会话与项目访问随之失效；`PATCH active=true` 可以重新加入。团队所有者不能通过 SCIM 停用或删除。
- SCIM `Group` 对应蓝兔的团队用户组，成员必须已经在团队中。
- 返回标准 `application/scim+json` 与 SCIM 错误格式；写请求按地址限流。
- 用户删除/停用不会删除其全局账号或历史数据，只移除该团队中的成员关系。
- SCIM 变更会写入团队审计（`scim.user.*`、`scim.group.*`）。

真实提供方的配置步骤与联调验收清单见 [`deploy/idp/README.md`](deploy/idp/README.md)。

## 相关环境变量示例

```bash
# OIDC SSO（配置后登录页自动出现 SSO 入口）
# SSO_ISSUER=https://id.example.com/realms/main
# SSO_CLIENT_ID=lantu
# SSO_CLIENT_SECRET=change-me
# SSO_PROVIDER_NAME=Company SSO
# SSO_SCOPES=openid email profile
# SSO_ALLOWED_DOMAINS=example.com
# SSO_TEAM_ID=
# SSO_ROLE=member

# SCIM 2.0（配置后启用 /scim/v2）
# SCIM_TOKEN=change-to-a-long-random-token
# SCIM_TEAM_ID=
# SCIM_ROLE=member

# 反向代理后的公开地址（用于 SSO 回调）
# PUBLIC_BASE_URL=https://design.example.com
```

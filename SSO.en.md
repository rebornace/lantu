[简体中文](SSO.md) | English

# SSO and SCIM

Lantu supports standard **OIDC (OpenID Connect)** single sign-on and **SCIM 2.0** provisioning for users and groups. Both work in server mode and are configured entirely through environment variables.

## OIDC SSO

### Configuration

Create an OIDC web application with your identity provider (Keycloak, Auth0, Azure AD / Entra ID, Okta, Google Workspace, etc.) with the callback URL:

```text
https://your-domain/api/auth/sso/callback
```

Then set these variables on the server (for example in `.env.production`):

| Variable | Description |
| --- | --- |
| `SSO_ISSUER` | OIDC Issuer URL, for example `https://id.example.com/realms/main`; the server reads `{issuer}/.well-known/openid-configuration` |
| `SSO_CLIENT_ID` | Client id |
| `SSO_CLIENT_SECRET` | Client secret; leave empty for a public client using PKCE only |
| `SSO_PROVIDER_NAME` | Label shown on the login page button; default `SSO` |
| `SSO_SCOPES` | Requested scopes; default `openid email profile` |
| `SSO_ALLOWED_DOMAINS` | Optional comma-separated email domain allowlist, e.g. `example.com,corp.example.com` |
| `SSO_TEAM_ID` | Optional team id for newly provisioned SSO users; without it use invitations or `OPEN_REGISTRATION=1` |
| `SSO_ROLE` | Role in the `SSO_TEAM_ID` team: `admin` / `member` / `viewer`, default `member` (SSO never grants owner) |
| `PUBLIC_BASE_URL` | Optional public base URL, e.g. `https://design.example.com`; used to build the callback URL and recommended behind a reverse proxy |

After restarting the server, the login page shows the SSO entry automatically when `GET /api/auth/sso/status` returns `enabled: true`. Visiting `/api/auth/sso/login` redirects to your provider; after success the browser returns to `/#/main/sso?token=...&account=...` and enters the workbench.

### How new users join

- Empty server: the first SSO user becomes owner of the default team (you can bootstrap an administrator through SSO).
- An invitation exists for the email: it is accepted and the user joins the invited team.
- `SSO_TEAM_ID` is set: newly created SSO users join that team with the `SSO_ROLE` role.
- `OPEN_REGISTRATION=1`: the open-registration flow creates the user and team.
- Existing accounts simply sign in with their existing teams and roles; deletion from SCIM does not automatically add them back.

### Security notes

- Authorization Code Flow with PKCE (S256) and `nonce`; state and PKCE verifier live in the `sso_login_states` table for 10 minutes and are consumed atomically on callback with one `DELETE ... RETURNING`, so a state is single-use and a callback may land on any replica sharing the database.
- ID tokens are verified with the provider's `jwks_uri` (RS / PS / ES 256/384/512) and checked for `iss`, `aud`, `exp`, `nbf`, `nonce` and `sub`.
- An email/account from the ID token (or userinfo) is required; `email_verified: false` is rejected; `SSO_ALLOWED_DOMAINS` restricts email domains when set.
- External accounts have no password and can only sign in through SSO; administrators can still give them a local password with `reset-password.js`.
- The login entry is rate limited per address; callback URLs use `PUBLIC_BASE_URL` or the request's public address, so make sure your reverse proxy forwards the real Host / protocol.

## SCIM 2.0

Lantu exposes SCIM 2.0 endpoints so Okta, Entra ID, Keycloak and similar providers can provision, deactivate and group team members.

### Configuration

| Variable | Description |
| --- | --- |
| `SCIM_TOKEN` | Required to enable SCIM; requests must send `Authorization: Bearer <SCIM_TOKEN>`; use a long random value |
| `SCIM_TEAM_ID` | Team managed by SCIM; optional when the server has only one team, required with multiple teams |
| `SCIM_ROLE` | Role for SCIM-created members: `admin` / `member` / `viewer`, default `member` |

Set the provider's SCIM Base URL to:

```text
https://your-domain/scim/v2
```

Choose Bearer Token authentication and enter `SCIM_TOKEN`.

### Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/scim/v2/ServiceProviderConfig` | Capabilities (PATCH, filter, authentication) |
| GET | `/scim/v2/ResourceTypes`, `/scim/v2/Schemas` | Resource types and attribute schemas |
| GET / POST | `/scim/v2/Users` | List/create members; supports `filter=userName eq "..."`, `startIndex`, `count` (default 100, max 200) |
| GET / PUT / PATCH / DELETE | `/scim/v2/Users/:id` | Read, replace, modify (`displayName`, `userName`, `active`) and remove members |
| GET / POST | `/scim/v2/Groups` | List/create user groups; supports `filter=displayName eq "..."` and paging |
| GET / PUT / PATCH / DELETE | `/scim/v2/Groups/:id` | Read, replace, modify (`displayName`, `members`) and delete user groups |

Notes:

- A SCIM `User` is a team member; `userName`/email is the Lantu account and `displayName` is the display name. Created users have no local password and sign in later through OIDC SSO.
- `active: false` (or `DELETE /Users/:id`) removes team membership and revokes access; `PATCH active=true` adds the member back. Team owners cannot be deactivated or deleted through SCIM.
- A SCIM `Group` maps to Lantu's team user groups; members must already belong to the team.
- Responses and errors use standard `application/scim+json`; writes are rate limited per address.
- Deleting/deactivating a user removes only that team's membership, not the global account or history.
- SCIM changes are written to the team audit log (`scim.user.*`, `scim.group.*`).

Provider setup steps and the integration acceptance checklist are in [`deploy/idp/README.en.md`](deploy/idp/README.en.md).

## Example environment variables

```bash
# OIDC SSO (the login page shows the SSO entry once configured)
# SSO_ISSUER=https://id.example.com/realms/main
# SSO_CLIENT_ID=lantu
# SSO_CLIENT_SECRET=change-me
# SSO_PROVIDER_NAME=Company SSO
# SSO_SCOPES=openid email profile
# SSO_ALLOWED_DOMAINS=example.com
# SSO_TEAM_ID=
# SSO_ROLE=member

# SCIM 2.0 (enables /scim/v2 once configured)
# SCIM_TOKEN=change-to-a-long-random-token
# SCIM_TEAM_ID=
# SCIM_ROLE=member

# Public base URL behind a reverse proxy (used for the SSO callback)
# PUBLIC_BASE_URL=https://design.example.com
```

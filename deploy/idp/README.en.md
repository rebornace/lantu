[简体中文](README.md) | English

# Real IdP integration checklist (OIDC SSO + SCIM 2.0)

Lantu's automated tests cover the protocol with a mock OIDC provider. Before launch, run one real identity provider (Keycloak, Microsoft Entra ID, Okta, etc.) end to end and record the result. This checklist contains no real secrets.

## 1. Prepare Lantu

Set these in `/srv/lantu/.env.production` (replace with your provider values):

```bash
PUBLIC_BASE_URL=https://your-domain
SSO_ISSUER=https://id.example.com/realms/main
SSO_CLIENT_ID=lantu
SSO_CLIENT_SECRET=...
SSO_PROVIDER_NAME=Company SSO
SSO_SCOPES=openid email profile
SSO_ALLOWED_DOMAINS=example.com
# Team for new SSO users; without it use invitations, first user or OPEN_REGISTRATION
SSO_TEAM_ID=<team id>
SSO_ROLE=member
# SCIM (when directory sync is needed)
SCIM_TOKEN=<random string, at least 24 chars>
SCIM_TEAM_ID=<team id>
SCIM_ROLE=member
```

Callback URL:

```text
https://your-domain/api/auth/sso/callback
```

SCIM Base URL:

```text
https://your-domain/scim/v2
```

Restart/recreate the app and check:

```bash
curl -s https://your-domain/api/auth/sso/status
# {"enabled":true,"providerName":"Company SSO"}
```

> In multi-instance deployments every replica shares the same PostgreSQL (and Redis); SSO state lives in the database and the callback can land on any replica. Keep `PUBLIC_BASE_URL` aligned with the proxy's real Host/protocol and configure `TRUST_PROXY` correctly.

## 2. Provider notes

### Keycloak (OIDC)

1. Create a realm and an OIDC client (Client authentication on, Standard flow).
2. Set the Valid redirect URI to `https://your-domain/api/auth/sso/callback`; add `https://your-domain` to Web Origins as needed.
3. Set `SSO_ISSUER` to `https://<keycloak-host>/realms/<realm>`; use the client id/secret for `SSO_CLIENT_ID`/`SSO_CLIENT_SECRET`.
4. Include scopes `openid email profile`; ensure the ID token (or userinfo) carries `email`, `email_verified` and `name`.
5. Keycloak has no built-in SCIM server; SCIM provisioning comes from a SCIM-capable IdP or sync gateway calling Lantu's `/scim/v2`.

### Microsoft Entra ID (OIDC + SCIM)

1. App registrations → new app → Authentication → add Web Redirect URI `https://your-domain/api/auth/sso/callback`; create a client secret.
2. `SSO_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0`, `SSO_CLIENT_ID=<application client id>`, `SSO_CLIENT_SECRET=<secret>`.
3. In Token configuration ensure `email` (or `preferred_username`/`upn`) and `name` are present; set `SSO_ALLOWED_DOMAINS` to your corporate domain.
4. SCIM: Enterprise applications → new non-gallery app → Provisioning → Automatic:
   - Tenant URL: `https://your-domain/scim/v2`
   - Secret Token: `SCIM_TOKEN`
   - Mappings: `userPrincipalName`/`mail` → `userName`, `displayName` → `displayName`, `active` to enable/disable; map groups to `Groups` (members must already belong to the team).
5. Run Test Connection first, then enable provisioning and watch the sync logs.

### Okta (OIDC + SCIM)

1. Create an OIDC Web app; Sign-in redirect URI is the callback URL; `SSO_ISSUER=https://<org>.okta.com/oauth2/default` (or your custom authorization server); fill Client ID/Secret; scopes `openid profile email`.
2. Create a SCIM 2.0 app: SCIM connector base URL `https://your-domain/scim/v2`, unique identifier `userName`, Authentication HTTP Header / Bearer with `SCIM_TOKEN`.
3. Enable Create/Update/Deactivate Users; map `userName`, `displayName`, `active`; push groups to `Groups`.
4. Assign one test user first; assign everyone only after it works.

## 3. Acceptance checklist

- [ ] `GET /api/auth/sso/status` returns `enabled: true` and the intended `providerName`.
- [ ] The login page shows the SSO entry; clicking redirects to the provider and back to `/#/main/sso?token=...` into the workbench.
- [ ] A new account joins via invitation / `SSO_TEAM_ID` / first user / open registration; uninvited accounts get `not_invited` or the domain error.
- [ ] A second login reuses the same user; replayed/expired state is rejected.
- [ ] With `SSO_ALLOWED_DOMAINS`, other email domains cannot sign in.
- [ ] SCIM `ServiceProviderConfig` is readable (`curl -H "Authorization: Bearer $SCIM_TOKEN" https://domain/scim/v2/ServiceProviderConfig`).
- [ ] SCIM creates a test user (`application/scim+json`), filters it, and the same email signs in via SSO.
- [ ] SCIM `PATCH active=false` or `DELETE` blocks sign-in/access; `active=true` restores it; team owners cannot be deactivated/deleted.
- [ ] SCIM group create/rename/replace members/delete works; members must already be in the team.
- [ ] Audit shows SSO login and SCIM changes (`auth.sso`, `scim.user.*`, `scim.group.*`).
- [ ] Server logs/health inside the container show no 500s or decryption errors.

## 4. SCIM smoke commands

```bash
BASE=https://your-domain
TOKEN="$SCIM_TOKEN"
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/scim/v2/ServiceProviderConfig"
curl -s -X POST "$BASE/scim/v2/Users" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/scim+json" \
  -d '{"schemas":["urn:ietf:params:scim:schemas:core:2.0:User"],"userName":"sso-test@example.com","displayName":"SSO Test","active":true}'
# Take id from the response, then test deactivation (removes membership) and reactivation
curl -s -X PATCH "$BASE/scim/v2/Users/<id>" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/scim+json" \
  -d '{"schemas":["urn:ietf:params:scim:api:messages:2.0:PatchOp"],"Operations":[{"op":"replace","path":"active","value":false}]}'
```

Clean up test users/groups in the IdP/SCIM afterwards and confirm the test account cannot sign in. On failure check `docker compose logs lantu`, `/api/auth/sso/status`, callback URL, `PUBLIC_BASE_URL`, client secret, allowed domains and `SCIM_TEAM_ID`.

## 5. Common failures

| Symptom | Check |
| --- | --- |
| SSO button hidden | Are `SSO_ISSUER`/`SSO_CLIENT_ID` set and the container restarted? Check `/api/auth/sso/status` |
| `redirect_uri_mismatch` at provider | Callback must exactly equal `https://domain/api/auth/sso/callback` |
| `error=invalid_token` | Clock skew, issuer/audience, `SSO_CLIENT_ID`, JWKS reachability, nonce |
| `error=domain_not_allowed` | `SSO_ALLOWED_DOMAINS` vs email domain |
| `error=not_invited` | Invitation existing, `SSO_TEAM_ID` exists, or registration open |
| SCIM 401 | `SCIM_TOKEN` vs the Bearer Token entered in the IdP |
| SCIM 503 | `SCIM_TEAM_ID` points to an existing team; required with multiple teams |
| SCIM 409 uniqueness | `userName` already exists; query/update the existing user |

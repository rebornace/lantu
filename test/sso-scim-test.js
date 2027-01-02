/* SSO (OIDC authorization code + PKCE + JWKS) and SCIM 2.0 provisioning against a real server and a mock OIDC
   provider on local HTTP servers. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-sso-scim-"));
const port = 16520 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";
const PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
const ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicJwk = publicKey.export({ format: "jwk" });
publicJwk.kid = "test-key";
publicJwk.use = "sig";
publicJwk.alg = "RS256";

let oidcPort = 0;
let oidcBase = "";
const oidcState = {
  nonce: "",
  challenge: "",
  email: "sso-user@example.com",
  name: "SSO 用户",
  sub: "oidc-sub-1",
  browserEmail: "ui-sso@example.com",
  tokenChecks: {}
};

function signJwt(header, payload) {
  const head = Buffer.from(JSON.stringify(header)).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.sign("RSA-SHA256", Buffer.from(head + "." + body), privateKey).toString("base64url");
  return head + "." + body + "." + signature;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

const oidcServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1:" + oidcPort);
  const json = (status, value) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  };
  if (url.pathname === "/.well-known/openid-configuration") {
    return json(200, {
      issuer: oidcBase,
      authorization_endpoint: oidcBase + "/authorize",
      token_endpoint: oidcBase + "/token",
      jwks_uri: oidcBase + "/jwks",
      userinfo_endpoint: oidcBase + "/userinfo",
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"]
    });
  }
  if (url.pathname === "/authorize") {
    oidcState.email = oidcState.browserEmail;
    oidcState.name = "UI SSO 用户";
    oidcState.sub = "oidc-sub-ui";
    oidcState.nonce = url.searchParams.get("nonce") || "";
    oidcState.challenge = url.searchParams.get("code_challenge") || "";
    const target = new URL(String(url.searchParams.get("redirect_uri") || ""));
    target.searchParams.set("code", "ui-code");
    target.searchParams.set("state", String(url.searchParams.get("state") || ""));
    res.writeHead(302, { location: target.toString() });
    return res.end();
  }
  if (url.pathname === "/jwks") return json(200, { keys: [publicJwk] });
  if (url.pathname === "/token" && req.method === "POST") {
    const raw = await readBody(req);
    const form = new URLSearchParams(raw);
    const challenge = crypto.createHash("sha256").update(String(form.get("code_verifier") || "")).digest("base64url");
    oidcState.tokenChecks = {
      grant: form.get("grant_type"),
      code: form.get("code"),
      clientId: form.get("client_id"),
      secret: form.get("client_secret"),
      redirectUri: form.get("redirect_uri"),
      pkce: challenge === oidcState.challenge
    };
    if (form.get("grant_type") !== "authorization_code" || form.get("client_id") !== "lantu-client" ||
        form.get("client_secret") !== "lantu-secret" || challenge !== oidcState.challenge) {
      return json(400, { error: "invalid_grant" });
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    const idToken = signJwt({ alg: "RS256", kid: "test-key", typ: "JWT" }, {
      iss: oidcBase,
      aud: "lantu-client",
      sub: oidcState.sub,
      email: oidcState.email,
      email_verified: true,
      name: oidcState.name,
      nonce: oidcState.nonce,
      iat: nowSeconds,
      exp: nowSeconds + 600
    });
    return json(200, { token_type: "Bearer", access_token: "mock-access-token", expires_in: 600, id_token: idToken });
  }
  if (url.pathname === "/userinfo") {
    const auth = String(req.headers.authorization || "");
    if (auth !== "Bearer mock-access-token") return json(401, { error: "invalid_token" });
    return json(200, { sub: oidcState.sub, email: oidcState.email, email_verified: true, name: oidcState.name });
  }
  json(404, { error: "not_found" });
});

let server = null;
let browser = null;
let serverOutput = "";
const edge = require("./browser").executable;
const debugPort = port + 300;
function startLantu() {
  return spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
    cwd: appDir,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: path.join(temp, "sso-scim.sqlite"),
      STORAGE_DIR: path.join(temp, "files"),
      STORAGE_DRIVER: "local",
      PUBLIC_DIR: path.join(appDir, "dist"),
      ACCESS_LOG: "0",
      SSO_ISSUER: oidcBase,
      SSO_CLIENT_ID: "lantu-client",
      SSO_CLIENT_SECRET: "lantu-secret",
      SSO_PROVIDER_NAME: "TestID",
      SCIM_TOKEN: "scim-secret-token-123",
      SCIM_ROLE: "member"
    }),
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function request(method, pathname, token, body, contentType) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = token.indexOf("Bearer ") === 0 ? token : "Bearer " + token;
    if (payload) {
      headers["content-type"] = contentType || "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* ignore */ }
        resolve({ status: res.statusCode, json, text, headers: res.headers });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-400));
}

function callbackParams(location) {
  const target = new URL(location);
  const raw = target.hash.replace(/^#/, "");
  const query = raw.split("?")[1] || "";
  const params = {};
  query.split("&").forEach((pair) => {
    const bits = pair.split("=");
    if (bits[0]) params[decodeURIComponent(bits[0])] = decodeURIComponent(bits[1] || "");
  });
  return { target, params };
}

async function startSso(email, name, sub, overrideNonce) {
  oidcState.email = email;
  oidcState.name = name;
  oidcState.sub = sub;
  const login = await request("GET", "/api/auth/sso/login");
  const location = String(login.headers.location || "");
  const auth = new URL(location);
  oidcState.nonce = overrideNonce || auth.searchParams.get("nonce") || "";
  oidcState.challenge = auth.searchParams.get("code_challenge") || "";
  return {
    login,
    location,
    auth,
    state: auth.searchParams.get("state") || "",
    nonce: auth.searchParams.get("nonce") || "",
    challenge: auth.searchParams.get("code_challenge") || ""
  };
}

(async () => {
  const results = { sso: {}, scim: {} };
  try {
    await new Promise((resolve) => oidcServer.listen(0, "127.0.0.1", resolve));
    oidcPort = oidcServer.address().port;
    oidcBase = "http://127.0.0.1:" + oidcPort;
    server = startLantu();
    server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
    server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });
    await waitForServer();

    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "Owner"
    });
    const ownerSession = owner.json.token;
    const teamId = owner.json.team.id;
    const invite = await request("POST", "/api/teams/" + encodeURIComponent(teamId) + "/members", ownerSession, {
      account: "sso-user@example.com", role: "member"
    });

    const status = await request("GET", "/api/auth/sso/status");
    const first = await startSso("sso-user@example.com", "SSO 用户", "oidc-sub-1");
    results.sso.status = { status: status.status, body: status.json };
    results.sso.inviteStatus = invite.status;
    results.sso.login = {
      status: first.login.status,
      authorize: first.auth.origin + first.auth.pathname,
      clientId: first.auth.searchParams.get("client_id"),
      redirectUri: first.auth.searchParams.get("redirect_uri"),
      scope: first.auth.searchParams.get("scope"),
      hasState: Boolean(first.state),
      hasNonce: Boolean(first.nonce),
      hasChallenge: Boolean(first.challenge),
      method: first.auth.searchParams.get("code_challenge_method")
    };
    const callback = await request("GET", "/api/auth/sso/callback?code=mock-code&state=" + encodeURIComponent(first.state));
    const parsed = callbackParams(String(callback.headers.location || ""));
    const ssoToken = parsed.params.token || "";
    const me = ssoToken ? await request("GET", "/api/me", ssoToken) : null;
    const replay = await request("GET", "/api/auth/sso/callback?code=mock-code&state=" + encodeURIComponent(first.state));
    const replayParams = callbackParams(String(replay.headers.location || ""));
    const wrongNonceLogin = await startSso("sso-user@example.com", "SSO 用户", "oidc-sub-1", "wrong-nonce");
    const wrongNonce = await request("GET", "/api/auth/sso/callback?code=mock-code&state=" + encodeURIComponent(wrongNonceLogin.state));
    const wrongNonceParams = callbackParams(String(wrongNonce.headers.location || ""));
    const uninvited = await startSso("stranger@example.com", "Stranger", "oidc-sub-2");
    const uninvitedCallback = await request("GET", "/api/auth/sso/callback?code=mock-code&state=" + encodeURIComponent(uninvited.state));
    const uninvitedParams = callbackParams(String(uninvitedCallback.headers.location || ""));
    results.sso.callback = {
      status: callback.status,
      redirect: String(callback.headers.location || "").replace(/token=[^&]+/, "token=<redacted>"),
      tokenPrefix: ssoToken.slice(0, 4),
      tokenLength: ssoToken.length,
      account: parsed.params.account,
      hasSessionCookie: String(callback.headers["set-cookie"] || "").includes("yt_session="),
      meStatus: me && me.status,
      meAccount: me && me.json && me.json.user && me.json.user.account,
      meName: me && me.json && me.json.user && me.json.user.name,
      teamIds: me && me.json && me.json.teams && me.json.teams.map((team) => team.id),
      tokenChecks: oidcState.tokenChecks,
      replayError: replayParams.params.error,
      wrongNonceError: wrongNonceParams.params.error,
      uninvitedError: uninvitedParams.params.error
    };
    /* Existing SSO account logs in again without duplicate users, and SCIM-created users can later SSO too. */
    const second = await startSso("sso-user@example.com", "SSO 用户", "oidc-sub-1");
    const secondCallback = await request("GET", "/api/auth/sso/callback?code=mock-code-2&state=" + encodeURIComponent(second.state));
    const secondParsed = callbackParams(String(secondCallback.headers.location || ""));
    const secondMe = secondParsed.params.token ? await request("GET", "/api/me", secondParsed.params.token) : null;
    results.sso.secondLogin = {
      status: secondCallback.status,
      sameUser: Boolean(secondMe && me && secondMe.json.user.id === me.json.user.id),
      account: secondParsed.params.account
    };

    /* ---------------- SCIM ---------------- */
    const scimAuth = "Bearer scim-secret-token-123";
    const scimType = "application/scim+json";
    const unauthorized = await request("GET", "/scim/v2/Users");
    const wrongToken = await request("GET", "/scim/v2/Users", "Bearer wrong");
    const config = await request("GET", "/scim/v2/ServiceProviderConfig", scimAuth);
    const types = await request("GET", "/scim/v2/ResourceTypes", scimAuth);
    const schemas = await request("GET", "/scim/v2/Schemas", scimAuth);
    const createUser = await request("POST", "/scim/v2/Users", scimAuth, {
      schemas: [USER_SCHEMA],
      userName: "scim-user@example.com",
      displayName: "SCIM 用户",
      active: true,
      emails: [{ value: "scim-user@example.com", primary: true }]
    }, scimType);
    const userId = createUser.json && createUser.json.id;
    const duplicateUser = await request("POST", "/scim/v2/Users", scimAuth, {
      schemas: [USER_SCHEMA], userName: "scim-user@example.com", active: true
    }, scimType);
    const filtered = await request("GET", "/scim/v2/Users?filter=" + encodeURIComponent('userName eq "scim-user@example.com"'), scimAuth);
    const fetched = userId ? await request("GET", "/scim/v2/Users/" + encodeURIComponent(userId), scimAuth) : null;
    const patchedName = userId ? await request("PATCH", "/scim/v2/Users/" + encodeURIComponent(userId), scimAuth, {
      schemas: [PATCH_SCHEMA],
      Operations: [{ op: "replace", path: "displayName", value: "SCIM 改名" }]
    }, scimType) : null;
    const createGroup = await request("POST", "/scim/v2/Groups", scimAuth, {
      schemas: [GROUP_SCHEMA],
      displayName: "Designers",
      members: userId ? [{ value: userId }] : []
    }, scimType);
    const groupId = createGroup.json && createGroup.json.id;
    const groupList = await request("GET", "/scim/v2/Groups?filter=" + encodeURIComponent('displayName eq "Designers"'), scimAuth);
    const patchGroup = groupId ? await request("PATCH", "/scim/v2/Groups/" + encodeURIComponent(groupId), scimAuth, {
      schemas: [PATCH_SCHEMA],
      Operations: [{ op: "replace", path: "displayName", value: "Design Team" }]
    }, scimType) : null;
    const replaceGroup = groupId ? await request("PUT", "/scim/v2/Groups/" + encodeURIComponent(groupId), scimAuth, {
      schemas: [GROUP_SCHEMA], displayName: "Design Team", members: []
    }, scimType) : null;
    /* SCIM-created user can sign in through SSO because they are already a team member. */
    const scimSso = await startSso("scim-user@example.com", "SCIM 改名", "oidc-sub-scim");
    const scimSsoCallback = await request("GET", "/api/auth/sso/callback?code=mock-code-3&state=" + encodeURIComponent(scimSso.state));
    const scimSsoParsed = callbackParams(String(scimSsoCallback.headers.location || ""));
    const scimSsoMe = scimSsoParsed.params.token ? await request("GET", "/api/me", scimSsoParsed.params.token) : null;
    const deactivate = userId ? await request("PATCH", "/scim/v2/Users/" + encodeURIComponent(userId), scimAuth, {
      schemas: [PATCH_SCHEMA],
      Operations: [{ op: "replace", path: "active", value: false }]
    }, scimType) : null;
    const afterDeactivate = userId ? await request("GET", "/scim/v2/Users/" + encodeURIComponent(userId), scimAuth) : null;
    const reactivate = userId ? await request("PATCH", "/scim/v2/Users/" + encodeURIComponent(userId), scimAuth, {
      schemas: [PATCH_SCHEMA],
      Operations: [{ op: "replace", path: "active", value: true }]
    }, scimType) : null;
    const deleteGroup = groupId ? await request("DELETE", "/scim/v2/Groups/" + encodeURIComponent(groupId), scimAuth) : null;
    const groupAfterDelete = groupId ? await request("GET", "/scim/v2/Groups/" + encodeURIComponent(groupId), scimAuth) : null;
    const deleteUser = userId ? await request("DELETE", "/scim/v2/Users/" + encodeURIComponent(userId), scimAuth) : null;
    const userAfterDelete = userId ? await request("GET", "/scim/v2/Users/" + encodeURIComponent(userId), scimAuth) : null;
    const removedSso = await startSso("scim-user@example.com", "SCIM 改名", "oidc-sub-scim");
    const removedSsoCallback = await request("GET", "/api/auth/sso/callback?code=mock-code-4&state=" + encodeURIComponent(removedSso.state));
    const removedSsoParams = callbackParams(String(removedSsoCallback.headers.location || ""));

    results.scim = {
      unauthorized: { status: unauthorized.status, schema: unauthorized.json && unauthorized.json.schemas, detail: unauthorized.json && unauthorized.json.detail },
      wrongToken: wrongToken.status,
      config: { status: config.status, schemas: config.json && config.json.schemas, patch: config.json && config.json.patch && config.json.patch.supported },
      resourceTypes: types.json && types.json.totalResults,
      schemas: schemas.json && schemas.json.totalResults,
      createUser: { status: createUser.status, id: userId, active: createUser.json && createUser.json.active, name: createUser.json && createUser.json.displayName, role: createUser.json && createUser.json.roles && createUser.json.roles[0] && createUser.json.roles[0].value },
      duplicate: { status: duplicateUser.status, scimType: duplicateUser.json && duplicateUser.json.scimType },
      filtered: { status: filtered.status, total: filtered.json && filtered.json.totalResults, resources: filtered.json && filtered.json.Resources && filtered.json.Resources.length },
      fetched: { status: fetched && fetched.status, id: fetched && fetched.json && fetched.json.id },
      patchedName: { status: patchedName && patchedName.status, name: patchedName && patchedName.json && patchedName.json.displayName },
      createGroup: { status: createGroup.status, id: groupId, members: createGroup.json && createGroup.json.members && createGroup.json.members.length },
      groupList: { total: groupList.json && groupList.json.totalResults, name: groupList.json && groupList.json.Resources && groupList.json.Resources[0] && groupList.json.Resources[0].displayName },
      patchGroup: { status: patchGroup && patchGroup.status, name: patchGroup && patchGroup.json && patchGroup.json.displayName },
      replaceGroup: { status: replaceGroup && replaceGroup.status, members: replaceGroup && replaceGroup.json && replaceGroup.json.members && replaceGroup.json.members.length },
      deleteGroup: deleteGroup && deleteGroup.status,
      groupAfterDelete: groupAfterDelete && groupAfterDelete.status,
      scimSso: { status: scimSsoCallback.status, account: scimSsoParsed.params.account, userId: scimSsoMe && scimSsoMe.json && scimSsoMe.json.user && scimSsoMe.json.user.id },
      deactivate: { status: deactivate && deactivate.status, active: deactivate && deactivate.json && deactivate.json.active, getAfter: afterDeactivate && afterDeactivate.status },
      reactivate: { status: reactivate && reactivate.status, active: reactivate && reactivate.json && reactivate.json.active },
      deleteUser: deleteUser && deleteUser.status,
      userAfterDelete: userAfterDelete && userAfterDelete.status,
      removedSsoError: removedSsoParams.params.error
    };

    /* Browser flow: SSO entry is shown, redirects through the provider and lands in the workbench. */
    await request("POST", "/api/teams/" + encodeURIComponent(teamId) + "/members", ownerSession, {
      account: "ui-sso@example.com", role: "member"
    });
    browser = spawn(edge, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      "--remote-debugging-port=" + debugPort, "--window-size=1440,900",
      "--user-data-dir=" + path.join(temp, "edge"), base + "/#/main/home"
    ], { stdio: "ignore" });
    let page = null;
    for (let i = 0; i < 100 && !page; i += 1) {
      try {
        const list = await new Promise((resolve, reject) => {
          http.get({ hostname: "127.0.0.1", port: debugPort, path: "/json/list" }, (res) => {
            let data = "";
            res.on("data", (chunk) => { data += chunk; });
            res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
          }).on("error", reject);
        });
        page = list.find((item) => item.type === "page");
      } catch (error) { /* retry */ }
      if (!page) await sleep(150);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let msgId = 0;
    const pending = new Map();
    const pageErrors = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails || {};
        pageErrors.push((details.exception && details.exception.description) || details.text || "exception");
      }
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => {
      const id = ++msgId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
    const ev = async (expression) => {
      const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (reply.result.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails));
      return reply.result.result.value;
    };
    const waitFor = async (expression, timeout = 15000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try { if (await ev(expression)) return true; } catch (error) { /* retry */ }
        await sleep(150);
      }
      let state = "";
      try { state = JSON.stringify(await ev("({ hash: location.hash, cloud: window.YTCloud ? YTCloud.status() : null, token: localStorage.getItem('yt_cloud_token'), account: localStorage.getItem('yt_cloud_account'), ytAccount: localStorage.getItem('yt_account') })")); } catch (error) { /* ignore */ }
      throw new Error("timed out: " + expression + " state=" + state);
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(900);
    await waitFor("document.getElementById('ssoLoginRow') && !document.getElementById('ssoLoginRow').hidden");
    const entryVisible = await ev("!document.getElementById('ssoLoginRow').hidden");
    await ev("document.querySelector('[data-third=\"sso\"]').click(); true");
    await waitFor("location.hash === '#/item' && window.YTCloud && YTCloud.status().online && YTCloud.status().user && YTCloud.status().user.account === 'ui-sso@example.com'", 20000);
    const browserResult = await ev("({ hash: location.hash, account: YTCloud.status().user.account, name: YTCloud.status().user.name, stored: Boolean(localStorage.getItem('yt_cloud_token')), workbenchVisible: !document.getElementById('workbench').hidden })");
    results.ssoBrowser = { entryVisible, ...browserResult, errors: pageErrors };

    /* A login started on one process must finish on another process sharing
       the database: the pending state is stored there, not in memory. */
    const restartLogin = await startSso("sso-user@example.com", "SSO 用户", "oidc-sub-1");
    const oldServer = server;
    await new Promise((resolve) => {
      oldServer.once("exit", resolve);
      oldServer.kill();
      setTimeout(resolve, 3000);
    });
    server = startLantu();
    server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
    server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });
    await waitForServer();
    const restartCallback = await request("GET", "/api/auth/sso/callback?code=mock-code-restart&state=" + encodeURIComponent(restartLogin.state));
    const restartParsed = callbackParams(String(restartCallback.headers.location || ""));
    results.sso.restart = {
      status: restartCallback.status,
      account: restartParsed.params.account,
      hasToken: Boolean(restartParsed.params.token)
    };
    results.checks = {
      sso: results.sso.status.status === 200 && results.sso.status.body.enabled === true && results.sso.status.body.providerName === "TestID" &&
        [200, 201].includes(results.sso.inviteStatus),
      ssoLogin: results.sso.login.status === 302 && results.sso.login.authorize === oidcBase + "/authorize" &&
        results.sso.login.clientId === "lantu-client" && results.sso.login.redirectUri === base + "/api/auth/sso/callback" &&
        results.sso.login.hasState && results.sso.login.hasNonce && results.sso.login.hasChallenge &&
        results.sso.login.method === "S256" && results.sso.login.scope.includes("openid"),
      ssoCallback: results.sso.callback.status === 302 && results.sso.callback.tokenLength > 20 &&
        results.sso.callback.account === "sso-user@example.com" && results.sso.callback.hasSessionCookie &&
        results.sso.callback.meStatus === 200 && results.sso.callback.meAccount === "sso-user@example.com" &&
        results.sso.callback.meName === "SSO 用户" && results.sso.callback.teamIds.includes(teamId) &&
        results.sso.callback.tokenChecks.grant === "authorization_code" && results.sso.callback.tokenChecks.pkce === true &&
        results.sso.callback.tokenChecks.clientId === "lantu-client" && results.sso.callback.tokenChecks.secret === "lantu-secret" &&
        results.sso.callback.replayError === "bad_state" && results.sso.callback.wrongNonceError === "invalid_token" &&
        results.sso.callback.uninvitedError === "not_invited",
      ssoSecond: results.sso.secondLogin.status === 302 && results.sso.secondLogin.sameUser === true &&
        results.sso.restart.status === 302 && results.sso.restart.account === "sso-user@example.com" && results.sso.restart.hasToken,
      scimBasics: results.scim.unauthorized.status === 401 &&
        results.scim.unauthorized.schema && results.scim.unauthorized.schema.includes(ERROR_SCHEMA) &&
        results.scim.wrongToken === 401 && results.scim.config.status === 200 &&
        results.scim.config.schemas && results.scim.config.schemas[0] === "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig" &&
        results.scim.config.patch === true && results.scim.resourceTypes === 2 && results.scim.schemas === 2,
      scimUsers: results.scim.createUser.status === 201 && Boolean(userId) && results.scim.createUser.active === true &&
        results.scim.createUser.name === "SCIM 用户" && results.scim.createUser.role === "member" &&
        results.scim.duplicate.status === 409 && results.scim.duplicate.scimType === "uniqueness" &&
        results.scim.filtered.status === 200 && results.scim.filtered.total === 1 && results.scim.filtered.resources === 1 &&
        results.scim.fetched.status === 200 && results.scim.fetched.id === userId &&
        results.scim.patchedName.status === 200 && results.scim.patchedName.name === "SCIM 改名" &&
        results.scim.scimSso.status === 302 && results.scim.scimSso.account === "scim-user@example.com" &&
        results.scim.scimSso.userId === userId &&
        results.scim.deactivate.status === 200 && results.scim.deactivate.active === false && results.scim.deactivate.getAfter === 404 &&
        results.scim.reactivate.status === 200 && results.scim.reactivate.active === true &&
        results.scim.deleteUser === 204 && results.scim.userAfterDelete === 404 &&
        results.scim.removedSsoError === "not_invited",
      ssoBrowser: results.ssoBrowser && results.ssoBrowser.entryVisible === true &&
        results.ssoBrowser.hash === '#/item' && results.ssoBrowser.account === "ui-sso@example.com" &&
        results.ssoBrowser.name === "UI SSO 用户" && results.ssoBrowser.stored === true &&
        results.ssoBrowser.workbenchVisible === true && results.ssoBrowser.errors.length === 0,
      scimGroups: results.scim.createGroup.status === 201 && Boolean(groupId) && results.scim.createGroup.members === 1 &&
        results.scim.groupList.total === 1 && results.scim.groupList.name === "Designers" &&
        results.scim.patchGroup.status === 200 && results.scim.patchGroup.name === "Design Team" &&
        results.scim.replaceGroup.status === 200 && results.scim.replaceGroup.members === 0 &&
        results.scim.deleteGroup === 204 && results.scim.groupAfterDelete === 404
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    if (browser) browser.kill();
    if (server) server.kill();
    try { oidcServer.close(); } catch (error) { /* ignore */ }
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.ok ? 0 : 1);
})();

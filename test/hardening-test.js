/* The request boundary, on the real server with a throw-away database: who the
   client is when a reverse proxy is in front, how far a share password can be
   guessed, and the outbound fetch that never leaves its allow-list through a
   redirect. Lanhu's API is answered by test/mock-lanhu-fetch.js. */
const { spawn, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const zlib = require("zlib");

const appDir = path.join(__dirname, "..");
const mock = path.join(__dirname, "mock-lanhu-fetch.js");
const build = (name) => path.join(appDir, "server", "build", "services", name + ".js");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const servers = [];
const temps = [];

function start(extraEnv, useMock, prepare) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-hardening-"));
  temps.push(temp);
  /* lets a check put files where the server will look before it runs */
  if (prepare) prepare(temp);
  const port = 8700 + Math.floor(Math.random() * 250);
  const mockLog = path.join(temp, "lanhu-calls.log");
  const env = Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "0.0.0.0",
    /* everything this server writes goes under its own folder, the data
       directory included, so nothing of a test reaches the development data */
    DATA_DIR: path.join(temp, "data"),
    DB_PATH: path.join(temp, "test.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }, extraEnv || {});
  if (useMock) {
    env.NODE_OPTIONS = "--require " + JSON.stringify(mock);
    env.LANHU_MOCK_LOG = mockLog;
  }
  const child = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
    cwd: appDir, env, stdio: ["ignore", "pipe", "pipe"]
  });
  const server = {
    port,
    temp,
    mockLog,
    output: "",
    child,
    stop: () => new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.kill();
      const timer = setTimeout(resolve, 1500);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    })
  };
  child.stdout.on("data", (chunk) => { server.output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { server.output += chunk.toString(); });
  servers.push(server);
  return server;
}

function send(host, method, pathname, options) {
  options = options || {};
  const url = new URL(pathname);
  return new Promise((resolve, reject) => {
    const headers = Object.assign({}, options.headers || {});
    if (options.body !== undefined) headers["content-type"] = "application/json";
    const req = http.request({
      hostname: host,
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        const text = body.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, body, text, json });
      });
    });
    req.on("error", reject);
    if (options.body !== undefined) req.write(JSON.stringify(options.body));
    req.end();
  });
}

async function waitHealthy(host, port) {
  const base = "http://" + host + ":" + port;
  for (let i = 0; i < 120; i += 1) {
    try {
      const res = await send(host, "GET", base + "/api/health");
      if (res.status === 200) return base;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  return "";
}

function api(base, method, pathname, options) {
  options = options || {};
  const headers = Object.assign({}, options.headers || {});
  if (options.token) headers.authorization = "Bearer " + options.token;
  /* through the host the base names, which is the point of the LAN case */
  return send(new URL(base).hostname, method, base + pathname, { headers, body: options.body });
}

const code = (res) => (res.json && res.json.error && res.json.error.code) || res.status + ":" + res.text.slice(0, 60);

async function signedUp(base, account) {
  const reg = await api(base, "POST", "/api/auth/register", {
    body: { account: account, password: "a long enough password", name: "加固测试" }
  });
  return reg.json && reg.json.token;
}

/* A project with a share whose password is known to the test. */
async function shareWithPassword(base, token, projectId, password, headers) {
  await api(base, "POST", "/api/projects", { token: token, body: { id: projectId, name: "加固 " + projectId } });
  const made = await api(base, "POST", "/api/projects/" + projectId + "/share", {
    token: token, body: { password: password }, headers: headers
  });
  return made.json && made.json.token;
}

/* 21 sign-ins from as many claimed addresses: with the proxy header believed,
   every one is a different client and none is limited; with it ignored, they
   are one client and the twenty-first is stopped. */
async function guesses(base, prefix, headers) {
  const codes = [];
  for (let i = 0; i < 25; i += 1) {
    const res = await api(base, "POST", "/api/auth/login", {
      body: { account: prefix + "-" + i + "@example.com", password: "wrong password" },
      headers: Object.assign({ "x-forwarded-for": "203.0.113." + i }, headers || {})
    });
    codes.push(code(res));
  }
  return codes;
}

/* ---------- the guarded fetch, on two loopback servers ---------- */
async function guardedFetchChecks(check) {
  let guard;
  try {
    guard = require(build("fetch-guard"));
  } catch (error) {
    check("the server has a guarded fetch", false, error.message);
    return;
  }
  const seen = [];
  const echo = (where) => (req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const row = { where: where, path: req.url, method: req.method, cookie: req.headers.cookie || "", token: req.headers["x-token"] || "", body: body };
      seen.push(row);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(row));
    });
  };
  const inner = http.createServer(echo("inner"));
  let outerOrigin = "";
  let innerOrigin = "";
  const outer = http.createServer((req, res) => {
    const jump = (status, location) => {
      seen.push({ where: "outer", path: req.url, method: req.method, jump: location });
      res.statusCode = status;
      res.setHeader("location", location);
      res.end();
    };
    if (req.url === "/loop") return jump(302, "/loop");
    if (req.url === "/off-list") return jump(302, innerOrigin + "/echo");
    if (req.url === "/see-other") return jump(303, "/echo");
    if (req.url === "/keep") return jump(307, "/echo");
    if (req.url === "/moved-post") return jump(302, "/echo");
    req.url = "/echo";
    return echo("outer")(req, res);
  });
  await new Promise((resolve) => { inner.listen(0, "127.0.0.1", resolve); });
  await new Promise((resolve) => { outer.listen(0, "127.0.0.1", resolve); });
  try {
    innerOrigin = "http://127.0.0.1:" + inner.address().port;
    outerOrigin = "http://127.0.0.1:" + outer.address().port;
    const both = (url) => url.origin === outerOrigin || url.origin === innerOrigin;
    const onlyOuter = (url) => url.origin === outerOrigin;
    /* the token goes everywhere, the cookie only to the address it belongs to */
    const headers = (url) => Object.assign({ "x-token": "t-1" }, url.origin === outerOrigin ? { cookie: "session=abc" } : {});
    const refused = async (name, run) => {
      try {
        const response = await run();
        return "answered HTTP " + response.status;
      } catch (error) {
        return error.code || String(error && error.message);
      }
    };

    const followed = await guard.fetchChecked(outerOrigin + "/off-list", { allow: both, headers: headers });
    const hop = JSON.parse(await followed.text());
    check("follows a redirect that stays on the allow-list", followed.status === 200 && hop.where === "inner");
    check("sends each hop only the headers that address may get", hop.cookie === "" && hop.token === "t-1");

    const direct = await guard.fetchChecked(outerOrigin + "/echo", { allow: onlyOuter, headers: headers });
    check("sends the first request its own headers", JSON.parse(await direct.text()).cookie === "session=abc");

    const innerBefore = seen.filter((row) => row.where === "inner").length;
    const denied = await refused("denied", () => guard.fetchChecked(outerOrigin + "/off-list", { allow: onlyOuter, headers: headers }));
    check("refuses a redirect off the allow-list without sending it", denied === "redirect_denied" && seen.filter((row) => row.where === "inner").length === innerBefore);

    const outside = await refused("outside", () => guard.fetchChecked(innerOrigin + "/echo", { allow: onlyOuter, headers: headers }));
    check("refuses a first request that is not on the allow-list", outside === "target_denied");

    const looped = await refused("looped", () => guard.fetchChecked(outerOrigin + "/loop", { allow: onlyOuter, headers: headers }));
    check("stops after three redirects", looped === "too_many_redirects" && seen.filter((row) => row.path === "/loop").length === 4);

    const posted = (name) => guard.fetchChecked(outerOrigin + name, { allow: onlyOuter, headers: headers, method: "POST", body: "the body" })
      .then(async (response) => JSON.parse(await response.text()));
    const seeOther = await posted("/see-other");
    check("follows a 303 to a POST as a GET without the body", seeOther.method === "GET" && seeOther.body === "");
    const kept = await posted("/keep");
    check("follows a 307 to a POST keeping the method and the body", kept.method === "POST" && kept.body === "the body");
    const moved = await posted("/moved-post");
    check("follows a 302 to a POST as a GET", moved.method === "GET" && moved.body === "");
  } finally {
    inner.close();
    outer.close();
  }
}

/* ---------- which peers may speak for the client ---------- */
function trustChecks(check) {
  let trust;
  try {
    trust = require(build("trust-proxy"));
  } catch (error) {
    check("the server has a trust-proxy rule", false, error.message);
    return;
  }
  const T = (setting, address) => trust.trustProxyFrom(setting)(address, 0);
  const defaults = ["127.0.0.1", "::1", "::ffff:127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1"];
  check("by default trusts a direct peer on a loopback or private address", defaults.every((address) => T("", address)));
  check("by default ignores the header from a public peer", !T("", "8.8.8.8") && !T("", "47.96.0.1") && !T("", "2400:3200::1"));
  check("never trusts no peer", !T("never", "127.0.0.1") && !T("never", "10.0.0.1"));
  check("loopback trusts a loopback peer only", T("loopback", "127.0.0.1") && T("loopback", "::1") && !T("loopback", "10.0.0.1"));
  const listed = "10.0.0.0/8, 192.168.1.4";
  check("a list trusts the blocks and addresses on it", T(listed, "10.9.8.7") && T(listed, "192.168.1.4") && !T(listed, "192.168.1.5") && !T(listed, "127.0.0.1"));
  check("a list may hold IPv6 blocks", T("fd00::/8", "fd12::1") && !T("fd00::/8", "fe80::1"));
  check("an address that is not an address is trusted by nothing", !T("", "not-an-address") && !T("10.0.0.0/8", "not-an-address") && !T("never", "not-an-address"));
  let thrown = "";
  try { trust.trustProxyFrom("privte"); } catch (error) { thrown = String(error && error.message); }
  check("a setting that is not understood is refused at startup", /privte/.test(thrown));
}

/* ---------- the source stays wired ---------- */
function sourceChecks(check) {
  const read = (name) => fs.readFileSync(path.join(appDir, "server", "src", name), "utf8");
  const routes = fs.readdirSync(path.join(appDir, "server", "src", "routes")).filter((name) => name.endsWith(".ts")).map((name) => read(path.join("routes", name)));
  const services = fs.readdirSync(path.join(appDir, "server", "src", "services")).filter((name) => name.endsWith(".ts")).map((name) => read(path.join("services", name)));
  const everywhere = routes.concat(services).join("\n");
  check("nothing in the server lets its own fetch follow redirects", !/redirect:\s*"follow"/.test(everywhere));
  check("the Lanhu proxy reads through the guarded fetch", /fetchChecked\(/.test(read(path.join("routes", "lanhu.ts"))) && !/[^a-zA-Z_.]fetch\(/.test(read(path.join("routes", "lanhu.ts"))));
  check("the Figma proxy reads through the guarded fetch", /fetchChecked\(/.test(read(path.join("routes", "figma.ts"))) && !/[^a-zA-Z_.]fetch\(/.test(read(path.join("routes", "figma.ts"))));

  /* What a browser stores keeps its names: a renamed database would hide
     everything saved before it. The importer is the one that opens the design
     database, and it opens it under the name it was first given. */
  const opened = [];
  for (const dir of ["public", "src"]) {
    for (const name of fs.readdirSync(path.join(appDir, dir))) {
      if (!name.endsWith(".js")) continue;
      fs.readFileSync(path.join(appDir, dir, name), "utf8").replace(/indexedDB\.open\(\s*["']([^"']+)["'](\s*,\s*(\d+))?/g,
        (line, database, version, number) => { opened.push(dir + "/" + name + " " + database + " v" + number); return line; });
    }
  }
  check("the design database is opened in one place, under the name it was first given",
    opened.length === 1 && opened[0] === "public/design-import.js yuntu-designs v4", opened.join("; "));
}

/* ---------- the example configuration ---------- */
function exampleChecks(check) {
  const example = fs.readFileSync(path.join(appDir, ".env.example"), "utf8");
  const production = fs.readFileSync(path.join(appDir, ".env.production.example"), "utf8");
  const compose = fs.readFileSync(path.join(appDir, "docker-compose.prod.yml"), "utf8");
  const value = (name) => {
    const match = new RegExp("^" + name + "=(.*)$", "m").exec(example);
    return match ? match[1].trim() : "";
  };
  check("the example configuration does not open webhooks to the server's own network", value("WEBHOOK_ALLOW_PRIVATE") === "0", value("WEBHOOK_ALLOW_PRIVATE"));
  check("it does not open the passwordless sign-in", value("AUTH_ALLOW_DEVICE") === "0" || value("AUTH_ALLOW_DEVICE") === "", value("AUTH_ALLOW_DEVICE"));

  /* A setting the production example shows reaches the container only if the
     compose file passes it on. */
  const names = [];
  production.replace(/(?:^|\n)#?[ \t]*([A-Z][A-Z0-9_]+)=/g, (line, name) => { names.push(name); return line; });
  const unpassed = names.filter((name) => !new RegExp("^\\s*" + name + ":\\s*\\$\\{" + name + "[:}]", "m").test(compose));
  check("every setting the production example shows is passed on by the production compose file", unpassed.length === 0, unpassed.join(","));
  const limit = /\$\{MAX_DESIGN_BYTES:-(\d+)\}/.exec(compose);
  const shownLimit = new RegExp("^MAX_DESIGN_BYTES=(.*)$", "m").exec(production);
  check("the production compose file keeps the design size limit the examples show",
    !!limit && !!shownLimit && limit[1] === value("MAX_DESIGN_BYTES") && limit[1] === shownLimit[1].trim(), limit && limit[1]);
}

/* ---------- the Content-Security-Policy ---------- */
function policyChecks(check) {
  let csp;
  try {
    csp = require(build("csp"));
  } catch (error) {
    check("the server has a Content-Security-Policy", false, error.message);
    return;
  }
  const config = (extra) => Object.assign({ storage: { driver: "local", publicBase: "", endpoint: "" }, cspImageSources: "" }, extra || {});
  const policy = (extra) => csp.contentSecurityPolicy(config(extra));
  const local = policy();
  const scripts = /(?:^|;)\s*script-src ([^;]*)/.exec(local);
  check("holds pages to scripts of this origin only", !!scripts && scripts[1].trim() === "'self'");
  check("names the one other host the page calls", /(?:^|;)\s*connect-src 'self' https:\/\/api\.figma\.com\s*(?:;|$)/.test(local));
  check("forbids plugins, foreign framing and sending a form elsewhere", /object-src 'none'/.test(local) && /frame-ancestors 'self'/.test(local) && /form-action 'self'/.test(local) && /base-uri 'self'/.test(local));

  /* the picture sources of a policy, in order, and those every policy starts with */
  const images = (text) => /(?:^|;)\s*img-src ([^;]*)/.exec(text)[1].split(/\s+/);
  const imported = [].concat(...csp.IMPORT_HOSTS.map((host) => ["https://" + host, "https://*." + host]));
  const first = ["'self'", "data:", "blob:"].concat(imported);
  check("with the local storage a picture comes from this origin, the page, memory or the hosts designs are imported from", JSON.stringify(images(local)) === JSON.stringify(first), local);

  /* those are the hosts the two proxies allow: read from what their host
     checks compare against */
  const read = (name) => fs.readFileSync(path.join(appDir, "server", "src", name), "utf8");
  const allowed = (file, check) => {
    const source = read(path.join("routes", file));
    const at = source.indexOf("function " + check + "(");
    const body = at < 0 ? "" : source.slice(at, source.indexOf("\n}\n", at));
    const hosts = new Set();
    const pattern = /host === "([a-z0-9.-]+)"|host\.endsWith\("\.([a-z0-9.-]+)"\)/g;
    let match;
    while ((match = pattern.exec(body))) hosts.add(match[1] || match[2]);
    return Array.from(hosts).sort();
  };
  const proxies = Array.from(new Set(allowed("lanhu.ts", "imageHostAllowed").concat(allowed("figma.ts", "figmaImageAllowed")))).sort();
  check("the hosts are exactly the ones the Lanhu and Figma proxies allow", JSON.stringify(csp.IMPORT_HOSTS.slice().sort()) === JSON.stringify(proxies) && proxies.length > 4,
    JSON.stringify(csp.IMPORT_HOSTS.slice().sort()) + " vs " + JSON.stringify(proxies));
  check("no picture from a site that is none of these", !images(local).some((item) => item === "https:" || item === "http:" || item === "*" || /example/.test(item)), images(local).join(" "));

  const s3 = (storage) => policy({ storage: Object.assign({ driver: "s3", publicBase: "", endpoint: "" }, storage) });
  check("with an S3 storage and a public base, pictures come from there", JSON.stringify(images(s3({ publicBase: "https://static.example.com/prefix/" })).slice(-1)) === '["https://static.example.com"]');
  check("with an S3 storage and an endpoint, pictures come from it and its buckets", JSON.stringify(images(s3({ endpoint: "https://minio.example:9000/" })).slice(-2)) === '["https://minio.example:9000","https://*.minio.example:9000"]');
  check("with an S3 storage of AWS and no address said, any https picture", JSON.stringify(images(s3({})).slice(-1)) === '["https:"]');
  check("a source added by hand is listed", JSON.stringify(images(policy({ cspImageSources: "https://cdn.example.com, http://*.lan.example" })).slice(-2)) === '["https://cdn.example.com","http://*.lan.example"]');
  const refused = (value) => {
    try { policy({ cspImageSources: value }); return "accepted"; } catch (error) { return error.code || String(error && error.message); }
  };
  check("a source that is not an address is refused at startup", /CSP_IMG_SOURCES/.test(refused("javascript://x")) && /CSP_IMG_SOURCES/.test(refused("https://a; script-src *")));

  /* the page's meta tag keeps step with the module */
  const html = fs.readFileSync(path.join(appDir, "public", "index.html"), "utf8");
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
  check("index.html carries the same rules in a meta tag", !!meta && meta[1] === csp.META_CSP, meta ? meta[1].slice(0, 120) : "no meta tag");
  check("the meta tag lets pictures and requests through, so it never undercuts the header", /img-src 'self' data: blob: https: http:$/.test(csp.META_CSP) &&
    /connect-src 'self' https: http:;/.test(csp.META_CSP) && !/frame-ancestors/.test(csp.META_CSP) && /script-src 'self'/.test(csp.META_CSP));
}

async function headerChecks(check, base) {
  const of = async (pathname) => (await api(base, "GET", pathname)).headers["content-security-policy"] || "";
  const home = await of("/");
  check("the server sends the policy with its main page", /script-src 'self'/.test(home) && /img-src 'self' data: blob: https:\/\/lanhuapp\.com /.test(home) && /frame-ancestors 'self'/.test(home), home);
  check("and with the other pages", (await Promise.all(["/render.html", "/dashboard/", "/plugins/"].map(of))).every((value) => value === home));
  check("and not with an interface or a script", !(await of("/api/health")) && !(await of("/app.js")));
  if (fs.existsSync(path.join(appDir, "dist", "figma-plugin", "ui.html"))) {
    check("and not with a page of the Figma plugin", !(await of("/figma-plugin/ui.html")));
  }
}

/* ---------- the passwordless device sign-in ---------- */
async function deviceAuthChecks(check) {
  const server = start({ AUTH_ALLOW_DEVICE: "1" }, false);
  const base = await waitHealthy("127.0.0.1", server.port);
  if (!base) throw new Error("server did not start: " + server.output.slice(-400));
  /* the first account on an empty server may register, so there is one with a password */
  const owner = await api(base, "POST", "/api/auth/register", { body: { account: "owner@example.com", password: "owner password long", name: "主人" } });
  check("makes an account with a password", owner.status < 300 && !!owner.json.token, owner.status + " " + owner.text.slice(0, 80));
  const stolen = await api(base, "POST", "/api/auth/device", { body: { account: "owner@example.com" } });
  check("the device sign-in does not open an account that has a password", stolen.status === 403 && code(stolen) === "password_required" &&
    !(stolen.json && stolen.json.token) && !stolen.headers["set-cookie"], stolen.status + " " + stolen.text.slice(0, 80));
  const fresh = await api(base, "POST", "/api/auth/device", { body: { account: "newcomer@example.com", name: "新人" } });
  check("it still opens a new account without a password", fresh.status === 200 && !!fresh.json.token, fresh.status + " " + fresh.text.slice(0, 80));
  const again = await api(base, "POST", "/api/auth/device", { body: { account: "newcomer@example.com" } });
  check("and one made that way before", again.status === 200 && !!again.json.token, again.status + " " + again.text.slice(0, 80));
  const closed = start({}, false);
  const other = await waitHealthy("127.0.0.1", closed.port);
  const off = await api(other, "POST", "/api/auth/device", { body: { account: "newcomer@example.com" } });
  check("and is closed unless the deployment asks for it", off.status === 410, off.status + " " + off.text.slice(0, 80));
  await server.stop();
  await closed.stop();
}

/* ---------- on the real servers ---------- */
async function behindProxyChecks(check) {
  const server = start({}, true);
  const base = await waitHealthy("127.0.0.1", server.port);
  if (!base) throw new Error("server did not start: " + server.output.slice(-400));
  const token = await signedUp(base, "proxy@example.com");
  check("signs up on the server behind a proxy", !!token);
  if (!token) return;
  await headerChecks(check, base);

  /* the last hop is the address the proxy wrote; what the client wrote itself
     sits to its left and is not taken */
  const projectA = await api(base, "POST", "/api/projects", { token: token, body: { id: "proxy-a", name: "代理" } });
  check("makes a project", projectA.status < 300, projectA.status + " " + projectA.text.slice(0, 80));
  const projectId = "proxy-a";
  await api(base, "POST", "/api/projects/" + projectId + "/share", {
    token: token, body: { expiresInDays: 7 }, headers: { "x-forwarded-for": "9.9.9.9, 8.8.8.8" }
  });
  await api(base, "POST", "/api/projects/" + projectId + "/share", {
    token: token, body: { allowDownload: false }, headers: { "x-forwarded-for": "127.0.0.1, 8.8.4.4" }
  });
  const audit = await api(base, "GET", "/api/projects/" + projectId + "/audit", { token: token });
  const events = (audit.json && audit.json.events) || [];
  const created = events.filter((row) => row.kind === "share.created").pop();
  const updated = events.filter((row) => row.kind === "share.updated").pop();
  const auditNote = audit.status < 300 ? "" : "audit HTTP " + audit.status;
  check("takes the client address from the last hop a trusted proxy wrote", !!created && created.ip === "8.8.8.8", auditNote || (created && created.ip) || "no share.created event");
  check("is not led to an address the client wrote itself", !!updated && updated.ip === "8.8.4.4", auditNote || (updated && updated.ip) || "no share.updated event");

  /* the limits on guessing a share password */
  const secret = "correct horse battery staple";
  const shareToken = await shareWithPassword(base, token, "proxy-b", secret, {});
  check("makes a share with a password", !!shareToken);
  const wrong = [];
  for (let i = 0; i < 20; i += 1) {
    wrong.push(code(await api(base, "GET", "/api/share/" + shareToken, {
      headers: { "x-forwarded-for": "203.0.113." + i, "x-share-password": "wrong " + i }
    })));
  }
  const locked = await api(base, "GET", "/api/share/" + shareToken, {
    headers: { "x-forwarded-for": "198.51.100.1", "x-share-password": secret }
  });
  check("twenty wrong guesses close the password of a link from any address after", wrong.every((item) => item === "password_wrong") &&
    locked.status === 429 && code(locked) === "too_many_attempts", wrong.join(",") + " / " + code(locked));

  /* the owner's saving the share settings opens it again */
  await api(base, "POST", "/api/projects/proxy-b/share", { token: token, body: { allowDownload: true } });
  const reopened = await api(base, "GET", "/api/share/" + shareToken, {
    headers: { "x-forwarded-for": "198.51.100.2", "x-share-password": secret }
  });
  check("saving the share settings lifts the lock", reopened.status === 200 && code(reopened) !== "too_many_attempts", code(reopened));

  const ownToken = await shareWithPassword(base, token, "proxy-c", secret, {});
  for (let i = 0; i < 5; i += 1) {
    await api(base, "GET", "/api/share/" + ownToken, { headers: { "x-forwarded-for": "203.0.113.200", "x-share-password": "nope" } });
  }
  const paused = await api(base, "GET", "/api/share/" + ownToken, { headers: { "x-forwarded-for": "203.0.113.200", "x-share-password": secret } });
  const elsewhere = await api(base, "GET", "/api/share/" + ownToken, { headers: { "x-forwarded-for": "203.0.113.201", "x-share-password": secret } });
  check("five wrong guesses from one address pause that address", paused.status === 429 && code(paused) === "too_many_attempts");
  check("a paused address does not stop another", elsewhere.status === 200, code(elsewhere));

  /* the anonymous reads of a share page are limited per address */
  const reads = [];
  for (let i = 0; i < 130; i += 1) {
    reads.push(code(await api(base, "GET", "/api/share/missing-link")));
  }
  const limitedAt = reads.indexOf("rate_limited");
  check("reads of a share page are limited per address", limitedAt === 120 && reads.slice(0, 120).every((item) => item === "not_found"), limitedAt + " " + reads.slice(116, 124).join(","));

  /* a client that changes address with every request is a different client each
     time, as behind a proxy it really is; the account lock still holds */
  const codes = await guesses(base, "moving");
  check("behind a trusted proxy each forwarded address is limited on its own", !codes.some((item) => item === "rate_limited"), codes.join(","));

  /* the Lanhu picture proxy */
  const image = (url) => api(base, "GET", "/api/lanhu/image?url=" + encodeURIComponent(url), { token: token });
  const inward = await image("https://cdn.lanhuapp.com/redirect.png");
  const log = fs.existsSync(server.mockLog) ? fs.readFileSync(server.mockLog, "utf8").trim().split("\n").map(JSON.parse) : [];
  check("does not follow a picture's redirect to an address inside the server's network", inward.status === 502, inward.status + " " + inward.text.slice(0, 80));
  check("never asks that address", !log.some((row) => row.url.indexOf("169.254.169.254") > -1));
  const downgraded = await image("https://cdn.lanhuapp.com/down.png");
  check("does not follow a picture's redirect down to plain http", downgraded.status === 502, downgraded.status + " " + downgraded.text.slice(0, 80));
  const moved = await image("https://cdn.lanhuapp.com/moved.png");
  check("still follows a picture's redirect to another allowed address", moved.status === 200 && moved.headers["content-type"] === "image/png" && moved.body.length > 40);
  await server.stop();
}

async function directChecks(check) {
  const server = start({ TRUST_PROXY: "never" }, false);
  const base = await waitHealthy("127.0.0.1", server.port);
  if (!base) throw new Error("server did not start: " + server.output.slice(-400));
  const token = await signedUp(base, "direct@example.com");
  check("signs up on the server that trusts no proxy", !!token);
  if (!token) return;
  const codes = await guesses(base, "blind");
  const limited = codes.map((item, index) => item === "rate_limited" ? index : -1).filter((index) => index > -1);
  /* the sign-up shares the bucket of twenty, so the pause comes one request early */
  check("with no proxy trusted the header changes nothing and the twenty-first request is stopped", limited.length === 6 && limited[0] === 19, codes.join(","));

  await api(base, "POST", "/api/projects", { token: token, body: { id: "direct-a", name: "直连" } });
  await api(base, "POST", "/api/projects/direct-a/share", { token: token, body: {}, headers: { "x-forwarded-for": "9.9.9.9, 8.8.8.8" } });
  const audit = await api(base, "GET", "/api/projects/direct-a/audit", { token: token });
  const created = ((audit.json && audit.json.events) || []).filter((row) => row.kind === "share.created").pop();
  check("records the peer's own address when no proxy is trusted", !!created && /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(created.ip), created && created.ip);
  await server.stop();
}

/* Reached through a LAN address the peer is private but not on loopback: with
   only loopback trusted it is a client, whatever header it sends. */
async function lanPeerChecks(check) {
  let address = "";
  Object.keys(os.networkInterfaces()).forEach((name) => {
    (os.networkInterfaces()[name] || []).forEach((item) => {
      if (!address && item.family === "IPv4" && !item.internal) address = item.address;
    });
  });
  if (!address) {
    console.log("skip - this machine has no LAN address to reach it through");
    return;
  }
  const server = start({ TRUST_PROXY: "loopback" }, false);
  const base = await waitHealthy(address, server.port);
  if (!base) {
    console.log("skip - the server could not be reached through " + address);
    await server.stop();
    return;
  }
  const token = await signedUp(base, "lan@example.com");
  check("signs up through a LAN address that is not a trusted proxy", !!token);
  if (!token) return;
  const codes = await guesses(base, "lan");
  const limited = codes.map((item, index) => item === "rate_limited" ? index : -1).filter((index) => index > -1);
  check("a private peer that is not listed as a proxy gets no say in the client address", limited.length === 6 && limited[0] === 19, codes.join(","));
  await server.stop();
}

/* The first non-loopback address of this machine, to reach the server through. */
function lanAddress() {
  let address = "";
  Object.keys(os.networkInterfaces()).forEach((name) => {
    (os.networkInterfaces()[name] || []).forEach((item) => {
      if (!address && item.family === "IPv4" && !item.internal) address = item.address;
    });
  });
  return address;
}

/* ---------- what a visitor learns without signing in ---------- */
async function disclosureChecks(check) {
  const keys = (res) => Object.keys(res.json || {}).sort().join(",");
  const brief = "ok,service,version";
  /* the default trust: a peer on a private address may speak for its client */
  const server = start({}, false);
  const local = await waitHealthy("127.0.0.1", server.port);
  if (!local) throw new Error("server did not start: " + server.output.slice(-400));
  const own = await api(local, "GET", "/api/health");
  check("from the server's own address the health answer says where its files are and how it is doing",
    !!own.json && !!own.json.database && !!own.json.storage && !!own.json.renderer && !!own.json.backup, keys(own));
  const ownMetrics = await api(local, "GET", "/metrics");
  check("and its metrics are readable", ownMetrics.status === 200 && /^lantu_up 1$/m.test(ownMetrics.text), ownMetrics.status + " " + ownMetrics.text.slice(0, 40));

  const address = lanAddress();
  if (!address) {
    console.log("skip - this machine has no LAN address to reach it through");
    await server.stop();
    return;
  }
  const lan = "http://" + address + ":" + server.port;
  const far = await api(lan, "GET", "/api/health");
  check("a visitor from another address learns only that the server is up and what it is", far.status === 200 && keys(far) === brief, keys(far));
  const claimed = await api(lan, "GET", "/api/health", { headers: { "x-forwarded-for": "127.0.0.1" } });
  check("and learns no more by naming the server's own address in a header", keys(claimed) === brief, keys(claimed));
  const farMetrics = await api(lan, "GET", "/metrics");
  const claimedMetrics = await api(lan, "GET", "/metrics", { headers: { "x-forwarded-for": "127.0.0.1" } });
  check("the metrics stay closed to such a visitor, with or without that header", farMetrics.status === 404 && claimedMetrics.status === 404,
    farMetrics.status + " " + claimedMetrics.status);
  const token = await signedUp(lan, "disclosure@example.com");
  const signedIn = await api(lan, "GET", "/api/health", { token: token });
  check("a signed-in session from another address reads the whole health answer",
    !!token && !!signedIn.json && !!signedIn.json.database && !!signedIn.json.backup, keys(signedIn));
  await server.stop();
}

/* ---------- uploads ---------- */

/* Opens a request and hands the request object to `drive`, which writes what
   it chooses and ends the request or does not; resolves once the server has
   answered, or rejects when the connection fails. */
function open(base, method, pathname, headers, drive) {
  const url = new URL(base + pathname);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname, method, headers: headers || {} }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        const text = body.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, body, text, json });
      });
    });
    req.on("error", reject);
    drive(req);
  });
}

/* The largest amount of memory the server process has had resident, in bytes;
   0 where the system does not say. */
function peakMemory(pid) {
  try {
    if (process.platform === "win32") {
      return Number(execFileSync("powershell", ["-NoProfile", "-Command", "(Get-Process -Id " + pid + ").PeakWorkingSet64"], { encoding: "utf8" }).trim()) || 0;
    }
    const status = "/proc/" + pid + "/status";
    if (fs.existsSync(status)) {
      const line = fs.readFileSync(status, "utf8").split("\n").find((item) => item.indexOf("VmHWM:") === 0);
      return line ? Number(line.split(/\s+/)[1]) * 1024 : 0;
    }
  } catch (error) { /* not reported */ }
  return 0;
}

const MB = 1024 * 1024;

/* A buffer of `size` bytes with a pattern in it, so that no two of these are
   ever confused for one another. */
function pattern(size, salt) {
  const block = Buffer.alloc(Math.min(size, 256 * 1024));
  for (let i = 0; i < block.length; i += 1) block[i] = (i * 31 + salt) % 256;
  const buffer = Buffer.alloc(size);
  for (let at = 0; at < size; at += block.length) block.copy(buffer, at, 0, Math.min(block.length, size - at));
  return buffer;
}

function uploadHeaders(token, bytes, name, without) {
  const headers = {
    authorization: "Bearer " + token,
    "content-type": "application/octet-stream",
    "content-length": String(bytes.length),
    "x-file-name": Buffer.from(name, "utf8").toString("base64url"),
    "x-file-ext": "bin",
    "x-file-kind": "file"
  };
  (without || []).forEach((name) => { delete headers[name]; });
  return headers;
}

const scratchOf = (server) => path.join(server.temp, "data", "upload-tmp");
const scratchLeft = (server) => (fs.existsSync(scratchOf(server)) ? fs.readdirSync(scratchOf(server)) : []);
const sha256Of = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const answerWithin = (request, ms) => Promise.race([
  request.then((res) => res.status, () => "connection failed"),
  sleep(ms).then(() => "no answer")
]);

/* A folder on another file system than the temp folder, where a rename from
   the temp folder cannot reach; "" where this machine has none to offer. */
function otherFileSystem() {
  const probe = path.join(os.tmpdir(), "lantu-probe-" + process.pid);
  const candidates = [path.join(os.homedir(), "AppData", "Local", "Temp"), "/dev/shm", "/var/tmp", "/tmp"];
  const drop = (folder) => {
    fs.rmSync(folder, { recursive: true, force: true });
    temps.splice(temps.indexOf(folder), 1);
  };
  for (const candidate of candidates) {
    let folder = "";
    try {
      if (path.resolve(candidate) === path.resolve(os.tmpdir()) || !fs.existsSync(candidate)) continue;
      folder = fs.mkdtempSync(path.join(candidate, "yuntu-hardening-other-"));
      temps.push(folder);
      fs.writeFileSync(probe, "x");
      try {
        fs.renameSync(probe, path.join(folder, "probe"));
      } catch (error) {
        if (error.code === "EXDEV") return folder;
      }
      /* the rename went through: the same file system after all */
      drop(folder);
    } catch (error) {
      if (folder && temps.indexOf(folder) > -1) drop(folder);
    } finally {
      fs.rmSync(probe, { force: true });
    }
  }
  return "";
}

async function uploadChecks(check) {
  /* --- a large file: written to disk while it arrives, never whole in memory.
     The storage directory goes to another file system when there is one, so
     that the copy a rename cannot make is gone through too. --- */
  const elsewhere = otherFileSystem();
  console.log("      the storage directory is " + (elsewhere ? "on another file system here, so the copy a rename cannot make was gone through" : "on the same file system as the data directory on this machine"));
  const server = start(elsewhere ? { STORAGE_DIR: path.join(elsewhere, "files") } : {}, false);
  const base = await waitHealthy("127.0.0.1", server.port);
  if (!base) throw new Error("server did not start: " + server.output.slice(-400));
  const token = await signedUp(base, "upload@example.com");
  check("signs up to upload", !!token);
  if (!token) { await server.stop(); return; }
  const made = await api(base, "POST", "/api/projects", { token: token, body: { id: "upload-big", name: "上传" } });
  check("makes a project to upload to", made.status < 300, made.status + " " + made.text.slice(0, 80));
  if (made.status >= 300) { await server.stop(); return; }
  const uploadPath = "/api/projects/upload-big/files";

  const big = pattern(256 * MB, 7);
  const before = peakMemory(server.child.pid);
  const bigRes = await open(base, "POST", uploadPath, uploadHeaders(token, big, "大文件.bin"), (req) => { req.write(big); req.end(); });
  const after = peakMemory(server.child.pid);
  const stored = bigRes.json && bigRes.json.file;
  const blob = stored && path.join(elsewhere || server.temp, "files", "blobs", stored.sha256.slice(0, 2), stored.sha256.slice(2, 4), stored.sha256 + ".bin");
  check("a 256 MB upload is stored exactly as it was sent",
    bigRes.status === 201 && !!stored && stored.size === big.length &&
      stored.sha256 === crypto.createHash("sha256").update(big).digest("hex") &&
      fs.existsSync(blob) && sha256Of(blob) === stored.sha256,
    bigRes.status + " " + bigRes.text.slice(0, 80) + (elsewhere ? "" : " (the storage directory is on the same file system as the data directory here)"));
  if (before && after) {
    const grew = after - before;
    console.log("      the server's peak resident memory grew by " + Math.round(grew / MB) + " MB while a 256 MB file was uploaded");
    check("and never sits whole in the server's memory", grew < 128 * MB,
      Math.round(grew / MB) + " MB more resident at the server's peak than before the upload");
  } else {
    console.log("skip - this system does not report the peak memory of a process");
  }
  check("nothing temporary is left once it is stored", scratchLeft(server).length === 0, scratchLeft(server).join(", "));

  const small = pattern(3 * MB, 11);
  /* The browser leaves the content type out when the file has none. */
  const untyped = await open(base, "POST", uploadPath, uploadHeaders(token, small, "无类型.bin", ["content-type"]), (req) => { req.write(small); req.end(); });
  check("a file that arrives without a content type is stored as well",
    untyped.status === 201 && !!untyped.json.file && untyped.json.file.size === small.length, untyped.status + " " + untyped.text.slice(0, 80));
  const empty = await open(base, "POST", uploadPath, uploadHeaders(token, Buffer.alloc(0), "空.bin"), (req) => req.end());
  check("an empty upload is still refused", empty.status === 400 && code(empty) === "empty_file", code(empty));

  /* --- a body that is not JSON is read by the upload route only --- */
  let withheld = null;
  const waiting = open(base, "POST", "/api/auth/login", { "content-type": "application/octet-stream", "content-length": String(50 * MB) }, (req) => {
    withheld = req;
    req.write(Buffer.alloc(64));
    /* and never ended */
  });
  const early = await answerWithin(waiting, 4000);
  if (withheld) withheld.destroy();
  check("a body that is not JSON is not read on any route but the upload", early === 415, String(early));
  const json = await api(base, "POST", "/api/auth/login", { body: { account: "upload@example.com", password: "wrong password" } });
  check("while JSON on that route is answered as before", json.status < 500 && json.status !== 415, json.status + " " + code(json));
  await server.stop();

  /* --- over the limit, and cut off on the way --- */
  const limited = start({ MAX_UPLOAD_BYTES: String(1 * MB) }, false);
  const limitBase = await waitHealthy("127.0.0.1", limited.port);
  if (!limitBase) throw new Error("server did not start: " + limited.output.slice(-400));
  const limitToken = await signedUp(limitBase, "limit@example.com");
  await api(limitBase, "POST", "/api/projects", { token: limitToken, body: { id: "upload-limit", name: "上限" } });
  const limitPath = "/api/projects/upload-limit/files";

  const over = pattern(2 * MB, 13);
  const refused = await open(limitBase, "POST", limitPath, uploadHeaders(limitToken, over, "超限.bin", ["content-length"]), (req) => {
    for (let at = 0; at < over.length; at += 64 * 1024) req.write(over.subarray(at, at + 64 * 1024));
    req.end();
  });
  check("a file over MAX_UPLOAD_BYTES is refused while it arrives",
    refused.status === 413 && refused.json.error.message === "文件超过服务端上限", refused.status + " " + refused.text.slice(0, 60));

  let stalled = null;
  const declared = open(limitBase, "POST", limitPath, uploadHeaders(limitToken, pattern(2 * MB, 13), "只有头.bin"), (req) => {
    stalled = req;
    req.write(Buffer.alloc(16));
    /* and never ended */
  });
  const atOnce = await answerWithin(declared, 4000);
  if (stalled) stalled.destroy();
  check("and at once when the size it declares is over the limit, before the file has arrived", atOnce === 413, String(atOnce));

  await new Promise((resolve) => {
    const cut = pattern(3 * MB, 17);
    const req = http.request({ hostname: "127.0.0.1", port: limited.port, path: limitPath, method: "POST", headers: uploadHeaders(limitToken, cut, "中断.bin") }, () => resolve());
    req.on("error", () => resolve());
    req.write(cut.subarray(0, 512 * 1024));
    setTimeout(() => { req.destroy(); resolve(); }, 300);
  });
  for (let i = 0; i < 20 && scratchLeft(limited).length; i += 1) await sleep(100);
  const afterCuts = await api(limitBase, "GET", limitPath, { token: limitToken });
  check("an upload the client cuts off leaves neither a file nor a temporary one behind",
    afterCuts.status === 200 && afterCuts.json.files.length === 0 && scratchLeft(limited).length === 0,
    afterCuts.json.files.length + " files, " + scratchLeft(limited).length + " temporary");
  await limited.stop();

  /* --- what a killed server left behind is removed at the next start --- */
  const stale = start({}, false, (temp) => {
    const dir = path.join(temp, "data", "upload-tmp");
    fs.mkdirSync(dir, { recursive: true });
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    const old = path.join(dir, "1-stale.part");
    fs.writeFileSync(old, "half a file");
    fs.utimesSync(old, twoDaysAgo, twoDaysAgo);
    fs.writeFileSync(path.join(dir, "2-fresh.part"), "an upload still in progress");
  });
  const staleBase = await waitHealthy("127.0.0.1", stale.port);
  let remaining = scratchLeft(stale);
  for (let i = 0; i < 30 && remaining.indexOf("1-stale.part") > -1; i += 1) {
    await sleep(100);
    remaining = scratchLeft(stale);
  }
  check("at its start the server removes what a killed server left of unfinished uploads, and nothing else",
    !!staleBase && remaining.length === 1 && remaining[0] === "2-fresh.part", remaining.join(", ") || "none left");
  await stale.stop();

  /* --- with S3 storage: the bytes that reach the bucket are the bytes sent --- */
  const bucket = "lantu-upload-check";
  const objects = new Map();
  const wire = [];
  let refuseNext = false;
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      if (req.method !== "PUT") { res.writeHead(400).end(); return; }
      if (refuseNext) {
        refuseNext = false;
        res.writeHead(400, { "content-type": "application/xml" }).end("<Error><Code>InvalidRequest</Code><Message>refused for the test</Message></Error>");
        return;
      }
      const key = decodeURIComponent(req.url.split("?")[0]).replace("/" + bucket + "/", "");
      wire.push({ headers: req.headers });
      objects.set(key, Buffer.concat(chunks));
      res.writeHead(200, { etag: "\"x\"" }).end();
    });
  });
  await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
  let s3 = null;
  try {
    s3 = start({
      STORAGE_DRIVER: "s3", S3_BUCKET: bucket, S3_REGION: "us-east-1",
      S3_ENDPOINT: "http://127.0.0.1:" + mock.address().port,
      S3_ACCESS_KEY: "test", S3_SECRET_KEY: "test", S3_FORCE_PATH_STYLE: "1"
    }, false);
    const s3Base = await waitHealthy("127.0.0.1", s3.port);
    if (!s3Base) throw new Error("server did not start: " + s3.output.slice(-400));
    const s3Token = await signedUp(s3Base, "bucket@example.com");
    await api(s3Base, "POST", "/api/projects", { token: s3Token, body: { id: "upload-s3", name: "桶" } });
    const s3Path = "/api/projects/upload-s3/files";

    const toBucket = pattern(3 * MB, 19);
    const sent = await open(s3Base, "POST", s3Path, uploadHeaders(s3Token, toBucket, "到桶里.bin"), (req) => { req.write(toBucket); req.end(); });
    const hash = sent.json && sent.json.file && sent.json.file.sha256;
    const key = hash && "blobs/" + hash.slice(0, 2) + "/" + hash.slice(2, 4) + "/" + hash + ".bin";
    check("with S3 storage the bucket receives the file exactly as it was sent",
      sent.status === 201 && objects.has(key) && objects.get(key).equals(toBucket) && scratchLeft(s3).length === 0,
      sent.status + " " + sent.text.slice(0, 80));
    const put = wire[0] || { headers: {} };
    const crc32 = Buffer.from(zlib.crc32(toBucket).toString(16).padStart(8, "0"), "hex").toString("base64");
    check("as one plain PUT of a known length with the checksum the client would send for a whole buffer",
      !put.headers["transfer-encoding"] && !put.headers["x-amz-trailer"] && !put.headers["x-amz-decoded-content-length"] &&
        String(put.headers["content-length"]) === String(toBucket.length) && put.headers["x-amz-checksum-crc32"] === crc32,
      "content-length " + put.headers["content-length"] + ", transfer-encoding " + (put.headers["transfer-encoding"] || "-") +
        ", trailer " + (put.headers["x-amz-trailer"] || "-") + ", crc32 " + (put.headers["x-amz-checksum-crc32"] || "-"));

    refuseNext = true;
    const lost = await open(s3Base, "POST", s3Path, uploadHeaders(s3Token, pattern(1 * MB, 23), "被拒.bin"), (req) => { req.write(pattern(1 * MB, 23)); req.end(); });
    const listed = await api(s3Base, "GET", s3Path, { token: s3Token });
    check("when the bucket refuses a file nothing is kept: no file record, no temporary",
      lost.status >= 500 && listed.json.files.length === 1 && scratchLeft(s3).length === 0,
      lost.status + ", " + (listed.json.files || []).length + " files, " + scratchLeft(s3).length + " temporary");
  } finally {
    if (s3) await s3.stop();
    if (mock.closeAllConnections) mock.closeAllConnections();
    await new Promise((resolve) => mock.close(resolve));
  }
}

(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push([name, !!ok, detail]); };
  try {
    require(path.join(appDir, "server", "launch.js")).ensureBuild();
    await guardedFetchChecks(check);
    trustChecks(check);
    sourceChecks(check);
    exampleChecks(check);
    policyChecks(check);
    await deviceAuthChecks(check);
    await behindProxyChecks(check);
    await directChecks(check);
    await lanPeerChecks(check);
    await disclosureChecks(check);
    await uploadChecks(check);
  } catch (error) {
    console.error("TEST FAILED", error);
    checks.push(["test completes", false, String(error && error.stack || error)]);
  } finally {
    for (const server of servers) await server.stop();
    checks.forEach(([name, ok, detail]) => console.log((ok ? "ok   - " : "FAIL - ") + name + (!ok && detail ? "  [" + detail + "]" : "")));
    const failed = checks.filter(([, ok]) => !ok);
    temps.forEach((temp) => { try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* still shutting down */ } });
    setTimeout(() => process.exit(failed.length ? 1 : 0), 300);
  }
})();

/* Project settings page and the share popover, with real server data. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-ps-"));
const port = 10320 + Math.floor(Math.random() * 80);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "ps.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    WEBHOOK_ALLOW_PRIVATE: "1",
    WEBHOOK_RETRY_MS: "100",
    WEBHOOK_TIMEOUT_MS: "2000"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});

let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json, text });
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
      const health = await request("GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

let browser = null;
let hookServer = null;
let hookUrl = "";
let hookFail = false;
const hookRecords = [];

(async () => {
  const results = {};
  try {
    await waitForServer();
    hookServer = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        hookRecords.push({
          event: String(req.headers["x-yuntu-event"] || ""),
          body: Buffer.concat(chunks).toString("utf8")
        });
        if (hookFail) {
          res.writeHead(500, { "content-type": "text/plain" });
          res.end("settings failure");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{\"ok\":true}");
      });
    });
    await new Promise((resolve) => hookServer.listen(0, "127.0.0.1", resolve));
    hookUrl = "http://127.0.0.1:" + hookServer.address().port + "/hook";

    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "云图所有者"
    });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "ps-proj", name: "移动端改版", category: "mobile" });

    const people = [
      ["designer@example.com", "林设计"],
      ["pm@example.com", "陈产品"],
      ["share@example.com", "周运营"],
      ["batch@example.com", "韩批量"]
    ];
    for (const [account, name] of people) {
      await request("POST", "/api/teams/" + teamId + "/members", token, { account, role: "member" });
      await request("POST", "/api/auth/register", "", { account, password: "member password", name });
    }
    const members = (await request("GET", "/api/teams/" + teamId + "/members", token)).json.members;
    const byAccount = {};
    members.forEach((member) => { byAccount[member.account] = member; });
    await request("POST", "/api/projects/ps-proj/members", token, { userId: byAccount["designer@example.com"].userId, role: "editor" });
    const createdShare = await request("POST", "/api/projects/ps-proj/share", token, { expiresInDays: 14, allowDownload: false, password: "oldpass" });

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-ps-" + Date.now())}`,
      base + "/#/item"
    ], { stdio: "ignore" });

    const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

    let page;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((p) => p.type === "page"); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no page");

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };
    const waitFor = async (expression, timeout = 8000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(160);
      }
      throw new Error("timed out waiting for: " + expression);
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Page.navigate", { url: base + "/#/item" });
    await sleep(1400);
    await ev(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(token)}); localStorage.setItem('yt_account', 'owner@example.com'); location.hash = '#/item/project/settings?pid=ps-proj'; location.reload();`);
    await sleep(700);
    await send("Page.navigate", { url: base + "/#/item/project/settings?pid=ps-proj" });
    await waitFor(`document.querySelectorAll('#psMemberRows .ps-row').length === 2`);

    results.settings = await ev(`({
      visible: !document.getElementById('projectSettings').hidden,
      title: document.title,
      count: document.getElementById('psMemberCount').textContent,
      names: Array.from(document.querySelectorAll('#psMemberRows .ps-member-name')).map((n) => n.textContent),
      roles: Array.from(document.querySelectorAll('#psMemberRows .ps-role-cell')).map((n) => {
        const select = n.querySelector('select');
        if (select) return select.value;
        const text = n.textContent.replace('项目角色', '').trim();
        return { '可管理': 'manager', '可编辑': 'editor', '可查看': 'viewer' }[text] || text;
      }),
      mine: document.querySelectorAll('#psMemberRows .ps-me').length,
      selects: document.querySelectorAll('#psMemberRows .ps-role-select').length,
      name: document.getElementById('psProjectName').textContent
    })`);

    /* search */
    await ev(`document.getElementById('psSearchBtn').click()`);
    await ev(`(() => {
      const input = document.getElementById('psMemberSearch');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '林');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(250);
    results.search = await ev(`document.querySelectorAll('#psMemberRows .ps-row').length`);
    await ev(`(() => {
      const input = document.getElementById('psMemberSearch');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(200);

    /* change the designer's project role */
    await ev(`(() => {
      const select = document.querySelector('#psMemberRows [data-ps-role]');
      select.value = 'viewer';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(`(() => {
      const cell = document.querySelectorAll('#psMemberRows .ps-role-cell')[1];
      const select = cell && cell.querySelector('select');
      return Boolean(select) && select.value === 'viewer';
    })()`);
    results.roleChange = (await request("GET", "/api/projects/ps-proj/members", token)).json.members
      .filter((m) => m.account === "designer@example.com")[0].role;

    /* add an existing team member through the dialog */
    await ev(`document.getElementById('psAddMember').click()`);
    await waitFor(`Boolean(document.getElementById('psAddUser'))`);
    await ev(`(() => {
      const select = document.getElementById('psAddUser');
      select.value = ${JSON.stringify(byAccount["pm@example.com"].userId)};
      document.getElementById('psAddRole').value = 'manager';
      document.querySelector('[data-ps-dialog-ok]').click();
    })()`);
    await waitFor(`document.querySelectorAll('#psMemberRows .ps-row').length === 3`);
    results.addMember = (await request("GET", "/api/projects/ps-proj/members", token)).json.members
      .filter((m) => m.account === "pm@example.com")[0].role;

    /* other settings: rename and category */
    await ev(`document.querySelector('[data-ps-tab="other"]').click()`);
    await sleep(250);
    await ev(`document.getElementById('psRenameProject').click()`);
    await waitFor(`Boolean(document.getElementById('psProjectInput'))`);
    await ev(`(() => {
      document.getElementById('psProjectInput').value = '移动端改版 2.0';
      document.querySelector('[data-ps-dialog-ok]').click();
    })()`);
    await waitFor(`document.getElementById('psProjectName').textContent === '移动端改版 2.0'`);
    await ev(`(() => {
      const radio = document.querySelector('input[name="ps-category"][value="web"]');
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(500);
    await ev(`document.getElementById('psApprovalEnabled').click()`);
    await sleep(700);
    const projectAfter = (await request("GET", "/api/projects/ps-proj", token)).json.project;
    results.other = { name: projectAfter.name, category: projectAfter.category, approvalEnabled: projectAfter.approvalEnabled };
    results.approvalToggle = await ev(`document.getElementById('psApprovalEnabled').checked`);

    /* third-party notifications: summary + jump to the integrations tab */
    await waitFor(`document.getElementById('psWebhookSummary').textContent.indexOf('未配置') > -1`);
    results.webhookLink = await ev(`({
      summary: document.getElementById('psWebhookSummary').textContent,
      button: document.getElementById('psWebhook').textContent
    })`);
    await ev(`document.getElementById('psWebhook').click()`);
    await waitFor(`!document.querySelector('[data-ps-view="integrations"]').hidden`);
    results.webhookLink = Object.assign(results.webhookLink, await ev(`({
      tab: document.querySelector('[data-ps-tab="integrations"]').classList.contains('is-active'),
      status: document.getElementById('psHookStatus').textContent,
      events: Array.from(document.querySelectorAll('[data-hook-event]')).map((box) => box.getAttribute('data-hook-event'))
    })`));
    await waitFor(`!document.getElementById('psHookDeliveryEmpty').hidden`);
    results.webhookLink.emptyDeliveries = await ev(`!document.getElementById('psHookDeliveryEmpty').hidden`);

    /* Save, test, list and resend a real webhook against a local receiver. */
    await ev(`(() => {
      document.getElementById('psHookUrl').value = ${JSON.stringify(hookUrl)};
      document.getElementById('psHookSecret').value = 'settings-test-secret';
      document.getElementById('psHookEnabled').checked = true;
      document.getElementById('psHookSave').click();
    })()`);
    await waitFor(`document.getElementById('psWebhookSummary').textContent.indexOf('已启用') > -1`);
    await ev(`document.getElementById('psHookTest').click()`);
    await waitFor(`document.querySelectorAll('#psHookDeliveryList [data-hook-resend]').length > 0`);
    results.webhookUi = await ev(`({
      summary: document.getElementById('psWebhookSummary').textContent,
      button: document.getElementById('psWebhook').textContent,
      status: document.getElementById('psHookStatus').textContent,
      rows: document.querySelectorAll('#psHookDeliveryList .ps-hook-delivery').length,
      first: (document.querySelector('#psHookDeliveryList .ps-hook-delivery') || {}).textContent || '',
      notifyChecked: document.getElementById('psHookNotifyFailures').checked
    })`);
    await ev(`document.querySelector('#psHookDeliveryList [data-hook-resend]').click()`);
    await waitFor(`document.getElementById('psToast').textContent.indexOf('已重发') > -1`);
    results.webhookUi.requests = hookRecords.length;
    results.webhookUi.events = hookRecords.map((item) => item.event);

    /* Toggle failure alerts off and on through the form. */
    await ev(`(() => {
      document.getElementById('psHookNotifyFailures').checked = false;
      document.getElementById('psHookSave').click();
    })()`);
    let notifyOff = null;
    for (let i = 0; i < 30; i += 1) {
      const hook = await request("GET", "/api/projects/ps-proj/webhook", token);
      notifyOff = hook.json && hook.json.webhook ? hook.json.webhook.notifyFailures : null;
      if (notifyOff === false) break;
      await sleep(100);
    }
    await ev(`(() => {
      document.getElementById('psHookNotifyFailures').checked = true;
      document.getElementById('psHookSave').click();
    })()`);
    let notifyOn = null;
    for (let i = 0; i < 30; i += 1) {
      const hook = await request("GET", "/api/projects/ps-proj/webhook", token);
      notifyOn = hook.json && hook.json.webhook ? hook.json.webhook.notifyFailures : null;
      if (notifyOn === true) break;
      await sleep(100);
    }
    results.webhookUi.notifyToggle = { off: notifyOff, on: notifyOn };

    /* Delivery filters and clear. */
    const choose = (id, value) => ev(`(() => {
      const el = document.getElementById('${id}');
      el.value = ${JSON.stringify(value)};
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await choose("psHookDeliveryStatus", "0");
    await waitFor(`document.querySelectorAll('#psHookDeliveryList .ps-hook-delivery').length === 0 && !document.getElementById('psHookDeliveryEmpty').hidden`);
    results.webhookUi.failedFilter = await ev(`document.getElementById('psHookDeliveryEmpty').textContent`);
    await choose("psHookDeliveryStatus", "");
    await waitFor(`document.querySelectorAll('#psHookDeliveryList .ps-hook-delivery').length === 2`);
    await choose("psHookDeliveryEvent", "design.saved");
    await waitFor(`document.querySelectorAll('#psHookDeliveryList .ps-hook-delivery').length === 0`);
    await choose("psHookDeliveryEvent", "");
    await waitFor(`document.querySelectorAll('#psHookDeliveryList .ps-hook-delivery').length === 2`);
    await ev(`document.getElementById('psHookDeliveryClear').click()`);
    await waitFor(`!document.getElementById('psDialog').hidden`);
    await ev(`document.querySelector('[data-ps-dialog-ok]').click()`);
    await waitFor(`document.querySelectorAll('#psHookDeliveryList .ps-hook-delivery').length === 0 && !document.getElementById('psHookDeliveryEmpty').hidden`);
    results.webhookUi.cleared = true;

    /* Exhaust retries so the server creates a webhook.failed notification. */
    hookFail = true;
    await request("POST", "/api/projects/ps-proj/comments", token, {
      body: "触发 Webhook 失败通知", designId: "ps-design", boardIndex: 0, x: 10, y: 10
    });
    let failureNote = null;
    for (let i = 0; i < 60; i += 1) {
      const inbox = await request("GET", "/api/notifications", token);
      const all = inbox.json && inbox.json.notifications ? inbox.json.notifications : [];
      failureNote = all.find((item) => item.kind === "webhook.failed" && item.projectId === "ps-proj");
      if (failureNote) break;
      await sleep(100);
    }
    hookFail = false;
    results.webhookFailure = {
      found: Boolean(failureNote),
      title: failureNote && failureNote.payload && failureNote.payload.eventLabel,
      attempts: failureNote && failureNote.payload && failureNote.payload.attempts,
      status: failureNote && failureNote.payload && failureNote.payload.status
    };

    /* failure notification: opens from the bell and can resend in place */
    await ev(`location.hash = '#/item/project/stage?pid=ps-proj'`);
    await sleep(1900);
    await ev(`document.querySelector('[data-pj-action="notify"]').click()`);
    await waitFor(`Boolean(document.querySelector('#pjNotifyList .pj-notify-item.is-webhook-failed'))`);
    results.webhookNotification = await ev(`(() => {
      const row = document.querySelector('#pjNotifyList .pj-notify-item.is-webhook-failed');
      return {
        text: row ? row.textContent : '',
        action: Boolean(row && row.querySelector('[data-notify-resend]')),
        panel: !document.getElementById('pjNotifyPop').hidden
      };
    })()`);
    await ev(`document.querySelector('#pjNotifyList .pj-notify-item.is-webhook-failed [data-notify-resend]').click()`);
    await waitFor(`document.getElementById('pjToast').textContent.indexOf('Webhook 已重发') > -1`);
    results.webhookNotification.requests = hookRecords.length;
    results.webhookNotification.lastEvent = hookRecords.length ? hookRecords[hookRecords.length - 1].event : "";
    results.webhookNotification.hash = await ev(`location.hash`);
    await ev(`document.getElementById('pjNotifyClose').click()`);

    /* share popover */
    await ev(`document.getElementById('pjShare').click()`);
    await waitFor(`!document.getElementById('pjShareDialog').hidden`);
    await waitFor(`document.getElementById('pjShareLink').value.indexOf('/#/share/') > -1`);
    await waitFor(`document.getElementById('pjSharePassword').placeholder.indexOf('已设密码') > -1`);
    results.share = await ev(`({
      visible: !document.getElementById('pjShareDialog').hidden,
      perm: document.getElementById('pjSharePermText').textContent,
      expiry: document.getElementById('pjShareExpiry').value,
      visits: document.getElementById('pjShareVisits').textContent,
      password: document.getElementById('pjSharePassword').placeholder,
      link: document.getElementById('pjShareLink').value
    })`);

    /* link options: download + 7 days + new password */
    await ev(`document.getElementById('pjSharePerm').click()`);
    await ev(`document.querySelector('[data-share-perm="download"]').click()`);
    await sleep(600);
    await ev(`(() => {
      const select = document.getElementById('pjShareExpiry');
      select.value = '7';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(600);
    await ev(`(() => {
      document.getElementById('pjSharePassword').value = 'newpass';
      document.getElementById('pjSharePasswordSave').click();
    })()`);
    await sleep(800);
    const shareRow = (await request("GET", "/api/projects/ps-proj/share", token)).json.share;
    const gateOpen = await request("GET", "/api/share/" + shareRow.token);
    const gateRight = await request("GET", "/api/share/" + shareRow.token + "?password=newpass");
    results.shareOptions = {
      allowDownload: shareRow.allowDownload,
      expires: Boolean(shareRow.expiresAt),
      hasPassword: shareRow.hasPassword,
      openStatus: gateOpen.status,
      rightStatus: gateRight.status
    };

    /* invite an existing team member through the share popover */
    await ev(`(() => {
      document.getElementById('pjShareInviteInput').value = 'share@example.com';
      document.getElementById('pjShareInviteBtn').click();
    })()`);
    await waitFor(`document.getElementById('pjShareInviteInput').value === ''`);
    results.shareInvite = (await request("GET", "/api/projects/ps-proj/members", token)).json.members
      .some((m) => m.account === "share@example.com");

    /* narrow screen: settings page must not scroll sideways */
    await ev(`document.getElementById('pjShareDialog').hidden = true;`);
    await ev(`location.hash = '#/item/project/settings?pid=ps-proj'`);
    await sleep(1600);

    /* batch add and remove project members */
    await waitFor(`document.querySelectorAll('#psMemberRows .ps-row').length === 4`);
    await ev(`document.getElementById('psBatchAdd').click()`);
    await waitFor(`Boolean(document.getElementById('psBatchRole'))`);
    await ev(`(() => {
      const input = Array.from(document.querySelectorAll('[data-ps-batch-user]')).find((el) => el.getAttribute('data-ps-batch-user') === ${JSON.stringify(byAccount["batch@example.com"].userId)});
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('psBatchRole').value = 'viewer';
      document.querySelector('[data-ps-dialog-ok]').click();
    })()`);
    await waitFor(`document.querySelectorAll('#psMemberRows .ps-row').length === 5`);
    results.batchAdd = (await request("GET", "/api/projects/ps-proj/members", token)).json.members
      .filter((member) => member.account === "batch@example.com")[0].role;
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#psMemberRows .ps-row')).find((tr) => tr.textContent.indexOf('batch@example.com') > -1);
      row.querySelector('[data-ps-select]').click();
    })()`);
    await sleep(250);
    await ev(`document.getElementById('psBatchRemove').click()`);
    await waitFor(`Boolean(document.querySelector('#psDialog [data-ps-dialog-ok]'))`);
    await ev(`document.querySelector('#psDialog [data-ps-dialog-ok]').click()`);
    await waitFor(`document.querySelectorAll('#psMemberRows .ps-row').length === 4`);
    results.batchRemove = (await request("GET", "/api/projects/ps-proj/members", token)).json.members
      .some((member) => member.account === "batch@example.com");

    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    results.mobile = await ev(`({ scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth })`);
    await send("Emulation.clearDeviceMetricsOverride");

    /* delete the project from 其他设置; it should land in the recycle bin */
    await ev(`document.querySelector('[data-ps-tab="other"]').click()`);
    await sleep(250);
    results.leaveHiddenForOwner = await ev(`document.getElementById('psLeaveProject').hidden`);
    await ev(`document.getElementById('psDeleteProject').click()`);
    await waitFor(`Boolean(document.getElementById('psDialog').querySelector('[data-ps-dialog-ok]'))`);
    await ev(`document.querySelector('#psDialog [data-ps-dialog-ok]').click()`);
    await waitFor(`location.hash === '#/item'`);
    results.deleteProject = {
      gone: !(await request("GET", "/api/projects", token)).json.projects.some((p) => p.id === "ps-proj"),
      inTrash: (await request("GET", "/api/trash", token)).json.projects.some((p) => p.id === "ps-proj")
    };

    results.checks = {
      membersRealData: results.settings.visible === true &&
        results.settings.count === "2 名项目成员" &&
        results.settings.names.join(",") === "云图所有者,林设计" &&
        results.settings.roles.join(",") === "manager,editor" &&
        results.settings.mine === 1 && results.settings.selects === 1 &&
        results.settings.name === "移动端改版",
      searchWorks: results.search === 1,
      roleChangePersisted: results.roleChange === "viewer",
      addMemberWorks: results.addMember === "manager",
      otherSettingsPersist: results.other.name === "移动端改版 2.0" && results.other.category === "web" &&
        results.other.approvalEnabled === true && results.approvalToggle === true,
      webhookLinkWorks: results.webhookLink.summary === "未配置 Webhook" &&
        results.webhookLink.button === "关联" &&
        results.webhookLink.tab === true &&
        results.webhookLink.status.indexOf("还没有配置") > -1 &&
        results.webhookLink.emptyDeliveries === true &&
        results.webhookLink.events.indexOf("comment.resolved") > -1 &&
        results.webhookLink.events.indexOf("comment.reopened") > -1,
      webhookDeliveryUi: results.webhookUi.summary.indexOf("已启用") > -1 &&
        results.webhookUi.button === "管理" &&
        results.webhookUi.rows >= 1 &&
        results.webhookUi.first.indexOf("测试消息") > -1 &&
        results.webhookUi.first.indexOf("HTTP 200") > -1 &&
        results.webhookUi.requests === 2 &&
        results.webhookUi.events.every((event) => event === "webhook.test") &&
        results.webhookUi.notifyChecked === true &&
        results.webhookUi.notifyToggle.off === false &&
        results.webhookUi.notifyToggle.on === true &&
        results.webhookUi.failedFilter.indexOf("没有符合") > -1 &&
        results.webhookUi.cleared === true,
      webhookFailureNotice: results.webhookFailure.found === true &&
        results.webhookFailure.title === "新评论" &&
        results.webhookFailure.attempts === 3 &&
        results.webhookFailure.status === 500,
      webhookNotificationResend: results.webhookNotification.panel === true &&
        results.webhookNotification.action === true &&
        results.webhookNotification.text.indexOf("Webhook 连续失败") > -1 &&
        results.webhookNotification.text.indexOf("新评论") > -1 &&
        results.webhookNotification.requests === 6 &&
        results.webhookNotification.lastEvent === "comment.created" &&
        results.webhookNotification.hash.indexOf("pid=ps-proj") > -1,
      sharePopoverShowsSettings: results.share.visible === true &&
        results.share.perm.indexOf("可查看该项目") > -1 &&
        results.share.expiry === "14" &&
        results.share.password.indexOf("已设密码") > -1 &&
        results.share.link.indexOf("/#/share/") > -1,
      shareOptionsPersist: results.shareOptions.allowDownload === true &&
        results.shareOptions.expires === true &&
        results.shareOptions.hasPassword === true &&
        results.shareOptions.openStatus === 401 &&
        results.shareOptions.rightStatus === 200,
      shareInviteWorks: results.shareInvite === true,
      batchMemberTools: results.batchAdd === "viewer" && results.batchRemove === false,
      ownerCannotLeave: results.leaveHiddenForOwner === true,
      deleteMovesToTrash: results.deleteProject.gone === true && results.deleteProject.inTrash === true,
      mobileNoSideScroll: results.mobile.scrollW <= results.mobile.clientW
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(serverOutput.slice(-400));
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser && !browser.killed) browser.kill();
    if (hookServer) {
      try { hookServer.close(); } catch (error) { /* ignore */ }
    }
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 400);
  }
})();

/* The team admin pages with real data: members, groups, seats, join requests
   and settings. Runs the real server and a headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-admin-pages-"));
const port = 10120 + Math.floor(Math.random() * 80);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "admin.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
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

(async () => {
  const results = {};
  try {
    await waitForServer();

    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "蓝兔所有者"
    });
    const token = owner.json.token;
    const teamId = owner.json.team.id;

    const people = [
      ["admin@example.com", "admin", "林设计"],
      ["member@example.com", "member", "陈产品"],
      ["viewer@example.com", "viewer", "王观察"]
    ];
    for (const [account, role, name] of people) {
      await request("POST", "/api/teams/" + teamId + "/members", token, { account, role });
      await request("POST", "/api/auth/register", "", { account, password: "member password", name });
    }
    const groupA = await request("POST", "/api/teams/" + teamId + "/groups", token, { name: "交互设计" });
    const groupB = await request("POST", "/api/teams/" + teamId + "/groups", token, { name: "视觉设计" });
    const memberList = (await request("GET", "/api/teams/" + teamId + "/members", token)).json.members;
    const byAccount = {};
    memberList.forEach((member) => { byAccount[member.account] = member; });
    await request("PUT", "/api/teams/" + teamId + "/members/" + byAccount["admin@example.com"].userId + "/groups", token, { groupIds: [groupA.json.group.id] });
    await request("PUT", "/api/teams/" + teamId + "/members/" + byAccount["member@example.com"].userId + "/groups", token, { groupIds: [groupB.json.group.id] });

    await request("POST", "/api/projects", token, { id: "access-proj", name: "访问演示", category: "web" });
    await request("POST", "/api/projects/access-proj/members", token, { userId: byAccount["viewer@example.com"].userId, role: "viewer" });
    await request("POST", "/api/projects/access-proj/members", token, { userId: byAccount["member@example.com"].userId, role: "editor" });

    /* a pending join request from a signed-in non-member */
    await request("POST", "/api/teams/" + teamId + "/members", token, { account: "outsider@example.com", role: "member" });
    const outsider = await request("POST", "/api/auth/register", "", { account: "outsider@example.com", password: "member password", name: "赵新人" });
    await request("DELETE", "/api/teams/" + teamId + "/members/" + outsider.json.user.id, token);
    await request("PATCH", "/api/teams/" + teamId, token, { joinApproval: true });
    await request("POST", "/api/teams/" + teamId + "/join", outsider.json.token, {});

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-admin-pages-" + Date.now())}`,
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
    await sleep(1500);
    await ev(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(token)}); localStorage.setItem('yt_account', 'owner@example.com'); location.hash = '#/admin/members'; location.reload();`);
    await sleep(900);
    await send("Page.navigate", { url: base + "/#/admin/members" });
    await waitFor(`document.querySelectorAll('#admMemberRows tr').length === 4`);

    results.members = await ev(`({
      title: document.title,
      activeNav: (document.querySelector('[data-admin-page="members"]') || {}).className,
      team: document.getElementById('admTeamName').textContent,
      rows: document.querySelectorAll('#admMemberRows tr').length,
      names: Array.from(document.querySelectorAll('#admMemberRows .person-name .name-text')).map((n) => n.textContent),
      roles: Array.from(document.querySelectorAll('#admMemberRows .cell-role')).map((n) => n.textContent.trim()),
      groups: Array.from(document.querySelectorAll('#admMemberRows .col-group')).map((n) => n.textContent.trim()),
      groupPanel: Array.from(document.querySelectorAll('#admGroupList .group-row')).map((n) => n.textContent.replace(/\\s+/g, ' ').trim()),
      mineBadge: document.querySelectorAll('#admMemberRows .me-badge').length,
      dots: document.querySelectorAll('#admMemberRows [data-adm-member-menu]').length
    })`);

    /* search narrows to one member */
    await ev(`(() => {
      const input = document.getElementById('admMemberSearch');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '陈');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(250);
    results.search = await ev(`document.querySelectorAll('#admMemberRows tr').length`);
    await ev(`(() => {
      const input = document.getElementById('admMemberSearch');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(200);

    /* change 陈产品's role through the row menu */
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#admMemberRows tr')).find((tr) => tr.textContent.indexOf('陈产品') > -1);
      row.querySelector('[data-adm-member-menu]').click();
    })()`);
    await sleep(200);
    results.menu = await ev(`(() => {
      const buttons = Array.from(document.querySelectorAll('#admMenu [data-adm-menu-item]'));
      const target = buttons.find((button) => button.textContent === '修改角色');
      if (!target) return { items: buttons.map((b) => b.textContent) };
      target.click();
      return { items: buttons.map((b) => b.textContent) };
    })()`);
    await sleep(250);
    await ev(`(() => {
      const select = document.getElementById('admRoleSelect');
      select.value = 'viewer';
      document.querySelector('[data-adm-dialog-ok]').click();
    })()`);
    await waitFor(`Array.from(document.querySelectorAll('#admMemberRows tr')).some((tr) => tr.textContent.indexOf('陈产品') > -1 && tr.textContent.indexOf('只读') > -1)`);
    results.roleChange = (await request("GET", "/api/teams/" + teamId + "/members", token)).json.members.filter((m) => m.account === "member@example.com")[0].role;

    /* invite a new account and then revoke that invitation */
    await ev(`document.querySelector('[data-adm-action="invite"]').click()`);
    await sleep(200);
    await ev(`(() => {
      document.getElementById('admInviteAccount').value = 'new@example.com';
      document.getElementById('admInviteRole').value = 'viewer';
      document.querySelector('[data-adm-dialog-ok]').click();
    })()`);
    await waitFor(`!document.getElementById('admInviteStrip').hidden`);
    results.invite = await ev(`({
      rows: document.querySelectorAll('#admInviteRows .invite-row').length,
      text: (document.querySelector('#admInviteRows .invite-row') || {}).textContent || ''
    })`);
    await ev(`document.querySelector('#admInviteRows [data-adm-revoke-invite]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-adm-dialog-ok]').click()`);
    await waitFor(`document.getElementById('admInviteStrip').hidden`);

    /* groups page: create, rename, delete */
    await ev(`location.hash = '#/admin/groups'`);
    await waitFor(`document.querySelectorAll('#admGroupTable tbody tr').length === 2`);
    results.groupsPage = await ev(`({
      nav: (document.querySelector('[data-admin-page="groups"]') || {}).className,
      rows: document.querySelectorAll('#admGroupTable tbody tr').length,
      text: document.getElementById('admGroupTable').textContent.replace(/\\s+/g, ' ').trim()
    })`);
    await ev(`document.querySelector('[data-adm-action="new-group"]').click()`);
    await sleep(200);
    await ev(`(() => {
      document.getElementById('admGroupName').value = '动效设计';
      document.querySelector('[data-adm-dialog-ok]').click();
    })()`);
    await waitFor(`document.querySelectorAll('#admGroupTable tbody tr').length === 3`);
    results.groupCreate = (await request("GET", "/api/teams/" + teamId + "/groups", token)).json.groups.length;
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#admGroupTable tbody tr')).find((tr) => tr.textContent.indexOf('动效设计') > -1);
      row.querySelector('[data-adm-rename-group]').click();
    })()`);
    await sleep(200);
    await ev(`(() => {
      document.getElementById('admGroupName').value = '动效与音效';
      document.querySelector('[data-adm-dialog-ok]').click();
    })()`);
    await waitFor(`document.getElementById('admGroupTable').textContent.indexOf('动效与音效') > -1`);
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#admGroupTable tbody tr')).find((tr) => tr.textContent.indexOf('动效与音效') > -1);
      row.querySelector('[data-adm-delete-group]').click();
    })()`);
    await sleep(200);
    await ev(`document.querySelector('[data-adm-dialog-ok]').click()`);
    await waitFor(`document.querySelectorAll('#admGroupTable tbody tr').length === 2`);
    results.groupDelete = (await request("GET", "/api/teams/" + teamId + "/groups", token)).json.groups.length;

    /* seats */
    await ev(`location.hash = '#/admin/seats'`);
    await waitFor(`document.querySelectorAll('#admSeatRows tr').length === 4`);
    results.seats = await ev(`({
      rows: document.querySelectorAll('#admSeatRows tr').length,
      info: document.getElementById('admSeatInfo').textContent,
      count: document.getElementById('admSeatCount').textContent
    })`);

    /* approvals: approve the pending request */
    await ev(`location.hash = '#/admin/approvals'`);
    await waitFor(`document.querySelectorAll('#admApprovalList tbody tr').length === 1`);
    results.approvals = await ev(`({
      rows: document.querySelectorAll('#admApprovalList tbody tr').length,
      text: document.getElementById('admApprovalList').textContent.replace(/\\s+/g, ' ').trim(),
      pendingTab: document.getElementById('admPendingCount').textContent
    })`);
    await ev(`document.querySelector('#admApprovalList [data-adm-approve]').click()`);
    await waitFor(`document.getElementById('admApprovalList').textContent.indexOf('暂无成员') > -1`);
    results.afterApprove = {
      members: (await request("GET", "/api/teams/" + teamId + "/members", token)).json.members.length,
      pending: (await request("GET", "/api/teams/" + teamId + "/requests?status=pending", token)).json.requests.length
    };

    /* project access audit */
    await ev(`location.hash = '#/admin/access'`);
    await waitFor(`document.querySelectorAll('#admAccessTable tbody tr').length >= 4`);
    results.accessPage = await ev(`(() => {
      const rows = Array.from(document.querySelectorAll('#admAccessTable tbody tr'));
      const pick = (account) => rows.filter((tr) => tr.textContent.indexOf(account) > -1)[0].textContent.replace(/\\s+/g, ' ').trim();
      return {
        title: document.title,
        summary: document.getElementById('admAccessSummary').textContent,
        headers: Array.from(document.querySelectorAll('#admAccessTable thead th')).map((th) => th.textContent.replace(/\\s+/g, ' ').trim()),
        designer: pick('admin@example.com'),
        member: pick('member@example.com'),
        viewer: pick('viewer@example.com'),
        owner: pick('owner@example.com'),
        rows: rows.length
      };
    })()`);

    /* click the viewer's cell and promote them to manager */
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#admAccessTable tbody tr')).find((tr) => tr.textContent.indexOf('viewer@example.com') > -1);
      row.querySelector('[data-adm-access-cell]').click();
    })()`);
    await waitFor(`Array.from(document.querySelectorAll('#admMenu [data-adm-menu-item]')).some((b) => b.textContent.indexOf('可管理') === 0)`);
    await ev(`Array.from(document.querySelectorAll('#admMenu [data-adm-menu-item]')).find((b) => b.textContent.indexOf('可管理') === 0).click()`);
    await waitFor(`(() => {
      const row = Array.from(document.querySelectorAll('#admAccessTable tbody tr')).find((tr) => tr.textContent.indexOf('viewer@example.com') > -1);
      return row && row.textContent.indexOf('可管理') > -1;
    })()`);
    results.accessEditRole = (await request("GET", "/api/projects/access-proj/members", token)).json.members
      .filter((member) => member.account === "viewer@example.com")[0].role;

    /* then remove them from the project through the same cell */
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#admAccessTable tbody tr')).find((tr) => tr.textContent.indexOf('viewer@example.com') > -1);
      row.querySelector('[data-adm-access-cell]').click();
    })()`);
    await waitFor(`Array.from(document.querySelectorAll('#admMenu [data-adm-menu-item]')).some((b) => b.textContent.indexOf('移出项目') === 0)`);
    await ev(`Array.from(document.querySelectorAll('#admMenu [data-adm-menu-item]')).find((b) => b.textContent.indexOf('移出项目') === 0).click()`);
    await waitFor(`(() => {
      const row = Array.from(document.querySelectorAll('#admAccessTable tbody tr')).find((tr) => tr.textContent.indexOf('viewer@example.com') > -1);
      return row && row.textContent.indexOf('—') > -1;
    })()`);
    results.accessRemove = (await request("GET", "/api/projects/access-proj/members", token)).json.members
      .some((member) => member.account === "viewer@example.com");

    /* role filter: only the member with editor access remains */
    await ev(`(() => {
      const select = document.getElementById('admAccessRoleFilter');
      select.value = 'editor';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(`document.querySelectorAll('#admAccessTable tbody tr').length === 1`);
    results.accessFilter = await ev(`document.getElementById('admAccessTable').textContent.replace(/\\s+/g, ' ').trim()`);
    await ev(`(() => {
      const select = document.getElementById('admAccessRoleFilter');
      select.value = 'all';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(200);
    const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "access-csv-"));
    await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir }).catch(function () { /* older Chrome */ });
    await ev(`document.getElementById('admAccessExport').click()`);
    await waitFor(`!document.getElementById('admToast').hidden && document.getElementById('admToast').textContent.indexOf('导出') > -1`);
    results.accessExport = await ev(`document.getElementById('admToast').textContent`);
    let csvText = "";
    for (let i = 0; i < 20 && !csvText; i += 1) {
      const files = fs.readdirSync(downloadDir).filter((name) => name.endsWith(".csv"));
      if (files.length) csvText = fs.readFileSync(path.join(downloadDir, files[0]), "utf8");
      else await sleep(150);
    }
    results.accessCsv = csvText.split(/\r?\n/);

    /* batch mode: select two cells, set them to viewer, then remove one */
    await ev(`document.getElementById('admAccessBatchToggle').click()`);
    await waitFor(`!document.getElementById('admAccessBatch').hidden`);
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#admAccessTable tbody tr')).find((tr) => tr.textContent.indexOf('member@example.com') > -1);
      row.querySelector('[data-adm-access-cell]').click();
    })()`);
    await waitFor(`document.getElementById('admAccessSelectedCount').textContent.indexOf('1') > -1`);
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#admAccessTable tbody tr')).find((tr) => tr.textContent.indexOf('outsider@example.com') > -1);
      row.querySelector('[data-adm-access-cell]').click();
    })()`);
    await waitFor(`document.getElementById('admAccessSelectedCount').textContent.indexOf('2') > -1`);
    await ev(`document.querySelector('[data-adm-access-bulk="viewer"]').click()`);
    await waitFor(`document.getElementById('admAccessBatch').hidden`);
    let batchMembers = (await request("GET", "/api/projects/access-proj/members", token)).json.members;
    results.accessBatchRole = {
      member: (batchMembers.filter((m) => m.account === "member@example.com")[0] || {}).role,
      outsider: (batchMembers.filter((m) => m.account === "outsider@example.com")[0] || {}).role
    };
    await ev(`document.getElementById('admAccessBatchToggle').click()`);
    await waitFor(`!document.getElementById('admAccessBatch').hidden`);
    await ev(`(() => {
      const row = Array.from(document.querySelectorAll('#admAccessTable tbody tr')).find((tr) => tr.textContent.indexOf('outsider@example.com') > -1);
      row.querySelector('[data-adm-access-cell]').click();
    })()`);
    await ev(`document.querySelector('[data-adm-access-bulk="none"]').click()`);
    await waitFor(`document.getElementById('admAccessBatch').hidden`);
    batchMembers = (await request("GET", "/api/projects/access-proj/members", token)).json.members;
    results.accessBatchRemove = batchMembers.some((m) => m.account === "outsider@example.com");

    /* settings: toggle approval and rename the team */
    await ev(`location.hash = '#/admin/settings'`);
    await sleep(900);
    await ev(`(() => {
      const toggle = document.getElementById('admJoinToggle');
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(`document.getElementById('admJoinLabel').textContent === '已关闭'`);
    results.settings = await ev(`({
      name: document.getElementById('admSettingsName').textContent,
      join: document.getElementById('admJoinLabel').textContent,
      switchOn: document.getElementById('admJoinToggle').checked
    })`);
    await ev(`document.querySelector('[data-adm-action="rename-team"]').click()`);
    await sleep(200);
    await ev(`(() => {
      document.getElementById('admTeamInput').value = '蓝兔设计组';
      document.querySelector('[data-adm-dialog-ok]').click();
    })()`);
    await waitFor(`document.getElementById('admTeamName').textContent === '蓝兔设计组'`);
    results.renameTeam = (await request("GET", "/api/teams/" + teamId, token)).json.team.name;

    /* narrow screen: the page shell must not scroll sideways */
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    results.mobile = await ev(`({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      adminVisible: !document.getElementById('adminPage').hidden
    })`);
    await send("Emulation.clearDeviceMetricsOverride");

    const serverMembers = (await request("GET", "/api/teams/" + teamId + "/members", token)).json.members;
    results.checks = {
      membersUseRealData: results.members.rows === 4 &&
        results.members.names.join(",") === "林设计,陈产品,蓝兔所有者,王观察" &&
        results.members.roles.join(",") === "管理员,成员,所有者,只读" &&
        results.members.groups.join(",") === "交互设计,视觉设计,未分组,未分组" &&
        results.members.team === "蓝兔团队" &&
        results.members.activeNav.indexOf("is-active") > -1 &&
        results.members.mineBadge === 1 &&
        results.members.dots === 3,
      groupPanelCounts: results.members.groupPanel.join("|") === "全部成员4|未分组2|交互设计1|视觉设计1",
      searchWorks: results.search === 1,
      menuOffersActions: results.menu.items && results.menu.items.join(",") === "修改角色,调整用户组,移除成员",
      roleChangePersisted: results.roleChange === "viewer",
      inviteAndRevoke: results.invite.rows === 1 && results.invite.text.indexOf("new@example.com") > -1 &&
        results.invite.text.indexOf("只读") > -1,
      groupsPageReal: results.groupsPage.rows === 2 && results.groupsPage.text.indexOf("交互设计") > -1 &&
        results.groupsPage.nav.indexOf("is-active") > -1,
      groupCreateRenameDelete: results.groupCreate === 3 && results.groupDelete === 2,
      seatsDerived: results.seats.rows === 4 &&
        results.seats.info.indexOf("已分配 4 个") > -1 &&
        results.seats.info.indexOf("还可分配 6 个") > -1,
      approvalsReal: results.approvals.rows === 1 &&
        results.approvals.text.indexOf("赵新人") > -1 &&
        results.approvals.pendingTab.indexOf("1") > -1,
      approvalAddsMember: results.afterApprove.members === 5 && results.afterApprove.pending === 0 &&
        serverMembers.some((member) => member.account === "outsider@example.com"),
      accessAuditWorks: results.accessPage.title.indexOf("项目访问") === 0 &&
        results.accessPage.summary === "1 个项目 · 5 位成员" &&
        results.accessPage.headers.join(",").indexOf("访问演示") > -1 &&
        results.accessPage.designer.indexOf("全部") > -1 &&
        results.accessPage.member.indexOf("可编辑") > -1 &&
        results.accessPage.viewer.indexOf("可查看") > -1 &&
        results.accessPage.owner.indexOf("全部") > -1 &&
        results.accessPage.rows === 5,
      accessEditable: results.accessEditRole === "manager" && results.accessRemove === false,
      accessFilterAndExport: results.accessFilter.indexOf("member@example.com") > -1 &&
        results.accessFilter.indexOf("viewer@example.com") === -1 &&
        results.accessFilter.indexOf("可编辑") > -1 &&
        results.accessExport.indexOf("导出") > -1 &&
        results.accessCsv[0].indexOf("成员,账号,团队角色,访问演示") > -1 &&
        results.accessCsv.some((line) => line.indexOf("member@example.com") > -1 && line.indexOf("可编辑") > -1) &&
        results.accessCsv.some((line) => line.indexOf("viewer@example.com") > -1 && line.endsWith(",")),
      accessBatchWorks: results.accessBatchRole.member === "viewer" &&
        results.accessBatchRole.outsider === "viewer" &&
        results.accessBatchRemove === false,
      settingsPersist: results.settings.name === "蓝兔团队" && results.settings.join === "已关闭" &&
        results.settings.switchOn === false && results.renameTeam === "蓝兔设计组",
      mobileNoSideScroll: results.mobile.scrollW <= results.mobile.clientW && results.mobile.adminVisible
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
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 400);
  }
})();

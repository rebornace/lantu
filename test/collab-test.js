/* Opens the rebuilt site twice in one browser and checks that the two tabs
   discover each other, swap presence and receive collaboration operations. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9843;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const base = "file:///" + dist.replace(/\\/g, "/");

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-collab-${Date.now()}`,
  base + "#/item/project/stage?pid=demo-project&room=COLLABTEST"
], { stdio: "ignore" });

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}
async function waitForPages(count) {
  for (let i = 0; i < 100; i += 1) {
    try {
      const pages = (await getJson("/json/list")).filter((item) => item.type === "page");
      if (pages.length >= count) return pages;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("no page");
}
function connect(page) {
  return new Promise((resolve) => {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
      if (message.method === "Runtime.exceptionThrown") {
        errors.push(message.params.exceptionDetails.exception && message.params.exceptionDetails.exception.description || "exception");
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        errors.push(message.params.args.map((arg) => arg.value || arg.description).join(" "));
      }
    };
    ws.onopen = () => {
      function send(method, params) {
        return new Promise((done) => {
          const messageId = ++id;
          pending.set(messageId, done);
          ws.send(JSON.stringify({ id: messageId, method, params }));
        });
      }
      resolve({
        errors,
        send,
        evaluate: async (expression) => {
          const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
          if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
          return response.result.result.value;
        }
      });
    };
  });
}

(async () => {
  const results = {};
  try {
    const pages = await waitForPages(1);
    const one = await connect(pages[0]);
    await one.send("Runtime.enable");
    await new Promise((r) => setTimeout(r, 2500));
    results.start = await one.evaluate(`({
      collab: Boolean(window.Collab),
      info: window.Collab && window.Collab.info(),
      presence: !document.getElementById('pjPresence').hidden,
      shareInput: document.getElementById('pjShareLink').value
    })`);
    await one.evaluate(`document.getElementById('pjShare').click()`);
    await new Promise((r) => setTimeout(r, 300));
    results.share = await one.evaluate(`({
      dialog: !document.getElementById('pjShareDialog').hidden,
      live: !document.getElementById('pjLive').hidden,
      code: document.getElementById('pjLiveCode').textContent,
      link: document.getElementById('pjShareLink').value
    })`);
    await one.evaluate(`document.getElementById('pjShareDialog').hidden = true`);

    const created = await one.send("Target.createTarget", { url: base + "#/item/project/stage?pid=demo-project&room=COLLABTEST" });
    const targetId = created.result.targetId;
    const pages2 = await waitForPages(2);
    const page2 = pages2.find((item) => item.id === targetId) || pages2[1];
    const two = await connect(page2);
    await two.send("Runtime.enable");
    await new Promise((r) => setTimeout(r, 3500));

    results.peer1 = await one.evaluate(`window.Collab.info()`);
    results.peer2 = await two.evaluate(`window.Collab.info()`);
    results.presenceOne = await one.evaluate(`({
      text: document.getElementById('pjPresenceText').textContent,
      avatars: document.querySelectorAll('#pjPresenceStack .pj-peer-avatar').length
    })`);

    await one.evaluate(`window.Collab.publishOp({kind:'comment.add',boardKey:'g1-b0',comment:{id:'remote-test-1',x:50,y:40,text:'来自另一位协作者的评论',author:'同伴',time:'刚刚'}})`);
    await new Promise((r) => setTimeout(r, 800));
    results.comment = await two.evaluate(`({
      pins: document.querySelectorAll('.pj-comment-pin').length,
      toast: document.querySelector('.pj-toast') && document.querySelector('.pj-toast').textContent
    })`);

    await one.evaluate(`window.Collab.publishCursor({x:320,y:240})`);
    await new Promise((r) => setTimeout(r, 200));
    await one.evaluate(`window.Collab.publishCursor({x:340,y:250})`);
    await new Promise((r) => setTimeout(r, 1500));
    results.cursorSender = await one.evaluate(`window.Collab.info()`);
    results.cursorReceiver = await two.evaluate(`window.Collab.info()`);
    results.cursor = await two.evaluate(`({
      count: document.querySelectorAll('#pjCursors .pj-remote-cursor').length,
      peers: window.Collab.info().peers.map(p => ({name:p.name,cursor:p.cursor||null}))
    })`);

    /* Import a small board in page one and make sure page two receives it. */
    await one.send("DOM.enable");
    await one.evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await new Promise((r) => setTimeout(r, 300));
    const doc = await one.send("DOM.getDocument", { depth: -1 });
    const node = await one.send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
    await one.send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [path.join(__dirname, "fixtures", "card.svg")] });
    await one.evaluate(`document.getElementById('pjUploadStart').click()`);
    await new Promise((r) => setTimeout(r, 4000));
    results.imported = await one.evaluate(`({
      designs: Object.keys(window.__DI_DESIGNS || {}).length,
      groups: document.querySelectorAll('.pj-group').length,
      toast: document.querySelector('.pj-toast') && document.querySelector('.pj-toast').textContent
    })`);
    results.receivedDesign = await two.evaluate(`({
      designs: Object.keys(window.__DI_DESIGNS || {}).length,
      groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent),
      toast: document.querySelector('.pj-toast') && document.querySelector('.pj-toast').textContent
    })`);

    results.errors = one.errors.concat(two.errors);
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();

/* Two independent browser profiles, same room: checks the public-signalling
   path that people on different computers will use. */
const { spawn } = require("child_process");
const http = require("http");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const dist = path.join(__dirname, "..", "dist", "index.html");
const base = "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?pid=demo-project&room=REMOTE77";
const ports = [9851, 9852];

function launch(port) {
  return spawn(edge, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${port}`, "--window-size=1440,900",
    `--user-data-dir=./AppData/Local\\Temp\\edge-remote-${port}-${Date.now()}`,
    base
  ], { stdio: "ignore" });
}
const children = ports.map(launch);

function getJson(port, pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}
async function waitForPage(port) {
  for (let i = 0; i < 120; i += 1) {
    try {
      const pages = (await getJson(port, "/json/list")).filter((item) => item.type === "page");
      if (pages.length) return pages[0];
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("no page on " + port);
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
    const pages = await Promise.all(ports.map(waitForPage));
    const clients = await Promise.all(pages.map(connect));
    await Promise.all(clients.map((c) => c.send("Runtime.enable")));
    await new Promise((r) => setTimeout(r, 3000));
    results.one = await clients[0].evaluate(`window.Collab.info()`);
    results.two = await clients[1].evaluate(`window.Collab.info()`);
    for (let i = 0; i < 40; i += 1) {
      const count = await clients[1].evaluate(`window.Collab.info().peers.length`);
      if (count > 0) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    results.connectedAfter = await clients[1].evaluate(`window.Collab.info().peers.length`);
    await clients[0].evaluate(`window.Collab.publishOp({kind:'comment.add',boardKey:'g1-b0',comment:{id:'remote-2',x:40,y:30,text:'跨浏览器评论',author:'同伴',time:'刚刚'}})`);
    await clients[0].evaluate(`window.Collab.publishCursor({x:260,y:190})`);
    await new Promise((r) => setTimeout(r, 5000));
    results.onTwo = await clients[1].evaluate(`({
      pins: document.querySelectorAll('.pj-comment-pin').length,
      cursors: document.querySelectorAll('#pjCursors .pj-remote-cursor').length,
      presence: document.getElementById('pjPresenceText').textContent
    })`);

    await clients[0].send("DOM.enable");
    await clients[0].evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await new Promise((r) => setTimeout(r, 300));
    const doc = await clients[0].send("DOM.getDocument", { depth: -1 });
    const node = await clients[0].send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
    await clients[0].send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [path.join(__dirname, "fixtures", "card.svg")] });
    await clients[0].evaluate(`document.getElementById('pjUploadStart').click()`);
    await new Promise((r) => setTimeout(r, 6500));
    results.remoteDesign = await clients[1].evaluate(`({
      designs: Object.keys(window.__DI_DESIGNS || {}).length,
      groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent),
      toast: document.querySelector('.pj-toast') && document.querySelector('.pj-toast').textContent
    })`);
    results.errors = clients[0].errors.concat(clients[1].errors);
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    children.forEach((child) => child.kill());
    setTimeout(() => process.exit(process.exitCode || 0), 400);
  }
})();

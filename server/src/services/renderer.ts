import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

/* Phase 2 renderer: one headless Chromium/Edge process, one page per job.

   The page is served by this same server (`/render.html`), so the browser only
   ever loads project data and data URLs. A one-time random token lets the page
   fetch the design JSON; the token never leaves the server/browser pair. */

const COMMAND_TIMEOUT = 60000;
const PAGE_TIMEOUT = 60000;
const TOKEN_TTL = 120000;

export interface RenderBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderInput {
  design: any;
  boardIndex: number;
  boxes: RenderBox[];
  scales: number[];
}

export class RenderError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export interface RendererDeps {
  port: number;
  enabled?: boolean;
  browserPath?: string;
}

function usableFile(file: string | undefined): string {
  if (!file) return "";
  try {
    return fs.statSync(file).isFile() ? file : "";
  } catch (error) {
    return "";
  }
}

function detectBrowser(): string {
  const explicit = process.env.CHROME_PATH || process.env.BROWSER_PATH || "";
  if (explicit) return usableFile(explicit);
  const candidates = process.platform === "win32"
    ? [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
      ]
    : process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
        ]
      : [
          "/usr/bin/chromium",
          "/usr/bin/chromium-browser",
          "/usr/bin/google-chrome",
          "/usr/bin/google-chrome-stable"
        ];
  for (const candidate of candidates) {
    const found = usableFile(candidate);
    if (found) return found;
  }
  return "";
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function killTree(proc: ChildProcess | null) {
  if (!proc) return;
  if (process.platform === "win32" && proc.pid) {
    try {
      spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      return;
    } catch (error) {
      /* fall through to kill */
    }
  }
  try { proc.kill("SIGKILL"); } catch (error) { /* already gone */ }
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && (error as NodeJS.ErrnoException).code === "EPERM");
  }
}

/* A killed server can leave its temporary browser profile behind. Remove the
   profiles of processes that are no longer alive; the next launch of this
   process also clears its own directory first. Builds before the rename wrote
   their profiles under the other prefix, so those are swept as well. */
const PROFILE_PREFIX = "lantu-render-";
const PROFILE_NAME = /^(?:lantu|yuntu)-render-(\d+)$/;

function cleanupStaleProfiles() {
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      const match = PROFILE_NAME.exec(name);
      if (!match) continue;
      const pid = Number(match[1]);
      if (pid === process.pid || processAlive(pid)) continue;
      try { fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true }); } catch (error) { /* locked */ }
    }
  } catch (error) {
    /* best effort */
  }
}

export function createRenderer(deps: RendererDeps) {
  const enabled = deps.enabled !== false && process.env.RENDER_ENABLED !== "0";
  const browserPath = deps.browserPath || detectBrowser();
  const baseUrl = "http://127.0.0.1:" + deps.port;
  cleanupStaleProfiles();

  const tokens = new Map<string, { design: any; expires: number }>();
  let child: ChildProcess | null = null;
  let socket: any = null;
  let seq = 0;
  let pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  let starting: Promise<void> | null = null;
  let profileDir = "";
  let browserOutput = "";
  let queue: Promise<unknown> = Promise.resolve();

  function available() {
    return enabled && Boolean(browserPath);
  }

  function reason() {
    if (!enabled) return "服务端设置了 RENDER_ENABLED=0";
    if (!browserPath) return "没有找到 Chrome / Edge，请设置 CHROME_PATH";
    return "";
  }

  function issueToken(design: any) {
    const now = Date.now();
    for (const [key, value] of tokens) {
      if (value.expires <= now) tokens.delete(key);
    }
    const token = crypto.randomBytes(24).toString("base64url");
    tokens.set(token, { design, expires: now + TOKEN_TTL });
    return token;
  }

  function takeToken(token: string) {
    const found = tokens.get(token);
    if (!found) return null;
    tokens.delete(token);
    if (found.expires <= Date.now()) return null;
    return found.design;
  }

  function dropBrowser() {
    const current = socket;
    socket = null;
    if (current) {
      try { current.close(); } catch (error) { /* already closed */ }
    }
    for (const [, item] of pending) {
      clearTimeout(item.timer);
      item.reject(new RenderError("浏览器连接已断开", "renderer_down"));
    }
    pending = new Map();
    const running = child;
    child = null;
    killTree(running);
  }

  async function connect(url: string) {
    const WebSocketCtor = (globalThis as any).WebSocket;
    if (!WebSocketCtor) throw new RenderError("当前 Node 没有 WebSocket", "renderer_unavailable");
    const next = new WebSocketCtor(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new RenderError("连接浏览器超时", "renderer_timeout")), COMMAND_TIMEOUT);
      next.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      next.onerror = () => {
        clearTimeout(timer);
        reject(new RenderError("连接浏览器失败", "renderer_down"));
      };
    });
    next.onmessage = (event: any) => {
      let message: any;
      try {
        message = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8"));
      } catch (error) {
        return;
      }
      if (!message || !message.id) return;
      const item = pending.get(message.id);
      if (!item) return;
      pending.delete(message.id);
      clearTimeout(item.timer);
      if (message.error) item.reject(new RenderError(message.error.message || "浏览器命令失败", "renderer_error"));
      else item.resolve(message.result);
    };
    next.onclose = () => {
      if (socket === next) dropBrowser();
    };
    socket = next;
  }

  async function launch() {
    if (!available()) throw new RenderError("Headless 浏览器不可用：" + reason(), "renderer_unavailable");
    const port = await freePort();
    profileDir = path.join(os.tmpdir(), PROFILE_PREFIX + process.pid);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (error) { /* previous run may still hold it */ }
    fs.mkdirSync(profileDir, { recursive: true });
    browserOutput = "";
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--mute-audio",
      "--disable-extensions",
      "--disable-dev-shm-usage",
      "--remote-debugging-port=" + port,
      "--user-data-dir=" + profileDir,
      "about:blank"
    ];
    if (process.platform === "linux") args.push("--no-sandbox");
    const started = spawn(browserPath, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    child = started;
    started.stderr.on("data", (chunk) => {
      browserOutput = (browserOutput + chunk.toString()).slice(-4000);
    });
    started.on("exit", () => {
      if (child === started) {
        child = null;
        if (socket) dropBrowser();
      }
    });

    let version: any = null;
    for (let i = 0; i < 160; i += 1) {
      if (!child) break;
      try {
        const response = await fetch("http://127.0.0.1:" + port + "/json/version");
        if (response.ok) {
          version = await response.json();
          break;
        }
      } catch (error) {
        /* retry */
      }
      await sleep(100);
    }
    if (!version || !version.webSocketDebuggerUrl) {
      dropBrowser();
      throw new RenderError("Headless 浏览器没有启动：" + browserOutput.slice(-300), "renderer_unavailable");
    }
    await connect(version.webSocketDebuggerUrl);
  }

  async function ensureBrowser() {
    if (socket) return;
    if (!starting) {
      starting = launch().finally(() => { starting = null; });
    }
    await starting;
  }

  function send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> {
    if (!socket) return Promise.reject(new RenderError("浏览器未连接", "renderer_down"));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new RenderError("浏览器命令超时：" + method, "renderer_timeout"));
      }, COMMAND_TIMEOUT);
      pending.set(id, { resolve, reject, timer });
      try {
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new RenderError("浏览器命令发送失败", "renderer_down"));
      }
    });
  }

  async function evaluate(expression: string, sessionId: string) {
    const result = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    }, sessionId);
    if (result && result.exceptionDetails) {
      const text = result.exceptionDetails.text || (result.exceptionDetails.exception && result.exceptionDetails.exception.description) || "页面脚本失败";
      throw new RenderError(String(text), "render_failed");
    }
    return result && result.result ? result.result.value : null;
  }

  async function doRender(input: RenderInput) {
    const design = input.design;
    const board = design && design.artboards ? design.artboards[input.boardIndex] : null;
    if (!board) throw new RenderError("画板不存在", "bad_board");
    await ensureBrowser();
    const token = issueToken(design);
    let targetId = "";
    let sessionId = "";
    const output = new Map<string, Buffer>();
    try {
      const target = await send("Target.createTarget", { url: "about:blank" });
      targetId = target.targetId;
      const attached = await send("Target.attachToTarget", { targetId, flatten: true });
      sessionId = attached.sessionId;
      await send("Page.enable", {}, sessionId);
      await send("Runtime.enable", {}, sessionId);
      const url = baseUrl + "/render.html?token=" + encodeURIComponent(token) + "&board=" + encodeURIComponent(String(input.boardIndex));
      await send("Page.navigate", { url }, sessionId);

      let ready = false;
      let pageError = "";
      for (let i = 0; i < Math.ceil(PAGE_TIMEOUT / 100); i += 1) {
        const state = await evaluate("({ ready: Boolean(window.__renderReady), error: window.__renderError || '' })", sessionId);
        if (state && state.ready) {
          ready = true;
          pageError = String(state.error || "");
          break;
        }
        await sleep(100);
      }
      if (!ready) throw new RenderError("渲染页面超时", "render_timeout");
      if (pageError) throw new RenderError("渲染页面失败：" + pageError, "render_failed");

      for (const scale of input.scales) {
        for (let index = 0; index < input.boxes.length; index += 1) {
          const box = input.boxes[index];
          const viewportWidth = Math.max(1, Math.round(box.w));
          const viewportHeight = Math.max(1, Math.round(box.h));
          await send("Emulation.setDeviceMetricsOverride", {
            width: viewportWidth,
            height: viewportHeight,
            deviceScaleFactor: scale,
            mobile: false
          }, sessionId);
          await evaluate("window.scrollTo(" + box.x + ", " + box.y + ")", sessionId);
          await evaluate("new Promise(function (resolve) { requestAnimationFrame(function () { requestAnimationFrame(resolve); }); })", sessionId);
          const shot = await send("Page.captureScreenshot", {
            format: "png",
            fromSurface: true,
            captureBeyondViewport: false
          }, sessionId);
          const png = Buffer.from(String(shot.data || ""), "base64");
          if (!png.length) throw new RenderError("浏览器返回了空截图", "render_failed");
          output.set(index + "@" + scale, png);
        }
      }
      return output;
    } finally {
      tokens.delete(token);
      if (targetId && socket) {
        try { await send("Target.closeTarget", { targetId }); } catch (error) { /* target already gone */ }
      }
    }
  }

  function render(input: RenderInput): Promise<Map<string, Buffer>> {
    const run = queue.then(() => doRender(input));
    queue = run.then(() => undefined, () => undefined);
    return run as Promise<Map<string, Buffer>>;
  }

  async function close() {
    dropBrowser();
    if (profileDir) {
      const target = profileDir;
      profileDir = "";
      await sleep(150);
      try { fs.rmSync(target, { recursive: true, force: true }); } catch (error) { /* Windows may still hold it */ }
    }
  }

  process.once("exit", () => {
    try { if (socket) socket.close(); } catch (error) { /* ignore */ }
    killTree(child);
    try { if (profileDir) fs.rmSync(profileDir, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  });

  return { available, reason, render, takeToken, close, browserPath };
}

export type Renderer = ReturnType<typeof createRenderer>;

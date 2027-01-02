#!/usr/bin/env node
/* Local stdio MCP server for Lantu.

   Configure with the same values as the CLI:
     LANTU_BASE=https://design.example.com
     LANTU_TOKEN=ytk_...
     LANTU_PROJECT=<optional project id>
   or run `node cli/lantu.js login --base ... --token ...` first.

   Start with:
     node mcp/server.js
*/
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { createApi, handleRpc } = require("./core.js");

function configPath() {
  return process.env.LANTU_CONFIG || path.join(os.homedir(), ".lantu", "config.json");
}

function loadConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    return {};
  }
}

function config() {
  const saved = loadConfig();
  const base = String(process.env.LANTU_BASE || saved.base || "http://127.0.0.1:8787").replace(/\/+$/, "");
  const token = String(process.env.LANTU_TOKEN || saved.token || "").trim();
  const project = String(process.env.LANTU_PROJECT || saved.project || "").trim();
  return { base, token, project };
}

async function request(pathname, options) {
  const current = config();
  if (!current.token) {
    throw new Error("Missing LANTU_TOKEN. Create a project API token in Lantu and set LANTU_TOKEN (or run `node cli/lantu.js login`).");
  }
  const method = (options && options.method) || "GET";
  const headers = { authorization: "Bearer " + current.token, accept: "application/json" };
  let body;
  if (options && options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(current.base + pathname, {
    method,
    headers,
    body,
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(120000) : undefined
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch (error) { payload = null; }
  if (!response.ok) {
    const message = payload && payload.error && payload.error.message
      ? payload.error.message
      : "HTTP " + response.status;
    const error = new Error(message);
    error.code = payload && payload.error && payload.error.code ? String(payload.error.code) : "http_" + response.status;
    error.status = response.status;
    throw error;
  }
  return payload;
}

function api() {
  const current = config();
  return createApi({ request, defaultProject: current.project });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();

rl.on("line", (line) => {
  const text = String(line || "").trim();
  if (!text) return;
  queue = queue.then(async () => {
    let message;
    try {
      message = JSON.parse(text);
    } catch (error) {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
      return;
    }
    const response = await handleRpc(api(), message);
    if (response) process.stdout.write(JSON.stringify(response) + "\n");
  }).catch((error) => {
    process.stderr.write("lantu mcp: " + ((error && error.message) || error) + "\n");
  });
});

rl.on("close", () => {
  queue.finally(() => process.exit(0));
});

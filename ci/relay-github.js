#!/usr/bin/env node
/* Lantu → GitHub Actions relay.

   Lantu webhooks are signed bodies with fixed headers; GitHub's
   repository_dispatch API needs an Authorization header. This tiny service
   verifies the Lantu HMAC and calls repository_dispatch for a frontend repo.

   Env:
     PORT, HOST
     LANTU_WEBHOOK_SECRET   (required)
     GITHUB_TOKEN           (required, repo dispatch permission)
     GITHUB_REPO            owner/repo (required)
     GITHUB_EVENT_TYPE      default lantu-design
     GITHUB_API_BASE        default https://api.github.com
     ALLOW_EVENTS           default design.saved,design.restored
     LANTU_PROJECT          optional project id allowlist
*/
"use strict";

const http = require("http");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 8799);
const HOST = process.env.HOST || "0.0.0.0";
const SECRET = process.env.LANTU_WEBHOOK_SECRET || "";
const TOKEN = process.env.GITHUB_TOKEN || "";
const REPO = process.env.GITHUB_REPO || "";
const EVENT_TYPE = process.env.GITHUB_EVENT_TYPE || "lantu-design";
const API_BASE = (process.env.GITHUB_API_BASE || "https://api.github.com").replace(/\/+$/, "");
const ALLOW_EVENTS = String(process.env.ALLOW_EVENTS || "design.saved,design.restored")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);
const PROJECT = String(process.env.LANTU_PROJECT || "").trim();
const MAX_BODY = 1024 * 1024;

if (!SECRET || !TOKEN || !REPO) {
  console.error("relay: LANTU_WEBHOOK_SECRET, GITHUB_TOKEN and GITHUB_REPO are required");
  process.exit(1);
}

function verify(raw, signature) {
  const expected = "sha256=" + crypto.createHmac("sha256", SECRET).update(raw).digest("hex");
  const left = Buffer.from(expected);
  const right = Buffer.from(String(signature || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

async function dispatch(payload) {
  const response = await fetch(API_BASE + "/repos/" + REPO + "/dispatches", {
    method: "POST",
    headers: {
      authorization: "Bearer " + TOKEN,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "lantu-ci-relay"
    },
    body: JSON.stringify({
      event_type: EVENT_TYPE,
      client_payload: {
        event: payload.event,
        project: payload.project || null,
        designId: payload.data ? payload.data.designId : null,
        name: payload.data ? payload.data.name : null,
        at: payload.at || null
      }
    })
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error("GitHub " + response.status + (text ? " " + text.slice(0, 200) : ""));
  }
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    json(res, 200, { ok: true, service: "lantu-ci-relay" });
    return;
  }
  /* Webhooks saved before the rename post to /yuntu. */
  const pathname = String(req.url || "").split("?")[0];
  if (req.method !== "POST" || ["/", "/lantu", "/yuntu"].indexOf(pathname) < 0) {
    json(res, 404, { error: "not found" });
    return;
  }
  const chunks = [];
  let size = 0;
  let tooBig = false;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      tooBig = true;
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", async () => {
    if (tooBig) {
      json(res, 413, { error: "body too large" });
      return;
    }
    const raw = Buffer.concat(chunks);
    if (!verify(raw, req.headers["x-lantu-signature"])) {
      json(res, 401, { error: "bad signature" });
      return;
    }
    let payload;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch (error) {
      json(res, 400, { error: "bad json" });
      return;
    }
    if (PROJECT && (!payload.project || payload.project.id !== PROJECT)) {
      json(res, 202, { ignored: "project" });
      return;
    }
    if (ALLOW_EVENTS.length && ALLOW_EVENTS.indexOf(payload.event) === -1) {
      json(res, 202, { ignored: "event" });
      return;
    }
    try {
      await dispatch(payload);
      console.log("dispatched " + payload.event + " " + (payload.data && payload.data.designId || ""));
      json(res, 202, { ok: true });
    } catch (error) {
      console.error("dispatch failed: " + ((error && error.message) || error));
      json(res, 502, { error: "dispatch failed" });
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log("lantu ci relay on " + HOST + ":" + PORT + " -> " + REPO + " (" + EVENT_TYPE + ")");
});

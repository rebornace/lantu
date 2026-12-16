/* Real-time collaboration for the rebuilt workspace.
 * Remote peers use Trystero's public Nostr signalling and WebRTC data
 * channels; tabs in the same browser also talk over BroadcastChannel.
 * Nothing is uploaded to a server we run — designs travel directly between
 * the people in the room. */
import { joinRoom } from "trystero";
import mqtt from "mqtt";

(function () {
  "use strict";

  var APP_ID = "yuntu-collab-v1";
  var COLORS = ["#2878ff", "#f06a4d", "#0f9d8a", "#8b5cf6", "#e0a11b", "#e05a9d"];
  var MAX_DESIGN_BYTES = 72 * 1024 * 1024;
  var HEARTBEAT_MS = 5000;
  var PEER_TTL_MS = 22000;

  var handlers = {
    presence: null,
    status: null,
    op: null,
    state: null,
    cursor: null,
    design: null,
    designAsk: null,
    designGet: null,
    transfer: null,
    toast: null
  };

  var ctx = {
    pid: "",
    code: "",
    joined: false,
    room: null,
    channel: null,
    msg: null,
    blob: null,
    self: null,
    peers: {},
    seen: {},
    seq: 0,
    heartbeat: 0,
    prune: 0,
    status: "idle",
    relay: "connecting",
    applying: false,
    requested: {},
    lastStateAt: 0,
    lastGroups: "",
    lastComments: ""
  };

  var MQTT_BROKERS = [
    "wss://broker.emqx.io:8084/mqtt",
    "wss://broker.hivemq.com:8884/mqtt",
    "wss://test.mosquitto.org:8081/mqtt"
  ];
  var mqttClient = null;
  var mqttReady = false;
  var mqttBrokerIndex = 0;
  var mqttTryToken = 0;
  var mqttRaceTimer = 0;
  var mqttRetryTimer = 0;
  var mqttTopic = "";
  var mqttBlobTopic = "";
  var mqttKey = null;
  var mqttKeyTried = false;
  var incomingBlobs = {};
  var publishChain = Promise.resolve();

  function bytesToBase64(bytes) {
    var binary = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + chunk)));
    }
    return btoa(binary);
  }

  function base64ToBytes(text) {
    var binary = atob(text);
    var out = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  }

  async function ensureKey() {
    if (mqttKey || mqttKeyTried) return mqttKey;
    mqttKeyTried = true;
    if (!window.crypto || !window.crypto.subtle) return null;
    try {
      var raw = new TextEncoder().encode("yuntu|" + APP_ID + "|" + ctx.pid + "|" + ctx.code);
      var hash = await window.crypto.subtle.digest("SHA-256", raw);
      mqttKey = await window.crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    } catch (error) {
      mqttKey = null;
    }
    return mqttKey;
  }

  async function encodeMessage(object) {
    var bytes = new TextEncoder().encode(JSON.stringify(object));
    var key = await ensureKey();
    if (!key) return "j1:" + bytesToBase64(bytes);
    try {
      var iv = window.crypto.getRandomValues(new Uint8Array(12));
      var cipher = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, bytes);
      var joined = new Uint8Array(iv.length + cipher.byteLength);
      joined.set(iv, 0);
      joined.set(new Uint8Array(cipher), iv.length);
      return "e1:" + bytesToBase64(joined);
    } catch (error) {
      return "j1:" + bytesToBase64(bytes);
    }
  }

  async function decodeMessage(text) {
    if (text.slice(0, 3) === "j1:") {
      return JSON.parse(new TextDecoder().decode(base64ToBytes(text.slice(3))));
    }
    if (text.slice(0, 3) !== "e1:") return null;
    var key = await ensureKey();
    if (!key) return null;
    var joined = base64ToBytes(text.slice(3));
    var iv = joined.slice(0, 12);
    var data = joined.slice(12);
    var plain = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, key, data);
    return JSON.parse(new TextDecoder().decode(plain));
  }

  function uid(prefix) {
    var bytes = new Uint8Array(8);
    try { window.crypto.getRandomValues(bytes); } catch (error) {
      for (var i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    return prefix + Array.prototype.map.call(bytes, function (b) { return b.toString(36); }).join("").slice(0, 10);
  }

  function hash(value) {
    var out = 0;
    var str = String(value || "");
    for (var i = 0; i < str.length; i += 1) out = (out * 31 + str.charCodeAt(i)) >>> 0;
    return out;
  }

  function nameKey() { return "yt_collab_name"; }

  function defaultName() {
    var saved = "";
    try { saved = window.localStorage.getItem(nameKey()) || ""; } catch (error) { /* ignore */ }
    if (saved) return saved;
    var n = 1 + (hash(uid("n")) % 89);
    return "设计师 " + n;
  }

  function makeSelf() {
    var name = defaultName();
    var color = COLORS[hash(name) % COLORS.length];
    return {
      id: (function () {
        try {
          var tab = window.sessionStorage.getItem("yt_collab_tab") || "";
          if (!tab) {
            tab = uid("u");
            window.sessionStorage.setItem("yt_collab_tab", tab);
          }
          return tab;
        } catch (error) {
          return uid("u");
        }
      })(),
      name: name,
      color: color
    };
  }

  function parseRoomParam() {
    var raw = window.location.hash.replace(/^#/, "");
    var q = raw.split("?")[1] || "";
    var out = "";
    q.split("&").forEach(function (pair) {
      var bits = pair.split("=");
      if (decodeURIComponent(bits[0] || "") === "room") out = decodeURIComponent(bits[1] || "");
    });
    if (!out) {
      try {
        var search = new URLSearchParams(window.location.search || "");
        out = search.get("room") || "";
      } catch (error) { /* ignore */ }
    }
    return out;
  }

  function roomCode(pid) {
    var fromUrl = parseRoomParam();
    if (fromUrl) {
      try { window.localStorage.setItem("yt_room_" + pid, fromUrl); } catch (error) { /* ignore */ }
      return fromUrl.toUpperCase().slice(0, 24);
    }
    var saved = "";
    try { saved = window.localStorage.getItem("yt_room_" + pid) || ""; } catch (error) { /* ignore */ }
    if (!saved) {
      saved = (Math.random().toString(36).slice(2, 10) || "room").toUpperCase();
      try { window.localStorage.setItem("yt_room_" + pid, saved); } catch (error) { /* ignore */ }
    }
    return saved;
  }

  function emit(kind, payload) {
    if (typeof handlers[kind] === "function") {
      try { handlers[kind](payload); } catch (error) { /* a UI handler must not break sync */ }
    }
  }

  function setStatus(next, note) {
    if (ctx.status === next && !note) return;
    ctx.status = next;
    emit("status", { status: ctx.status, relay: ctx.relay, peers: peerList().length, code: ctx.code, note: note || "" });
  }

  function peerList() {
    var now = Date.now();
    return Object.keys(ctx.peers).map(function (id) { return ctx.peers[id]; })
      .filter(function (peer) { return peer && now - peer.last < PEER_TTL_MS; })
      .sort(function (a, b) { return a.joined - b.joined; });
  }

  function presence() {
    var list = peerList();
    emit("presence", {
      self: { id: ctx.self.id, name: ctx.self.name, color: ctx.self.color },
      peers: list,
      status: ctx.status,
      relay: ctx.relay,
      code: ctx.code
    });
  }

  function touchPeer(data, peerId) {
    if (!data || !data.from || data.from === ctx.self.id) return;
    var prev = ctx.peers[data.from];
    ctx.peers[data.from] = {
      id: data.from,
      peerId: peerId || (prev && prev.peerId) || "",
      name: (data.profile && data.profile.name) || (prev && prev.name) || "协作者",
      color: (data.profile && data.profile.color) || (prev && prev.color) || COLORS[hash(data.from) % COLORS.length],
      last: Date.now(),
      joined: prev ? prev.joined : Date.now(),
      board: data.board != null ? data.board : (prev ? prev.board : null),
      boardName: data.boardName || (prev && prev.boardName) || "",
      cursor: prev ? prev.cursor : null,
      cursorAt: prev ? prev.cursorAt : 0
    };
    presence();
  }

  function clean() {
    var now = Date.now();
    var changed = false;
    Object.keys(ctx.peers).forEach(function (id) {
      if (now - ctx.peers[id].last >= PEER_TTL_MS) {
        delete ctx.peers[id];
        changed = true;
      }
    });
    if (changed) {
      presence();
      if (!peerList().length) setStatus(ctx.relay === "connected" ? "waiting" : "local");
    }
  }

  function pack(kind, payload) {
    ctx.seq += 1;
    var data = {
      v: 1,
      id: ctx.self.id + "-" + ctx.seq,
      kind: kind,
      from: ctx.self.id,
      profile: { name: ctx.self.name, color: ctx.self.color },
      ts: Date.now()
    };
    if (payload) {
      Object.keys(payload).forEach(function (key) { data[key] = payload[key]; });
    }
    return data;
  }

  function alreadySeen(data) {
    if (!data || !data.id) return false;
    if (ctx.seen[data.id]) return true;
    ctx.seen[data.id] = Date.now();
    var keys = Object.keys(ctx.seen);
    if (keys.length > 400) {
      keys.sort(function (a, b) { return ctx.seen[a] - ctx.seen[b]; });
      keys.slice(0, 200).forEach(function (key) { delete ctx.seen[key]; });
    }
    return false;
  }

  function directSend(data, target) {
    if (ctx.msg) {
      try {
        var result = ctx.msg.send(data, target ? { target: target } : undefined);
        if (result && result.catch) result.catch(function () { /* peer may have gone */ });
      } catch (error) { /* relay may be down; the local channel still works */ }
    }
    if (ctx.channel) {
      try { ctx.channel.postMessage(data); } catch (error) { /* ignore */ }
    }
    if (mqttReady && mqttClient) {
      publishChain = publishChain.then(function () {
        return encodeMessage(data).then(function (packed) {
          mqttClient.publish(mqttTopic, packed, { qos: 0 });
        });
      }).catch(function () { /* broker may be between reconnects */ });
    }
  }

  function send(kind, payload, target) {
    directSend(pack(kind, payload), target ? (ctx.peers[target] && ctx.peers[target].peerId) || target : null);
  }

  function receive(data, peerId) {
    if (!data || data.v !== 1 || !data.kind) return;
    ctx.receivedKinds = ctx.receivedKinds || {};
    ctx.receivedKinds[data.kind] = (ctx.receivedKinds[data.kind] || 0) + 1;
    if (data.from === ctx.self.id) return;
    if (alreadySeen(data)) return;
    if (data.kind === "hello") {
      touchPeer(data, peerId);
      if (!ctx.helloDone[data.from]) {
        ctx.helloDone[data.from] = true;
        send("hello", { board: ctx.board, boardName: ctx.boardName }, data.from);
      }
      /* A new peer wants the current small state right away. */
      if (handlers.state && ctx.lastSnapshot) send("state", ctx.lastSnapshot, data.from);
      presence();
      return;
    }
    touchPeer(data, peerId);
    if (data.kind === "bye") {
      delete ctx.peers[data.from];
      presence();
      return;
    }
    if (data.kind === "state") {
      if (data.snapshot && Number(data.snapshot.rev || 0) >= Number(ctx.lastStateAt || 0)) {
        ctx.lastStateAt = Number(data.snapshot.rev || 0);
        emit("state", data.snapshot);
        if (!ctx.lastSnapshot) ctx.lastSnapshot = data.snapshot;
      }
      return;
    }
    if (data.kind === "state.ask") {
      if (ctx.lastSnapshot) send("state", ctx.lastSnapshot, data.from);
      return;
    }
    if (data.kind === "op") {
      emit("op", { op: data.op, from: data.from, name: data.profile && data.profile.name, color: data.profile && data.profile.color });
      return;
    }
    if (data.kind === "cursor") {
      ctx.cursorsReceived = (ctx.cursorsReceived || 0) + 1;
      var peer = ctx.peers[data.from];
      if (peer) {
        peer.cursor = data.cursor || null;
        peer.cursorAt = Date.now();
        emit("cursor", { peer: peer, cursor: data.cursor || null });
      }
      return;
    }
    if (data.kind === "design.start") {
      emit("transfer", { direction: "in", state: "start", name: data.name || "设计稿" });
      return;
    }
    if (data.kind === "design.done") {
      emit("transfer", { direction: "in", state: "done", name: "设计稿" });
      return;
    }
    if (data.kind === "design.ask") {
      emit("designAsk", { from: data.from, designId: data.designId });
      return;
    }
    if (data.kind === "design.have") {
      emit("designHave", { from: data.from, designId: data.designId });
      return;
    }
    if (data.kind === "design.want") {
      requestDesign(data.designId, data.from);
      return;
    }
  }

  async function compress(text) {
    var bytes = new TextEncoder().encode(text);
    if (!window.CompressionStream) return { bytes: bytes, gzip: false };
    try {
      var stream = new Blob([bytes]).stream().pipeThrough(new window.CompressionStream("gzip"));
      var out = await new Response(stream).arrayBuffer();
      return { bytes: new Uint8Array(out), gzip: true };
    } catch (error) {
      return { bytes: bytes, gzip: false };
    }
  }

  async function decompress(bytes, gzip) {
    if (!gzip) return new TextDecoder().decode(bytes);
    var stream = new Blob([bytes]).stream().pipeThrough(new window.DecompressionStream("gzip"));
    var out = await new Response(stream).arrayBuffer();
    return new TextDecoder().decode(out);
  }

  async function sendDesign(design, target) {
    if (!design) return;
    var json = JSON.stringify(design);
    if (json.length > MAX_DESIGN_BYTES) {
      emit("toast", { text: "设计稿超过 72MB，未通过协作传输；对方仍能看到评论和目录" });
      return;
    }
    emit("transfer", { direction: "out", state: "start", name: design.fileName || "设计稿" });
    var packed = await compress(json);
    var meta = { designId: design.id, name: design.fileName || design.name || "设计稿", gzip: packed.gzip ? 1 : 0 };
    var targetPeerId = target ? (ctx.peers[target] && ctx.peers[target].peerId) || "" : "";
    send("design.start", { designId: design.id, name: meta.name }, target);
    var sent = false;
    if (ctx.blob && (!mqttReady || targetPeerId) && (!target || targetPeerId)) {
      try {
        await ctx.blob.send(packed.bytes, {
          target: targetPeerId || undefined,
          metadata: meta,
          onProgress: function (pct) {
            emit("transfer", { direction: "out", state: "progress", name: meta.name, pct: pct });
          }
        });
        sent = true;
      } catch (error) {
        /* fall through to the same-browser channel when it exists */
      }
    }
    if (ctx.channel) {
      try {
        ctx.channel.postMessage({ kind: "design.bytes", ...meta, bytes: packed.bytes, from: ctx.self.id });
        sent = true;
      } catch (error) {
        /* the design may be too large for this browser's channel */
      }
    }
    if (mqttReady) {
      try {
        if (await mqttSendBlob(packed.bytes, meta, target)) sent = true;
      } catch (error) { /* broker went away */ }
    }
    if (!sent) {
      emit("toast", { text: "设计稿发送失败，请确认双方都在线" });
      return;
    }
    emit("transfer", { direction: "out", state: "done", name: meta.name });
    send("design.done", { designId: design.id }, target);
  }

  async function receiveBlob(payload, metadata, peerId) {
    try {
      var meta = metadata || payload.meta || {};
      var bytes = payload.bytes || payload;
      if (bytes && bytes.data) bytes = bytes.data;
      if (bytes instanceof Blob) bytes = new Uint8Array(await bytes.arrayBuffer());
      if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
      emit("transfer", { direction: "in", state: "start", name: meta.name || "设计稿" });
      var text = await decompress(bytes, Boolean(meta.gzip));
      var design = JSON.parse(text);
      if (design && design.id) {
        delete ctx.requested[design.id];
        emit("design", { design: design, from: peerId });
        emit("transfer", { direction: "in", state: "done", name: meta.name || design.fileName || "设计稿" });
      }
    } catch (error) {
      emit("toast", { text: "收到设计稿但无法解开，请让对方重新分享" });
    }
  }

  function requestDesign(designId, target) {
    if (!designId || ctx.requested[designId]) return;
    ctx.requested[designId] = Date.now();
    send("design.ask", { designId: designId }, target || null);
    window.setTimeout(function () {
      if (!ctx.requested[designId]) return;
      delete ctx.requested[designId];
    }, 30000);
  }

  function connectMqtt() {
    if (!window.WebSocket || !ctx.joined) return;
    var topicRoot = "yuntu/v1/" + hash(ctx.pid + "|" + ctx.code).toString(36) + "/" + ctx.code.toLowerCase();
    mqttTopic = topicRoot + "/m";
    mqttBlobTopic = topicRoot + "/b";
    var token = (mqttTryToken += 1);
    mqttReady = false;
    var clients = [];
    var settled = false;
    var failed = 0;
    function cleanup() {
      clients.forEach(function (client) {
        if (client !== mqttClient) {
          try { client.end(true); } catch (error) { /* ignore */ }
        }
      });
    }
    function retry() {
      if (token !== mqttTryToken || !ctx.joined) return;
      if (mqttClient) {
        try { mqttClient.end(true); } catch (error) { /* ignore */ }
      }
      mqttClient = null;
      mqttReady = false;
      if (ctx.relay === "connected") ctx.relay = "connecting";
      setStatus("connecting", "正在重新连接协作中转…");
      window.clearTimeout(mqttRetryTimer);
      mqttRetryTimer = window.setTimeout(connectMqtt, 3500);
    }
    function fail() {
      if (settled) return;
      settled = true;
      cleanup();
      if (!ctx.joined) return;
      ctx.relay = peerList().length ? "connected" : "error";
      setStatus(peerList().length ? "online" : "local", "公网中转暂时连不上，同浏览器标签仍可同步");
      window.clearTimeout(mqttRetryTimer);
      mqttRetryTimer = window.setTimeout(connectMqtt, 5000);
    }
    MQTT_BROKERS.forEach(function (broker) {
      var client;
      try {
        client = mqtt.connect(broker, {
          clientId: "yuntu-" + ctx.self.id + "-" + Math.random().toString(16).slice(2, 7),
          clean: true,
          connectTimeout: 6500,
          reconnectPeriod: 0,
          keepalive: 30,
          protocolVersion: 4
        });
      } catch (error) {
        failed += 1;
        if (failed >= MQTT_BROKERS.length) fail();
        return;
      }
      clients.push(client);
      client.on("connect", function () {
        if (settled || token !== mqttTryToken) {
          try { client.end(true); } catch (error) { /* ignore */ }
          return;
        }
        settled = true;
        mqttClient = client;
        mqttReady = true;
        cleanup();
        client.subscribe([mqttTopic, mqttBlobTopic], { qos: 0 }, function (error) {
          if (error) return;
          ctx.relay = "connected";
          setStatus(peerList().length ? "online" : "waiting");
          send("hello", { board: ctx.board, boardName: ctx.boardName });
          send("state.ask", {});
        });
      });
      client.on("message", function (topic, payload) {
        var text = payload.toString();
        if (topic === mqttTopic) {
          decodeMessage(text).then(function (data) {
            if (data) receive(data, null);
          }).catch(function () { /* ignore malformed or other-room traffic */ });
          return;
        }
        if (topic === mqttBlobTopic) handleMqttChunk(text);
      });
      client.on("error", function () {
        failed += 1;
        try { client.end(true); } catch (error) { /* ignore */ }
        if (!settled && failed >= MQTT_BROKERS.length) fail();
      });
      client.on("close", function () {
        if (settled && client === mqttClient && ctx.joined) {
          mqttReady = false;
          retry();
        }
      });
    });
    window.clearTimeout(mqttRaceTimer);
    mqttRaceTimer = window.setTimeout(function () {
      if (!settled) fail();
    }, 9000);
  }

  async function handleMqttChunk(text) {
    var chunk;
    try { chunk = await decodeMessage(text); } catch (error) { return; }
    if (!chunk || chunk.kind !== "blob") return;
    if (chunk.from === ctx.self.id) return;
    if (chunk.target && chunk.target !== ctx.self.id) return;
    var entry = incomingBlobs[chunk.xid];
    if (!entry) {
      entry = incomingBlobs[chunk.xid] = {
        total: chunk.total,
        parts: new Array(chunk.total),
        got: 0,
        name: chunk.name,
        designId: chunk.designId,
        gzip: Boolean(chunk.gzip),
        from: chunk.from
      };
      emit("transfer", { direction: "in", state: "start", name: chunk.name || "设计稿" });
    }
    if (entry.parts[chunk.seq]) return;
    entry.parts[chunk.seq] = base64ToBytes(chunk.data);
    entry.got += 1;
    if (entry.got < entry.total) return;
    delete incomingBlobs[chunk.xid];
    var length = entry.parts.reduce(function (sum, part) { return sum + part.length; }, 0);
    var all = new Uint8Array(length);
    var offset = 0;
    entry.parts.forEach(function (part) { all.set(part, offset); offset += part.length; });
    receiveBlob({ bytes: all }, { designId: entry.designId, name: entry.name, gzip: entry.gzip ? 1 : 0 }, entry.from);
  }

  async function mqttSendBlob(bytes, meta, target) {
    if (!mqttReady || !mqttClient) return false;
    var xid = ctx.self.id + "-" + meta.designId + "-" + Date.now();
    var size = 100000;
    var total = Math.max(1, Math.ceil(bytes.length / size));
    for (var seq = 0; seq < total; seq += 1) {
      var part = bytes.subarray(seq * size, Math.min(bytes.length, (seq + 1) * size));
      var chunk = {
        kind: "blob",
        v: 1,
        xid: xid,
        from: ctx.self.id,
        target: target || null,
        designId: meta.designId,
        name: meta.name,
        gzip: meta.gzip,
        seq: seq,
        total: total,
        data: bytesToBase64(part)
      };
      var packed = await encodeMessage(chunk);
      mqttClient.publish(mqttBlobTopic, packed, { qos: 0 });
      if (seq % 8 === 0) {
        emit("transfer", { direction: "out", state: "progress", name: meta.name, pct: Math.round(((seq + 1) / total) * 100) });
      }
    }
    return true;
  }

  function connectRemote() {
    if (!window.RTCPeerConnection) {
      ctx.relay = "local";
      setStatus("local", "此浏览器不支持 WebRTC，仅同浏览器标签同步");
      return;
    }
    var roomName = ("yuntu-" + ctx.pid + "-" + ctx.code).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 48) || "yuntu-room";
    try {
      ctx.room = joinRoom({
        appId: APP_ID,
        rtcConfig: {
          iceServers: [
            { urls: "stun:stun.l.google.com:19302" },
            { urls: "stun:stun1.l.google.com:19302" }
          ]
        },
        relayConfig: { warnOnRelayFailure: false }
      }, roomName);

      ctx.msg = ctx.room.makeAction("msg");
      ctx.blob = ctx.room.makeAction("blob");
      ctx.msg.onMessage(function (data, info) {
        receive(data, info && (info.peerId || info.userId));
      });
      ctx.blob.onMessage(function (data, info) {
        receiveBlob({ bytes: data }, info && info.metadata, info && (info.peerId || info.userId));
      });
      if (ctx.blob.onReceiveProgress) {
        ctx.blob.onReceiveProgress(function (pct, info) {
          emit("transfer", { direction: "in", state: "progress", name: (info && info.metadata && info.metadata.name) || "设计稿", pct: pct });
        });
      }
      ctx.room.onPeerJoin(function (info) {
        send("hello", { board: ctx.board, boardName: ctx.boardName }, info.peerId);
        send("state.ask", {}, info.peerId);
        ctx.relay = "connected";
        setStatus(peerList().length ? "online" : "waiting");
      });
      ctx.room.onPeerLeave(function (info) {
        Object.keys(ctx.peers).forEach(function (id) {
          var peer = ctx.peers[id];
          if (peer.peerId === info.peerId) delete ctx.peers[id];
        });
        presence();
        if (!peerList().length) setStatus(ctx.relay === "connected" ? "waiting" : "local");
      });
      if (ctx.room.onError) {
        ctx.room.onError(function (error) {
          if (mqttReady) return;
          setStatus(peerList().length ? "online" : "connecting", (error && error.message) || "正在通过中转连接…");
        });
      }
      if (ctx.room.ready && ctx.room.ready.then) {
        ctx.room.ready.then(function () {
          if (!mqttReady) {
            ctx.relay = "connected";
            setStatus(peerList().length ? "online" : "waiting");
          }
          send("hello", { board: ctx.board, boardName: ctx.boardName });
          send("state.ask", {});
        }).catch(function () {
          if (mqttReady) return;
          ctx.relay = "slow";
          setStatus(peerList().length ? "online" : "connecting", "正在通过中转连接…");
        });
      }
      window.setTimeout(function () {
        if (!ctx.joined || mqttReady) return;
        if (ctx.relay === "connecting") {
          ctx.relay = "slow";
          setStatus(peerList().length ? "online" : "waiting", "正在等待对方加入");
        }
      }, 6000);
    } catch (error) {
      ctx.relay = "connecting";
      setStatus("connecting", "正在通过中转连接…");
    }
  }

  var Collab = {
    join: function (pid, nextHandlers) {
      if (!pid) return;
      Object.keys(nextHandlers || {}).forEach(function (key) {
        if (key in handlers) handlers[key] = nextHandlers[key];
      });
      if (ctx.joined && ctx.pid === pid) {
        presence();
        return;
      }
      Collab.leave();
      ctx.pid = pid;
      ctx.code = roomCode(pid);
      ctx.self = makeSelf();
      ctx.peers = {};
      ctx.seen = {};
      ctx.helloDone = {};
      ctx.requested = {};
      ctx.lastSnapshot = null;
      ctx.lastStateAt = 0;
      ctx.relay = "connecting";
      ctx.joined = true;
      ctx.cursorsSent = 0;
      ctx.cursorsReceived = 0;
      ctx.receivedKinds = {};
      incomingBlobs = {};
      mqttReady = false;
      mqttClient = null;
      mqttBrokerIndex = 0;
      mqttKey = null;
      mqttKeyTried = false;
      setStatus("connecting");

      try {
        ctx.channel = new BroadcastChannel("yuntu-collab-" + pid + "-" + ctx.code);
        ctx.channel.onmessage = function (event) {
          var data = event.data;
          if (data && data.kind === "design.bytes") {
            receiveBlob({ bytes: data.bytes }, { designId: data.designId, name: data.name, gzip: data.gzip }, data.from);
          } else {
            receive(data, null);
          }
        };
      } catch (error) {
        ctx.channel = null;
      }

      connectRemote();
      connectMqtt();
      send("hello", { board: ctx.board, boardName: ctx.boardName });
      send("state.ask", {});
      ctx.heartbeat = window.setInterval(function () {
        send("hello", { board: ctx.board, boardName: ctx.boardName });
      }, HEARTBEAT_MS);
      ctx.prune = window.setInterval(clean, 4000);
      presence();
    },

    leave: function () {
      if (!ctx.joined) return;
      send("bye", {});
      mqttTryToken += 1;
      window.clearTimeout(mqttRaceTimer);
      window.clearTimeout(mqttRetryTimer);
      if (mqttClient) {
        try { mqttClient.end(true); } catch (error) { /* ignore */ }
      }
      mqttClient = null;
      mqttReady = false;
      incomingBlobs = {};
      if (ctx.room) {
        try { ctx.room.leave(); } catch (error) { /* ignore */ }
      }
      if (ctx.channel) {
        try { ctx.channel.close(); } catch (error) { /* ignore */ }
      }
      if (ctx.heartbeat) window.clearInterval(ctx.heartbeat);
      if (ctx.prune) window.clearInterval(ctx.prune);
      ctx.room = null;
      ctx.msg = null;
      ctx.blob = null;
      ctx.channel = null;
      ctx.joined = false;
      ctx.peers = {};
      ctx.status = "idle";
    },

    setBoard: function (index, name) {
      ctx.board = index;
      ctx.boardName = name || "";
      if (ctx.joined) send("hello", { board: index, boardName: name || "" });
    },

    setName: function (name) {
      var clean = String(name || "").trim().slice(0, 16);
      if (!clean) return;
      ctx.self.name = clean;
      ctx.self.color = COLORS[hash(clean) % COLORS.length];
      try { window.localStorage.setItem(nameKey(), clean); } catch (error) { /* ignore */ }
      send("hello", { board: ctx.board, boardName: ctx.boardName });
      presence();
    },

    publishOp: function (op) {
      if (!ctx.joined || !op) return;
      send("op", { op: op });
    },

    publishState: function (snapshot) {
      if (!ctx.joined || !snapshot) return;
      ctx.lastSnapshot = snapshot;
      ctx.lastStateAt = Number(snapshot.rev || Date.now());
      send("state", { snapshot: snapshot });
    },

    publishCursor: function (cursor) {
      if (!ctx.joined) return;
      ctx.cursorsSent = (ctx.cursorsSent || 0) + 1;
      send("cursor", { cursor: cursor });
    },

    requestDesign: function (designId) {
      if (!ctx.joined) return;
      requestDesign(designId, null);
    },

    announceDesign: function (design) {
      if (!ctx.joined || !design) return;
      send("design.have", { designId: design.id });
    },

    offerDesign: function (designId) {
      if (!ctx.joined) return;
      var design = handlers.designGet ? handlers.designGet(designId) : null;
      if (design) sendDesign(design);
    },

    sendDesignTo: function (designId, target) {
      if (!ctx.joined) return;
      var design = handlers.designGet ? handlers.designGet(designId) : null;
      if (design) sendDesign(design, target);
    },

    shareUrl: function (pid) {
      var base = window.location.href.split("#")[0];
      return base + "#/item/project/stage?pid=" + encodeURIComponent(pid || ctx.pid) +
        "&room=" + encodeURIComponent(ctx.code || roomCode(pid));
    },

    info: function () {
      return {
        code: ctx.code,
        pid: ctx.pid,
        status: ctx.status,
        relay: ctx.relay,
        self: ctx.self,
        peers: peerList(),
        cursorsSent: ctx.cursorsSent || 0,
        cursorsReceived: ctx.cursorsReceived || 0,
        receivedKinds: ctx.receivedKinds || {}
      };
    },

    setStatusHandler: function (fn) { handlers.status = fn; },
    on: function (name, fn) { if (name in handlers) handlers[name] = fn; },
    leaveNow: function () { Collab.leave(); }
  };

  ctx.helloDone = {};
  window.Collab = Collab;
})();

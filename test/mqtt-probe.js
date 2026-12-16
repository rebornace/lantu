const mqtt = require("mqtt");
const url = process.argv[2] || "wss://broker.emqx.io:8084/mqtt";
const topic = "yuntu-test/" + Date.now();
const client = mqtt.connect(url, { clientId: "yt-" + Math.random().toString(16).slice(2), connectTimeout: 8000, reconnectPeriod: 0 });
const timer = setTimeout(() => { console.log("TIMEOUT", url); process.exit(1); }, 15000);
client.on("connect", () => {
  client.subscribe(topic, (err) => {
    if (err) { console.log("SUBERR", err.message); process.exit(1); }
    client.publish(topic, "hello");
  });
});
client.on("message", (t, msg) => {
  console.log("GOT", t, msg.toString());
  clearTimeout(timer);
  client.end(true, () => process.exit(0));
});
client.on("error", (err) => { console.log("ERROR", err.message); clearTimeout(timer); process.exit(1); });

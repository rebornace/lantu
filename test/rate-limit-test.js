/* Unit checks for the in-process write limiter used by the server. */
const assert = require("assert");
const { createRateLimiter } = require("../server/build/services/rate-limit.js");

const limiter = createRateLimiter();

assert.strictEqual(limiter.hit("1.1.1.1", "GET", "/api/projects").ok, true, "reads are never limited");

for (let i = 0; i < 20; i += 1) {
  assert.strictEqual(limiter.hit("1.1.1.1", "POST", "/api/auth/login").ok, true, "first 20 auth attempts pass");
}
const blockedAuth = limiter.hit("1.1.1.1", "POST", "/api/auth/login");
assert.strictEqual(blockedAuth.ok, false, "21st auth attempt is blocked");
assert.ok(blockedAuth.retry > 0, "blocked response carries a retry hint");
assert.strictEqual(limiter.hit("2.2.2.2", "POST", "/api/auth/login").ok, true, "another IP has its own bucket");

for (let i = 0; i < 60; i += 1) {
  assert.strictEqual(limiter.hit("1.1.1.1", "POST", "/api/projects/demo/comments").ok, true, "60 comments pass");
}
assert.strictEqual(limiter.hit("1.1.1.1", "POST", "/api/projects/demo/comments").ok, false, "61st comment is blocked");

for (let i = 0; i < 30; i += 1) limiter.hit("3.3.3.3", "POST", "/api/projects/demo/files");
assert.strictEqual(limiter.hit("3.3.3.3", "POST", "/api/projects/demo/files").ok, false, "uploads have their own limit");

for (let i = 0; i < 60; i += 1) {
  assert.strictEqual(limiter.hit("4.4.4.4", "POST", "/api/v1/projects/demo/designs/home/verify").ok, true, "60 screenshot comparisons pass");
}
assert.strictEqual(limiter.hit("4.4.4.4", "POST", "/api/v1/projects/demo/designs/home/verify").ok, false, "61st screenshot comparison is blocked");

for (let i = 0; i < 120; i += 1) {
  assert.strictEqual(limiter.hit("5.5.5.5", "GET", "/api/v1/projects/demo/designs/home/render").ok, true, "120 board renders pass");
}
assert.strictEqual(limiter.hit("5.5.5.5", "GET", "/api/v1/projects/demo/designs/home/render").ok, false, "121st board render is blocked");

console.log("ok   - reads are not limited");
console.log("ok   - auth bucket blocks after 20 writes");
console.log("ok   - buckets are isolated by IP and route");
console.log("ok   - comment and upload limits apply");
console.log("ok   - screenshot comparison and board render have their own limits");

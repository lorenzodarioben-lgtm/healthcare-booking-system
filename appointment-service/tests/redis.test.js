const assert = require("node:assert/strict");
const test = require("node:test");
const { createCache, createRateLimiter, createRedisGateway, createSessionStore } = require("../src/integrations/redis");

test("disabled Redis fails open for cache and rate-limit operations", async () => {
  const gateway = createRedisGateway({ enabled: false });
  const cache = createCache(gateway);
  const cached = await cache.remember("doctors", async () => ["safe fallback"]);
  assert.equal(cached.state, "MISS");
  assert.deepEqual(cached.value, ["safe fallback"]);
  const limiter = createRateLimiter(gateway, { enabled: false, maxRequests: 1, windowSeconds: 60 });
  let called = false; await limiter.middleware("test")({ ip: "127.0.0.1" }, {}, () => { called = true; }); assert.equal(called, true);
});

test("session storage fails closed when configured Redis cannot be reached", async () => {
  const gateway = { status: () => ({ enabled: true, connected: false }), set: async () => { throw new Error("offline"); }, get: async () => { throw new Error("offline"); }, remove: async () => { throw new Error("offline"); } };
  const sessions = createSessionStore(gateway);
  await assert.rejects(() => sessions.create("session", {}), { code: "SESSION_UNAVAILABLE" });
});

test("session storage honours sessionTtlSeconds from runtime config and sanitises gateway errors", async () => {
  const setCalls = [];
  const gateway = { status: () => ({ enabled: true, connected: true }), set: async (key, val, ttl) => { setCalls.push({ key, ttl }); }, get: async () => null, remove: async () => {} };
  const sessions = createSessionStore(gateway, { enabled: true, url: "redis://redis:6379", sessionTtlSeconds: 900 });
  await sessions.create("abc", { sub: "a@example.test" });
  assert.equal(sessions.status().ttlSeconds, 900);
  assert.equal(setCalls[0].ttl, 900);

  const failingGateway = createRedisGateway({ enabled: true, url: "redis://:supersecret@broker:6379" }, () => ({
    isOpen: false,
    on: () => {},
    connect: async () => { throw Object.assign(new Error("connect ECONNREFUSED redis://:supersecret@broker:6379"), { code: "ECONNREFUSED" }); }
  }));
  await assert.rejects(() => failingGateway.get("k"));
  assert.equal(failingGateway.status().lastError, "unreachable");
  assert.equal(JSON.stringify(failingGateway.status()).includes("supersecret"), false);
});

test("a Redis that never answers is given up on instead of holding the request", async () => {
  const never = () => new Promise(() => {});
  const gateway = createRedisGateway({ enabled: true, url: "redis://redis:6379" }, () => ({ isOpen: false, isReady: false, on: () => {}, connect: never }));
  const started = Date.now();
  await assert.rejects(() => gateway.get("k"));
  await assert.rejects(() => gateway.get("k"));
  assert.ok(Date.now() - started < 2500);
  const cache = createCache(gateway);
  assert.deepEqual(await cache.remember("doctors", async () => ["from the database"]), { value: ["from the database"], state: "BYPASS" });
});

test("a rate-limit counter left without an expiry is given one", async () => {
  const expiries = [];
  const gateway = createRedisGateway({ enabled: true, url: "redis://redis:6379" }, () => ({ isOpen: true, isReady: true, on: () => {}, incr: async () => 31, ttl: async () => -1, expire: async (key, seconds) => expiries.push([key, seconds]) }));
  assert.equal(await gateway.increment("healthcare:rate:login:1", 60), 31);
  assert.deepEqual(expiries, [["healthcare:rate:login:1", 60]]);
});

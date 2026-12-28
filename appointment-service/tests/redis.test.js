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

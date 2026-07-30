const assert = require("node:assert/strict");
const test = require("node:test");
const { registrationRequestSchema } = require("../src/http/schemas");
const { createRateLimiter } = require("../src/integrations/redis");

const registration = (password) => registrationRequestSchema.safeParse({ fullName: "Avery Quinn", email: "avery@example.test", password });

test("registration rejects common and repeated passwords while retaining passphrase support", () => {
  assert.equal(registration("password-with-padding").success, false);
  assert.equal(registration("aaaaaa-strong-looking").success, false);
  assert.equal(registration("correct-horse-battery-staple").success, true);
});

test("registration uses a separate abuse-control bucket", async () => {
  const keys = [];
  const limiter = createRateLimiter({ status: () => ({ enabled: true }), increment: async (key) => { keys.push(key); return 1; } }, { enabled: true, maxRequests: 3, windowSeconds: 60 });
  let nextCalled = false;
  await limiter.middleware("registration")({ ip: "203.0.113.10" }, { set: () => {} }, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(keys[0], "healthcare:rate:registration:203.0.113.10");
});

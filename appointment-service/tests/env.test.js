const assert = require("node:assert/strict");
const test = require("node:test");
const { ConfigurationError, readRuntimeConfig } = require("../src/config/env");

test("environment configuration applies safe development defaults", () => {
  const config = readRuntimeConfig({ NODE_ENV: "development" });
  assert.equal(config.port, 3000);
  assert.equal(config.database.host, "localhost");
  assert.equal(config.corsOrigin, "http://localhost:30080");
  assert.equal(config.trustProxy, false);
});

test("environment configuration fails clearly for unsafe production database credentials", () => {
  assert.throws(
    () => readRuntimeConfig({ NODE_ENV: "production", DB_PASSWORD: "replace-with-postgres-password" }),
    (error) => error instanceof ConfigurationError && /DB_PASSWORD/.test(error.message)
  );
});

test("idempotency retention defaults on and stays inside a bounded window", () => {
  const defaults = readRuntimeConfig({ NODE_ENV: "development" });
  assert.deepEqual(defaults.idempotency, { enabled: true, ttlSeconds: 86400 });
  assert.equal(readRuntimeConfig({ NODE_ENV: "development", IDEMPOTENCY_TTL_SECONDS: "600" }).idempotency.ttlSeconds, 600);
  assert.equal(readRuntimeConfig({ NODE_ENV: "development", IDEMPOTENCY_ENABLED: "false" }).idempotency.enabled, false);
  for (const ttl of ["30", "172800", "not-a-number"]) {
    assert.throws(() => readRuntimeConfig({ NODE_ENV: "development", IDEMPOTENCY_TTL_SECONDS: ttl }), (error) => error instanceof ConfigurationError && /IDEMPOTENCY_TTL_SECONDS/.test(error.message));
  }
});

test("environment configuration accepts production credentials and normalises ports", () => {
  const config = readRuntimeConfig({ NODE_ENV: "production", DB_PASSWORD: "a-secure-production-password", JWT_SECRET: "a-long-enough-jwt-secret-for-a-production-environment", PORT: "3100", DB_PORT: "5433" });
  assert.equal(config.port, 3100);
  assert.equal(config.database.port, 5433);
});

test("environment configuration rejects placeholder secrets and reads booleans literally", () => {
  assert.throws(
    () => readRuntimeConfig({ JWT_SECRET: "replace-with-a-long-random-jwt-secret" }),
    (error) => error instanceof ConfigurationError && /JWT_SECRET/.test(error.message)
  );
  assert.equal(readRuntimeConfig({ REDIS_ENABLED: "false" }).redis.enabled, false);
  assert.equal(readRuntimeConfig({ REDIS_ENABLED: "true" }).redis.enabled, true);
  // A plain truthiness check would read "0" or "no" as enabled.
  assert.throws(() => readRuntimeConfig({ RATE_LIMIT_ENABLED: "0" }), ConfigurationError);
});

const assert = require("node:assert/strict");
const test = require("node:test");
const { createAuthService } = require("../src/application/auth-service");

const auth = createAuthService({ enabled: true, jwtSecret: "test-only-secret-that-is-long-enough-for-jwt", jwtTtl: "1h", demoAdminEmail: "admin@example.test", demoAdminPasswordHash: "$2a$10$C/4Z5v6MCEYXJdym6ztkZOYLAgBq5X0e/Hby1jFS7UbpA8xCUf3W2" });

test("auth service verifies bcrypt passwords and issues signed JWTs", async () => {
  const result = await auth.login({ email: "admin@example.test", password: "correct-horse-battery-staple" });
  assert.equal(result.tokenType, "Bearer");
  const claims = auth.verify(result.token);
  assert.equal(claims.sub, "admin@example.test");
  assert.equal(claims.role, "admin");
});

test("auth service rejects invalid passwords and modified JWTs", async () => {
  await assert.rejects(() => auth.login({ email: "admin@example.test", password: "not-the-password" }), { code: "INVALID_CREDENTIALS" });
  assert.throws(() => auth.verify("invalid.token.value"), { code: "UNAUTHORIZED" });
});

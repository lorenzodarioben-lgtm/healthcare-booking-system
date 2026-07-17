const assert = require("node:assert/strict");
const test = require("node:test");
const { createAuthService } = require("../src/application/auth-service");

const users = [];
const patients = [];
const repositories = { users: { findByEmail: async (email) => users.find((user) => user.email === email) || null, create: async (user) => { const saved = { id: users.length + 1, ...user }; users.push(saved); return saved; } }, patients: { create: async (patient) => { const saved = { id: patients.length + 1, ...patient }; patients.push(saved); return saved; } } };
const auth = createAuthService({ enabled: true, jwtSecret: "test-only-secret-that-is-long-enough-for-jwt", jwtTtl: "1h" }, repositories);

test("auth service persists a patient account with a bcrypt password and signed JWT", async () => {
  const registration = await auth.registerPatient({ fullName: "Avery Quinn", email: "avery@example.test", password: "correct-horse-battery-staple" });
  assert.equal(registration.user.role, "patient");
  assert.notEqual(users[0].passwordHash, "correct-horse-battery-staple");
  const result = await auth.login({ email: "avery@example.test", password: "correct-horse-battery-staple" });
  assert.equal(result.tokenType, "Bearer");
  const claims = await auth.verify(result.token);
  assert.equal(claims.sub, "avery@example.test");
  assert.equal(claims.role, "patient");
});

test("auth service rejects invalid passwords and modified JWTs", async () => {
  await assert.rejects(() => auth.login({ email: "avery@example.test", password: "not-the-password" }), { code: "INVALID_CREDENTIALS" });
  await assert.rejects(() => auth.verify("invalid.token.value"), { code: "UNAUTHORIZED" });
});

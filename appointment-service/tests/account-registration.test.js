const assert = require("node:assert/strict");
const test = require("node:test");
const { createAuthService } = require("../src/application/auth-service");

test("registration delegates to an atomic account repository when it is available", async () => {
  let received;
  const auth = createAuthService(
    { enabled: true, jwtSecret: "atomic-registration-secret-that-is-long-enough", jwtTtl: "1h" },
    {
      users: { findByEmail: async () => { throw new Error("atomic path must not pre-check outside its transaction"); } },
      patients: {},
      accounts: { registerPatient: async (values) => { received = values; return { id: 4, email: values.email, role: "patient", patientId: 9 }; } }
    },
    { create: async () => {}, isActive: async () => true, revoke: async () => {}, status: () => ({ enabled: false }) }
  );
  const registration = await auth.registerPatient({ fullName: "Avery Quinn", email: "AVERY@EXAMPLE.TEST", password: "correct-horse-battery-staple", phone: "+61 400 000 001", dateOfBirth: "1990-01-01" });
  assert.equal(received.email, "avery@example.test");
  assert.equal(received.passwordHash === "correct-horse-battery-staple", false);
  assert.equal(registration.user.email, "avery@example.test");
});

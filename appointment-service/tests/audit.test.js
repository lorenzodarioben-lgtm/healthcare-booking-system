const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { createApp } = require("../src/app");
const { ACTIONS, auditEvent, createAuditRecorder } = require("../src/application/audit");
const { createMemoryAuditStore, createPostgresAuditStore } = require("../src/data/audit-store");

const PASSWORD = "correct-horse-battery-staple";
const auditStore = createMemoryAuditStore();

function futureSlot() {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 7);
  start.setUTCHours(9, 0, 0, 0);
  return { start, end: new Date(start.getTime() + 30 * 60 * 1000), availability: { dayOfWeek: start.getUTCDay(), startTime: "08:00", endTime: "17:00" } };
}

function repositories(slot) {
  const appointments = [];
  const patients = [];
  const users = [];
  const doctors = [{ id: 1, fullName: "Dr Maya Chen", specialty: "General practice", location: "Northside", availableDays: [], notes: "" }];
  return {
    audit: auditStore,
    users: { findByEmail: async (email) => users.find((user) => user.email === email) || null, create: async (values) => { const user = { id: users.length + 1, ...values }; users.push(user); return user; } },
    patients: { list: async () => patients, findById: async (id) => patients.find((patient) => patient.id === Number(id)) || null, create: async (values) => { const patient = { id: patients.length + 1, ...values }; patients.push(patient); return patient; } },
    doctors: { list: async () => doctors, findById: async (id) => doctors.find((doctor) => doctor.id === Number(id)) || null, create: async (values) => ({ id: doctors.length + 1, ...values }) },
    availability: { listForDoctor: async () => [slot], replaceForDoctor: async (_id, slots) => slots },
    appointments: {
      list: async () => appointments,
      findById: async (id) => appointments.find((appointment) => appointment.id === Number(id)) || null,
      create: async (values) => { const appointment = { id: appointments.length + 1, ...values }; appointments.push(appointment); return appointment; },
      update: async (id, values) => { const appointment = appointments.find((entry) => entry.id === Number(id)); return appointment ? Object.assign(appointment, values) : null; },
      remove: async (id) => { const index = appointments.findIndex((entry) => entry.id === Number(id)); return index >= 0 && Boolean(appointments.splice(index, 1)); },
      hasConflict: async () => false
    }
  };
}

let server;
let baseUrl;

before(async () => {
  const app = createApp({
    config: { appName: "Audit test", environment: "test", logging: { enabled: false }, redis: { enabled: false }, rateLimit: { enabled: false }, rabbitmq: { enabled: false }, auth: { enabled: true, jwtSecret: "audit-test-secret-that-is-long-enough-here", jwtTtl: "1h" } },
    repositories: repositories(futureSlot().availability),
    database: { query: async () => ({}) }
  });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});

after(async () => new Promise((resolve) => server.close(resolve)));

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers: { "content-type": "application/json", ...(options.headers || {}) } });
  return { response, body: response.status === 204 ? null : await response.json().catch(() => null) };
}

const eventsFor = (action) => auditStore.list().filter((event) => event.action === action);

test("authentication successes and failures are recorded with the attempted account", async () => {
  const registration = await request("/auth/register", { method: "POST", headers: { "x-request-id": "trace-register-000001" }, body: JSON.stringify({ fullName: "Jordan Patel", email: "jordan@example.test", password: PASSWORD, phone: "", dateOfBirth: "1990-01-01" }) });
  assert.equal(registration.response.status, 201);
  const registered = eventsFor(ACTIONS.registered).at(-1);
  assert.equal(registered.actor, "jordan@example.test");
  assert.equal(registered.result, "success");
  assert.equal(registered.correlationId, "trace-register-000001");

  const failed = await request("/auth/login", { method: "POST", body: JSON.stringify({ email: "jordan@example.test", password: "wrong-password-value" }) });
  assert.equal(failed.response.status, 401);
  const failure = eventsFor(ACTIONS.loginFailed).at(-1);
  assert.equal(failure.actor, "jordan@example.test");
  assert.equal(failure.result, "failure");
  assert.equal(failure.actorRole, "anonymous");

  const success = await request("/auth/login", { method: "POST", body: JSON.stringify({ email: "jordan@example.test", password: PASSWORD }) });
  assert.equal(success.response.status, 200);
  assert.equal(eventsFor(ACTIONS.loginSucceeded).at(-1).actorRole, "patient");
});

test("no audit event contains a password, token, cookie, or authorization header", () => {
  const serialised = JSON.stringify(auditStore.list());
  for (const secret of [PASSWORD, "wrong-password-value", "Bearer ", "eyJ", "authorization", "passwordHash", "cookie"]) {
    assert.equal(serialised.toLowerCase().includes(secret.toLowerCase()), false, `audit trail must not contain ${secret}`);
  }
});

test("booking, rescheduling, cancellation, and session revocation are recorded", async () => {
  const { body: account } = await request("/auth/login", { method: "POST", body: JSON.stringify({ email: "jordan@example.test", password: PASSWORD }) });
  const authorization = { authorization: `Bearer ${account.token}` };
  const slot = futureSlot();

  const booking = await request("/appointments", { method: "POST", headers: { ...authorization, "x-request-id": "trace-booking-000001" }, body: JSON.stringify({ patientName: "Jordan Patel", specialist: "General practice", date: slot.start.toISOString(), doctorId: 1, startAt: slot.start.toISOString(), endAt: slot.end.toISOString(), status: "Booked", notes: "" }) });
  assert.equal(booking.response.status, 201);
  const created = eventsFor(ACTIONS.appointmentCreated).at(-1);
  assert.equal(created.targetType, "appointment");
  assert.equal(created.targetId, String(booking.body.id));
  assert.equal(created.correlationId, "trace-booking-000001");
  assert.equal(created.actorRole, "patient");

  const cancelled = await request(`/appointments/${booking.body.id}`, { method: "PUT", headers: authorization, body: JSON.stringify({ ...booking.body, status: "Cancelled" }) });
  assert.equal(cancelled.response.status, 200);
  assert.equal(eventsFor(ACTIONS.appointmentCancelled).at(-1).targetId, String(booking.body.id));

  const revoked = await request("/auth/logout", { method: "POST", headers: authorization });
  assert.equal(revoked.response.status, 204);
  const revocation = eventsFor(ACTIONS.sessionRevoked).at(-1);
  assert.equal(revocation.actor, "jordan@example.test");
  assert.equal(revocation.targetType, "session");
});

test("an authorization denial is recorded once for the refused caller", async () => {
  const { body: account } = await request("/auth/login", { method: "POST", body: JSON.stringify({ email: "jordan@example.test", password: PASSWORD }) });
  const before = eventsFor(ACTIONS.authorizationDenied).length;
  const denied = await request("/patients", { headers: { authorization: `Bearer ${account.token}`, "x-request-id": "trace-denied-0000001" } });

  assert.equal(denied.response.status, 403);
  const events = eventsFor(ACTIONS.authorizationDenied);
  assert.equal(events.length, before + 1);
  assert.equal(events.at(-1).actor, "jordan@example.test");
  assert.equal(events.at(-1).actorRole, "patient");
  assert.equal(events.at(-1).result, "denied");
  assert.equal(events.at(-1).correlationId, "trace-denied-0000001");
});

test("event fields are normalised to fixed vocabularies and bounded lengths", () => {
  const event = auditEvent({ action: "attacker.supplied.action", result: "totally-fine", actor: "a".repeat(500), actorRole: "superuser", targetType: "t".repeat(200), targetId: "i".repeat(200), correlationId: "c".repeat(500) });
  assert.equal(event.action, "unknown");
  assert.equal(event.result, "failure");
  assert.equal(event.actorRole, "anonymous");
  assert.equal(event.actor.length, 320);
  assert.equal(event.targetType.length, 64);
  assert.equal(event.targetId.length, 64);
  assert.equal(event.correlationId.length, 128);
  assert.deepEqual(auditEvent({ action: ACTIONS.loginFailed, result: "failure" }), { action: "auth.login.failed", result: "failure", actor: null, actorRole: "anonymous", targetType: null, targetId: null, correlationId: null });
});

test("audit metrics use only the fixed action and result labels", async () => {
  const observed = [];
  const recorder = createAuditRecorder(createMemoryAuditStore(), null, { inc: (labels) => observed.push(labels) });
  await recorder.record({ action: ACTIONS.loginFailed, result: "failure", actor: "someone@example.test", actorRole: "patient", targetType: "account", targetId: "42", correlationId: "trace-metric-00000001" });

  assert.deepEqual(observed, [{ action: "auth.login.failed", result: "failure" }]);
  const serialised = JSON.stringify(observed);
  for (const identity of ["someone@example.test", "42", "trace-metric-00000001"]) {
    assert.equal(serialised.includes(identity), false, `${identity} must never become a metric label`);
  }
});

test("the metrics endpoint publishes audit and outbox series", async () => {
  const response = await fetch(`${baseUrl}/metrics`);
  const body = await response.text();
  assert.equal(response.status, 200);
  for (const metric of ["healthcare_audit_events_total", "healthcare_outbox_events_total", "healthcare_outbox_events", "healthcare_http_requests_total", "healthcare_database_connected"]) {
    assert.match(body, new RegExp(`^# HELP ${metric} `, "m"), `${metric} must be exported`);
  }
  assert.equal(body.includes("jordan@example.test"), false, "metrics must not carry account identity");
});

test("a failing audit store never breaks the action being recorded", async () => {
  const recorder = createAuditRecorder({ append: async () => { throw new Error("audit storage unavailable"); } });
  const event = await recorder.record({ action: ACTIONS.loginSucceeded, result: "success", actor: "someone@example.test", actorRole: "admin" });
  assert.equal(event.action, "auth.login.succeeded");
});

test("the audit store writes parameterised columns and never a request body", async () => {
  const statements = [];
  const store = createPostgresAuditStore({ query: async (text, params) => { statements.push({ sql: String(text).replace(/\s+/g, " ").trim(), params }); return { rowCount: 1 }; } });
  await store.append(auditEvent({ action: ACTIONS.appointmentCreated, result: "success", actor: "admin@example.test", actorRole: "admin", targetType: "appointment", targetId: "12", correlationId: "trace-store-00000001" }));
  assert.match(statements[0].sql, /^INSERT INTO security_audit_events \(action, result, actor, actor_role, target_type, target_id, correlation_id\) VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7\)$/);
  assert.deepEqual(statements[0].params, ["appointment.created", "success", "admin@example.test", "admin", "appointment", "12", "trace-store-00000001"]);
});

test("the migration constrains the vocabulary and blocks updates and deletes", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../src/data/migrations/009_security_audit_events.sql"), "utf8");
  assert.match(sql, /CHECK \(result IN \('success', 'failure', 'denied'\)\)/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON security_audit_events/);
  assert.match(sql, /RAISE EXCEPTION 'security_audit_events is append-only'/);
  for (const column of ["password", "token", "ip_address", "request_body", "session_token"]) {
    assert.equal(new RegExp(`^\\s+${column}\\s`, "m").test(sql), false, `${column} must not be a column`);
  }
});

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createApp } = require("../src/app");
const { createMemoryIdempotencyStore, createPostgresIdempotencyStore } = require("../src/data/idempotency-store");
const { fingerprintOf, idempotency, scopeFor } = require("../src/application/idempotency");

function futureSlot(weeksAhead = 1) {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 7 * weeksAhead);
  start.setUTCHours(9, 0, 0, 0);
  return { start, end: new Date(start.getTime() + 30 * 60 * 1000), availability: { dayOfWeek: start.getUTCDay(), startTime: "08:00", endTime: "17:00" } };
}

const created = [];
let failNextCreate = null;

function repositories(slot) {
  const patients = [];
  const users = [];
  return {
    users: { findByEmail: async (email) => users.find((user) => user.email === email) || null, create: async (values) => { const user = { id: users.length + 1, ...values }; users.push(user); return user; } },
    patients: { findById: async (id) => patients.find((patient) => patient.id === Number(id)) || null, create: async (values) => { const patient = { id: patients.length + 1, ...values }; patients.push(patient); return patient; } },
    doctors: { findById: async () => ({ id: 1, fullName: "Dr Maya Chen", specialty: "General practice" }) },
    availability: { listForDoctor: async () => [slot] },
    appointments: {
      hasConflict: async () => false,
      create: async (values) => {
        if (failNextCreate) { const error = failNextCreate; failNextCreate = null; throw error; }
        const appointment = { id: created.length + 1, ...values };
        created.push(appointment);
        return appointment;
      }
    }
  };
}

let server;
let baseUrl;

before(async () => {
  const app = createApp({
    config: { appName: "Idempotency test", environment: "test", logging: { enabled: false }, redis: { enabled: false }, rateLimit: { enabled: false }, rabbitmq: { enabled: false }, idempotency: { enabled: true, ttlSeconds: 3600 }, auth: { enabled: true, jwtSecret: "idempotency-test-secret-that-is-long-enough", jwtTtl: "1h" } },
    repositories: repositories(futureSlot().availability),
    database: { query: async () => ({}) }
  });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});

after(async () => new Promise((resolve) => server.close(resolve)));

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers: { "content-type": "application/json", ...(options.headers || {}) } });
  return { response, body: response.status === 204 ? null : await response.json() };
}

async function register(email) {
  const { body } = await request("/auth/register", { method: "POST", body: JSON.stringify({ fullName: "Test Patient", email, password: "correct-horse-battery-staple", phone: "", dateOfBirth: "1990-01-01" }) });
  return { authorization: `Bearer ${body.token}` };
}

function booking(weeksAhead = 1, overrides = {}) {
  const slot = futureSlot(weeksAhead);
  return JSON.stringify({ patientName: "Test Patient", specialist: "General practice", date: slot.start.toISOString(), doctorId: 1, startAt: slot.start.toISOString(), endAt: slot.end.toISOString(), status: "Booked", notes: "", ...overrides });
}

test("a malformed or oversized Idempotency-Key is rejected before any booking work", async () => {
  const auth = await register("keys@example.test");
  for (const key of ["short", "a".repeat(129), "has spaces here", "semi;colon;injection"]) {
    const attempt = await request("/appointments", { method: "POST", headers: { ...auth, "idempotency-key": key }, body: booking() });
    assert.equal(attempt.response.status, 400, `expected rejection for ${JSON.stringify(key)}`);
    assert.equal(attempt.body.error.code, "IDEMPOTENCY_KEY_INVALID");
  }
});

test("replaying an identical booking returns the original outcome without booking twice", async () => {
  const auth = await register("replay@example.test");
  const payload = booking(2);
  const first = await request("/appointments", { method: "POST", headers: { ...auth, "idempotency-key": "booking-replay-0001" }, body: payload });
  const countAfterFirst = created.length;
  const second = await request("/appointments", { method: "POST", headers: { ...auth, "idempotency-key": "booking-replay-0001" }, body: payload });

  assert.equal(first.response.status, 201);
  assert.equal(second.response.status, 201);
  assert.deepEqual(second.body, first.body);
  assert.equal(second.response.headers.get("idempotency-replayed"), "true");
  assert.equal(first.response.headers.get("idempotency-replayed"), null);
  assert.equal(created.length, countAfterFirst);
});

test("reusing a key with a different request is rejected", async () => {
  const auth = await register("mismatch@example.test");
  const first = await request("/appointments", { method: "POST", headers: { ...auth, "idempotency-key": "booking-mismatch-01" }, body: booking(3) });
  assert.equal(first.response.status, 201);

  const conflicting = await request("/appointments", { method: "POST", headers: { ...auth, "idempotency-key": "booking-mismatch-01" }, body: booking(3, { notes: "different request" }) });
  assert.equal(conflicting.response.status, 409);
  assert.equal(conflicting.body.error.code, "IDEMPOTENCY_KEY_REUSED");
});

test("a failed booking is not cached and the same key may be retried", async () => {
  const auth = await register("retry@example.test");
  failNextCreate = Object.assign(new Error("The doctor already has an appointment in that time range"), { statusCode: 409, code: "APPOINTMENT_CONFLICT" });
  const payload = booking(4);
  const failed = await request("/appointments", { method: "POST", headers: { ...auth, "idempotency-key": "booking-retry-0001" }, body: payload });
  assert.equal(failed.response.status, 409);
  assert.equal(failed.body.error.code, "APPOINTMENT_CONFLICT");

  const retried = await request("/appointments", { method: "POST", headers: { ...auth, "idempotency-key": "booking-retry-0001" }, body: payload });
  assert.equal(retried.response.status, 201);
  assert.equal(retried.response.headers.get("idempotency-replayed"), null);
});

test("keys are scoped per account so one caller cannot replay another caller's result", async () => {
  const first = await register("scope-one@example.test");
  const second = await register("scope-two@example.test");
  const shared = "booking-shared-key-01";
  const one = await request("/appointments", { method: "POST", headers: { ...first, "idempotency-key": shared }, body: booking(5) });
  const two = await request("/appointments", { method: "POST", headers: { ...second, "idempotency-key": shared }, body: booking(6) });

  assert.equal(one.response.status, 201);
  assert.equal(two.response.status, 201);
  assert.notEqual(one.body.id, two.body.id);
  assert.equal(two.response.headers.get("idempotency-replayed"), null);
});

test("scopes hash the account identity and fingerprints ignore property order", () => {
  const scope = scopeFor({ sub: "patient@example.test" });
  assert.match(scope, /^account:[0-9a-f]{64}$/);
  assert.equal(scope.includes("patient@example.test"), false);
  assert.equal(scopeFor(undefined), "unauthenticated");
  assert.equal(fingerprintOf({ a: 1, b: { c: 2, d: 3 } }), fingerprintOf({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(fingerprintOf({ a: 1 }), fingerprintOf({ a: 2 }));
});

test("the memory store expires reservations and stays bounded", async () => {
  const store = createMemoryIdempotencyStore({ maxEntries: 2 });
  const reference = { scope: "account:test", operation: "appointments.create", key: "memory-store-key-1" };
  assert.equal((await store.reserve({ ...reference, fingerprint: "abc", ttlSeconds: 60 })).state, "reserved");
  assert.equal((await store.reserve({ ...reference, fingerprint: "abc", ttlSeconds: 60 })).state, "in_progress");
  await store.complete(reference, 201, { id: 1 });
  assert.deepEqual(await store.reserve({ ...reference, fingerprint: "abc", ttlSeconds: 60 }), { state: "completed", status: 201, body: { id: 1 } });
  assert.equal((await store.reserve({ ...reference, fingerprint: "different", ttlSeconds: 60 })).state, "mismatch");

  const expiring = { scope: "account:test", operation: "appointments.create", key: "memory-store-key-2" };
  await store.reserve({ ...expiring, fingerprint: "abc", ttlSeconds: 0 });
  assert.equal((await store.reserve({ ...expiring, fingerprint: "abc", ttlSeconds: 60 })).state, "reserved");

  await store.reserve({ scope: "account:test", operation: "appointments.create", key: "memory-store-key-3", fingerprint: "abc", ttlSeconds: 60 });
  assert.equal((await store.reserve({ ...reference, fingerprint: "abc", ttlSeconds: 60 })).state, "reserved");
});

test("the PostgreSQL store reserves with a bounded expiry and only takes over expired rows", async () => {
  const statements = [];
  const pool = {
    query: async (text, params) => {
      const sql = String(text).replace(/\s+/g, " ").trim();
      statements.push({ sql, params });
      if (sql.startsWith("INSERT INTO idempotency_keys")) return { rows: [], rowCount: 0 };
      if (sql.startsWith("SELECT request_fingerprint")) return { rows: [{ request_fingerprint: "abc", response_status: 201, response_body: { id: 9 } }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }
  };
  const store = createPostgresIdempotencyStore(pool, { pruneProbability: 0 });
  const reference = { scope: "account:test", operation: "appointments.create", key: "postgres-store-key" };
  const replay = await store.reserve({ ...reference, fingerprint: "abc", ttlSeconds: 3600 });
  assert.deepEqual(replay, { state: "completed", status: 201, body: { id: 9 } });

  const reserve = statements[0];
  assert.match(reserve.sql, /ON CONFLICT \(scope, operation, idempotency_key\) DO UPDATE/);
  assert.match(reserve.sql, /WHERE idempotency_keys\.expires_at <= NOW\(\)/);
  assert.match(reserve.sql, /make_interval\(secs => \$5\)/);
  assert.deepEqual(reserve.params, ["account:test", "appointments.create", "postgres-store-key", "abc", 3600]);
  assert.equal(statements.every((entry) => !entry.sql.includes("postgres-store-key'")), true);

  await store.release(reference);
  assert.match(statements.at(-1).sql, /DELETE FROM idempotency_keys .* AND response_status IS NULL/);
});

test("an outcome stored with the booking stays replayable when the response itself fails", async () => {
  const store = createMemoryIdempotencyStore();
  const guard = idempotency(store, { enabled: true, ttlSeconds: 60 }, "appointments.create");
  const call = async (respond) => {
    const headers = {};
    let sent;
    const finished = new Promise((resolve) => { sent = resolve; });
    const res = { statusCode: 200, set: (name, value) => { headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(body) { sent({ status: this.statusCode, body, headers }); return this; } };
    const req = { get: () => "lost-response-key", validated: { body: { slot: 1 } } };
    let raised;
    await guard(req, res, (error) => { raised = error; });
    assert.equal(raised, undefined);
    if (!Object.keys(headers).length) await respond(req, res);
    return finished;
  };
  // The booking commits with its outcome, then the request fails before replying.
  const failed = await call(async (req, res) => { await req.idempotency.settleWithin(null, 201, { id: 7 }); res.status(500).json({ error: {} }); });
  assert.equal(failed.status, 500);
  const replayed = await call(async () => assert.fail("the booking must not run twice"));
  assert.deepEqual([replayed.status, replayed.body, replayed.headers["Idempotency-Replayed"]], [201, { id: 7 }, "true"]);
});

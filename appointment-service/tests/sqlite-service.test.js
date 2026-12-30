const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const { createApp } = require("../src/app");
const { createLocalGateway, createSqliteRepositories } = require("../src/data/sqlite-repositories");
const { nextNight, startAgain } = require("../src/data/sqlite-seed");
const { wallClock } = require("../src/domain/clinic-time");

// The real application on the SQLite store, the way the public demonstration runs it.
function openStore() {
  const file = new DatabaseSync(":memory:");
  const repositories = createSqliteRepositories({
    all: (sql, values) => file.prepare(sql).all(...values),
    async transaction(work) {
      file.exec("BEGIN");
      try { const result = await work(); file.exec("COMMIT"); return result; }
      catch (error) { file.exec("ROLLBACK"); throw error; }
    }
  });
  return repositories;
}

async function clinic(context, { maxRequests = 1000 } = {}) {
  const repositories = openStore();
  await startAgain(repositories.db);
  const app = createApp({
    config: { environment: "production", appName: "Test", corsOrigin: "http://localhost", trustProxy: true, logging: { enabled: false }, auth: { enabled: true, jwtSecret: crypto.randomBytes(32).toString("hex"), jwtTtl: "10m" }, redis: { sessionTtlSeconds: 600 }, rateLimit: { enabled: true, maxRequests, windowSeconds: 60 }, rabbitmq: { enabled: false }, idempotency: { enabled: true, ttlSeconds: 3600 }, outbox: {} },
    repositories,
    gateway: createLocalGateway(repositories.db)
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  context.after(() => { server.closeAllConnections(); server.close(); });
  const call = async (method, path, { as, body, key } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(key ? { "Idempotency-Key": key } : {}) },
      body: body && JSON.stringify(body)
    });
    const text = await response.text();
    const answer = text ? JSON.parse(text) : null;
    return { status: response.status, body: answer, code: answer?.error?.code, headers: response.headers };
  };
  const join = async (fullName) => (await call("POST", "/auth/register", { body: { fullName, email: `${crypto.randomUUID()}@example.test`, password: `Passw0rd-${crypto.randomUUID()}` } })).body.token;
  const [{ doctorId, next }] = (await call("GET", "/openings?doctorIds=1&perDoctor=12&duration=30")).body;
  const visit = (index = 0) => ({ patientName: "Alex Example", specialist: "General Practice", date: next[index].startAt, doctorId, ...next[index] });
  return { call, join, next, repositories, visit };
}
const key = () => `key-${crypto.randomUUID()}`;

test("ten people asking for one time at once get one visit, and its copies are replayed", async (context) => {
  const { call, join, repositories, visit } = await clinic(context);
  const before = (await repositories.appointments.summary()).total;
  const people = [];
  for (const name of ["Alex Example", "Blair Example", "Casey Example"]) people.push(await join(name));
  const keys = people.map(key);
  const ask = (index) => call("POST", "/appointments", { as: people[index], body: visit(), key: keys[index] });
  const answers = await Promise.all([0, 1, 2, 0, 1, 2, 0, 1, 2, 0].map(ask));
  const winners = new Set(answers.filter(({ status }) => status === 201).map(({ body }) => body.id));
  assert.equal(winners.size, 1);
  assert.ok(answers.every(({ status }) => status === 201 || status === 409));
  assert.equal((await repositories.appointments.summary()).total, before + 1);

  const owner = [];
  for (const index of [0, 1, 2]) owner.push(await ask(index));
  const [again] = owner.filter(({ status }) => status === 201);
  assert.equal(again.headers.get("idempotency-replayed"), "true");
  assert.equal(owner.filter(({ code }) => code === "APPOINTMENT_CONFLICT").length, 2);
});

test("the store itself refuses an overlap, a broken range and an edited audit trail", async (context) => {
  const { repositories } = await clinic(context);
  const { db } = repositories;
  const add = (start, end) => db.run("INSERT INTO appointments (patient_name, specialist, date, doctor_id, start_at, end_at) VALUES ('A', 'B', ?, 1, ?, ?) RETURNING id", [start, start, end]);
  const [{ id }] = add("2031-03-03T01:00:00.000Z", "2031-03-03T01:30:00.000Z");
  add("2031-03-03T01:30:00.000Z", "2031-03-03T02:00:00.000Z");
  assert.throws(() => add("2031-03-03T01:15:00.000Z", "2031-03-03T01:45:00.000Z"), { code: "23P01" });
  assert.throws(() => db.run("UPDATE appointments SET end_at = '2031-03-03T01:45:00.000Z' WHERE id = ?", [id]), { code: "23P01" });
  assert.throws(() => add("2031-03-03T05:00:00.000Z", "2031-03-03T04:00:00.000Z"), { code: "23514" });
  await repositories.audit.append({ action: "auth.login.failed", result: "failure", actorRole: "anonymous" });
  assert.throws(() => db.run("DELETE FROM security_audit_events"), /append-only/);
  assert.throws(() => db.run("UPDATE security_audit_events SET result = 'success'"), /append-only/);
});

test("a booking that fails on its way leaves nothing behind, and frees its place", async (context) => {
  const { repositories, visit } = await clinic(context);
  const before = (await repositories.appointments.summary()).total;
  const values = { ...visit(), patientId: 1, status: "Booked", notes: "" };
  await assert.rejects(repositories.appointments.create(values, null, { settle: async () => { throw new Error("lost"); } }), /lost/);
  assert.equal((await repositories.appointments.summary()).total, before);
  assert.ok((await repositories.appointments.create(values)).id);
});

test("a visit is moved, protected from a stale copy, cancelled and private to its patient", async (context) => {
  const { call, join, next, visit } = await clinic(context);
  const [alex, blair] = [await join("Alex Example"), await join("Blair Example")];
  const { body: made } = await call("POST", "/appointments", { as: alex, body: visit(), key: key() });
  assert.equal((await call("GET", `/appointments/${made.id}`, { as: blair })).code, "NOT_FOUND");
  assert.deepEqual((await call("GET", "/appointments", { as: blair })).body, []);
  assert.equal((await call("GET", "/patients", { as: alex })).status, 403);

  const later = next.find(({ startAt }) => startAt >= made.endAt);
  const moved = await call("PUT", `/appointments/${made.id}`, { as: alex, body: { doctorId: made.doctorId, ...later, version: made.version } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.startAt, later.startAt);
  assert.equal((await call("PUT", `/appointments/${made.id}`, { as: alex, body: { notes: "late", version: made.version } })).code, "APPOINTMENT_STALE");
  assert.equal((await call("PUT", `/appointments/${made.id}`, { as: alex, body: { status: "Cancelled" } })).body.status, "Cancelled");
  assert.equal((await call("POST", "/appointments", { as: blair, body: { ...visit(), ...later }, key: key() })).status, 201);
  assert.equal((await call("GET", `/appointments?from=${encodeURIComponent(made.startAt)}`, { as: alex })).body.length, 1);
});

test("signing out ends that session, an address has one account, and guessing is slowed", async (context) => {
  const { call, join } = await clinic(context, { maxRequests: 4 });
  const token = await join("Alex Example");
  assert.equal((await call("GET", "/auth/me", { as: token })).body.fullName, "Alex Example");
  assert.equal((await call("POST", "/auth/logout", { as: token })).status, 204);
  assert.equal((await call("GET", "/auth/me", { as: token })).status, 401);
  const person = { fullName: "Blair Example", email: "Blair@Example.test", password: "Passw0rd-long-enough" };
  assert.equal((await call("POST", "/auth/register", { body: person })).status, 201);
  assert.equal((await call("POST", "/auth/register", { body: { ...person, email: "blair@example.test" } })).status, 409);
  const guesses = [];
  for (let index = 0; index < 5; index += 1) guesses.push((await call("POST", "/auth/login", { body: { email: person.email, password: "not-the-password" } })).status);
  assert.deepEqual(guesses, [401, 401, 401, 401, 429]);
});

test("hours are replaced as one, and a search treats its wildcards as letters", async (context) => {
  const { repositories } = await clinic(context);
  await assert.rejects(repositories.availability.replaceForDoctor(1, [{ dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }, { dayOfWeek: 2, startTime: "12:00", endTime: "09:00" }]), { code: "23514" });
  assert.equal((await repositories.availability.listForDoctor(1)).length, 10);
  await repositories.availability.replaceForDoctor(1, [{ dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }]);
  assert.deepEqual((await repositories.doctors.findById(1)).availableDays, ["Monday"]);
  assert.equal((await repositories.patients.list({ q: "SHAW" })).pagination.total, 1);
  assert.equal((await repositories.patients.list({ q: "%" })).pagination.total, 0);
});

test("the directory is copied for speed, and a new clinician is in it at once", async (context) => {
  const { call, repositories } = await clinic(context);
  assert.equal((await call("GET", "/doctors")).body.length, 6);
  assert.equal((await call("GET", "/doctors")).headers.get("x-cache"), "HIT");
  const bcrypt = require("bcryptjs");
  await repositories.users.create({ email: "desk@example.test", passwordHash: await bcrypt.hash("Desk-pass-12345", 4), role: "admin" });
  const { token } = (await call("POST", "/auth/login", { body: { email: "desk@example.test", password: "Desk-pass-12345" } })).body;
  assert.equal((await call("POST", "/doctors", { as: token, body: { fullName: "Dr New Person", specialty: "General Practice", location: "Harbour Clinic", availableDays: ["Monday"] } })).status, 201);
  assert.equal((await call("GET", "/doctors")).body.length, 7);
});

test("every night at three on the clinic's clock it all begins again", async (context) => {
  const { call, join, repositories, visit } = await clinic(context);
  const token = await join("Alex Example");
  await call("POST", "/appointments", { as: token, body: visit(), key: key() });
  await startAgain(repositories.db);
  assert.equal((await call("GET", "/auth/me", { as: token })).status, 401);
  assert.equal((await repositories.patients.list({ q: "Alex Example" })).pagination.total, 0);
  assert.equal((await call("GET", "/doctors")).body.length, 6);
  // Either side of both changes of the clocks, and exactly on the hour.
  for (const from of ["2026-10-03T10:00:00Z", "2026-10-03T16:00:00Z", "2027-04-03T10:00:00Z", "2027-04-03T17:00:00Z"]) {
    const at = nextNight(Date.parse(from));
    assert.equal(wallClock(at, "Australia/Melbourne").minutes, 180);
    assert.ok(at > Date.parse(from) && at - Date.parse(from) <= 25 * 3600000);
  }
});

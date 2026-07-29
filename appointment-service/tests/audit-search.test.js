const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { after, before, test } = require("node:test");
const { createApp } = require("../src/app");
const { ACTIONS } = require("../src/application/audit");
const { createMemoryAuditStore, createPostgresAuditStore } = require("../src/data/audit-store");

const PASSWORD = "correct-horse-battery-staple";
const auditStore = createMemoryAuditStore();

function repositories() {
  const users = [
    { id: 1, email: "admin@example.test", passwordHash: bcrypt.hashSync(PASSWORD, 4), role: "admin", patientId: null },
    { id: 2, email: "patient@example.test", passwordHash: bcrypt.hashSync(PASSWORD, 4), role: "patient", patientId: 1 }
  ];
  return {
    audit: auditStore,
    users: { findByEmail: async (email) => users.find((user) => user.email === email) || null, create: async (values) => ({ id: users.length + 1, ...values }) },
    patients: { list: async () => [], findById: async () => null, create: async (values) => ({ id: 1, ...values }) },
    doctors: { list: async () => [], findById: async () => null, create: async (values) => ({ id: 1, ...values }) },
    availability: { listForDoctor: async () => [], replaceForDoctor: async (_id, slots) => slots },
    appointments: { list: async () => [], findById: async () => null, summary: async () => ({ total: 0, booked: 0, completed: 0, cancelled: 0 }) }
  };
}

let server;
let baseUrl;
let adminAuth;
let patientAuth;

before(async () => {
  const app = createApp({
    config: { appName: "Audit search test", environment: "test", logging: { enabled: false }, redis: { enabled: false }, rateLimit: { enabled: false }, rabbitmq: { enabled: false }, auth: { enabled: true, jwtSecret: "audit-search-secret-that-is-long-enough", jwtTtl: "1h" } },
    repositories: repositories(),
    database: { query: async () => ({}) }
  });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });

  const signIn = async (email) => {
    const response = await fetch(`${baseUrl}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
    return { authorization: `Bearer ${(await response.json()).token}` };
  };
  adminAuth = await signIn("admin@example.test");
  patientAuth = await signIn("patient@example.test");
  // A failure to find alongside the successes above.
  await fetch(`${baseUrl}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "patient@example.test", password: "an-incorrect-password" }) });
});

after(async () => new Promise((resolve) => server.close(resolve)));

async function search(query, headers) {
  const response = await fetch(`${baseUrl}/audit-events${query}`, { headers: { "content-type": "application/json", ...headers } });
  return { response, body: await response.json() };
}

test("an unauthenticated caller cannot read audit events", async () => {
  const anonymous = await search("", {});
  assert.equal(anonymous.response.status, 401);
  assert.equal(anonymous.body.error.code, "UNAUTHORIZED");
  assert.equal(Array.isArray(anonymous.body), false);

  const forged = await search("", { authorization: "Bearer not-a-real-token" });
  assert.equal(forged.response.status, 401);
});

test("a patient token cannot read audit events and the denial is itself recorded", async () => {
  const before = auditStore.list().filter((event) => event.action === ACTIONS.authorizationDenied).length;
  const denied = await search("", patientAuth);

  assert.equal(denied.response.status, 403);
  assert.equal(denied.body.error.code, "FORBIDDEN");
  assert.equal(JSON.stringify(denied.body).includes("admin@example.test"), false);
  assert.equal(auditStore.list().filter((event) => event.action === ACTIONS.authorizationDenied).length, before + 1);
});

test("an administrator receives bounded, newest-first results with pagination metadata", async () => {
  const results = await search("?pageSize=2", adminAuth);
  assert.equal(results.response.status, 200);
  assert.equal(Array.isArray(results.body), true);
  assert.equal(results.body.length <= 2, true);

  const pagination = JSON.parse(results.response.headers.get("x-pagination"));
  assert.equal(pagination.page, 1);
  assert.equal(pagination.pageSize, 2);
  assert.equal(pagination.total >= 3, true);
  assert.equal(new Date(results.body[0].occurredAt) >= new Date(results.body.at(-1).occurredAt), true);
});

test("results expose only the published audit fields", async () => {
  const results = await search("?pageSize=1", adminAuth);
  assert.deepEqual(Object.keys(results.body[0]).sort(), ["action", "actor", "actorRole", "correlationId", "id", "occurredAt", "result", "targetId", "targetType"]);
});

test("filters narrow by action, result, and actor", async () => {
  const failures = await search(`?action=${ACTIONS.loginFailed}`, adminAuth);
  assert.equal(failures.response.status, 200);
  assert.equal(failures.body.every((event) => event.action === ACTIONS.loginFailed), true);
  assert.equal(failures.body.length >= 1, true);

  const denied = await search("?result=denied", adminAuth);
  assert.equal(denied.body.every((event) => event.result === "denied"), true);

  const byActor = await search("?actor=ADMIN@example.test", adminAuth);
  assert.equal(byActor.body.every((event) => event.actor === "admin@example.test"), true);
  assert.equal(byActor.body.length >= 1, true);
});

test("unknown, wildcard, and unbounded filters are rejected", async () => {
  const rejected = [
    "?action=%25",
    "?action=auth.login.%2A",
    "?action=not-a-known-action",
    "?result=' OR 1=1--",
    "?targetType=*",
    "?pageSize=1000",
    "?pageSize=0",
    "?page=0",
    "?page=100000",
    "?actor=ab",
    `?actor=${"a".repeat(400)}`,
    "?from=not-a-date",
    "?from=2030-01-02T00:00:00Z&to=2030-01-01T00:00:00Z",
    "?from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z"
  ];
  for (const query of rejected) {
    const attempt = await search(query, adminAuth);
    assert.equal(attempt.response.status, 400, `expected ${query} to be rejected`);
    assert.equal(attempt.body.error.code, "VALIDATION_ERROR");
  }
});

test("a bounded date range is accepted and applied", async () => {
  const from = new Date(Date.now() - 3600_000).toISOString();
  const to = new Date(Date.now() + 3600_000).toISOString();
  const within = await search(`?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, adminAuth);
  assert.equal(within.response.status, 200);
  assert.equal(within.body.length >= 1, true);

  const past = await search(`?from=${encodeURIComponent(new Date(Date.now() - 7200_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() - 3600_000).toISOString())}`, adminAuth);
  assert.equal(past.response.status, 200);
  assert.equal(past.body.length, 0);
});

test("the search query is fully parameterised with no interpolated filter text", async () => {
  const statements = [];
  const store = createPostgresAuditStore({
    query: async (text, params) => {
      statements.push({ sql: String(text).replace(/\s+/g, " ").trim(), params });
      return String(text).includes("COUNT(*)") ? { rows: [{ total: 1 }], rowCount: 1 } : { rows: [{ id: 1, occurredAt: "2026-07-01T00:00:00.000Z", action: "auth.login.failed", result: "failure", actor: "a@example.test", actorRole: "anonymous", targetType: "account", targetId: null, correlationId: null }], rowCount: 1 };
    }
  });
  const result = await store.search({ action: "auth.login.failed", result: "failure", actor: "a@example.test", targetType: "account", from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" }, { page: 2, pageSize: 25 });

  assert.deepEqual(result.pagination, { page: 2, pageSize: 25, total: 1, totalPages: 1 });
  for (const statement of statements) {
    assert.equal(statement.sql.includes("LIKE"), false, "no LIKE filter may be issued");
    assert.equal(statement.sql.includes("a@example.test"), false, "filter values must stay parameterised");
    assert.equal(statement.sql.includes("auth.login.failed"), false);
  }
  const search = statements.find((statement) => statement.sql.startsWith("SELECT id"));
  assert.match(search.sql, /ORDER BY occurred_at DESC, id DESC LIMIT \$7 OFFSET \$8$/);
  assert.deepEqual(search.params, ["auth.login.failed", "failure", "a@example.test", "account", "2026-07-01T00:00:00.000Z", "2026-07-02T00:00:00.000Z", 25, 25]);
  assert.equal(search.sql.includes("password"), false);
});

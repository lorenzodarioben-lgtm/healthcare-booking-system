const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createApp } = require("../src/app");
const { createPostgresRepositories } = require("../src/data/postgres-repositories");

const storedRow = { id: 42, patient_name: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", status: "Booked", notes: "", patient_id: 3, doctor_id: 2, start_at: "2030-01-07T10:00:00.000Z", end_at: "2030-01-07T10:30:00.000Z" };

// Records the exact statement order a write takes so the transaction boundary,
// the clinician lock, and the in-transaction re-check can all be asserted.
function recordingPool({ conflicting = false } = {}) {
  const statements = [];
  const client = {
    query: async (text, params) => {
      const sql = String(text).replace(/\s+/g, " ").trim();
      statements.push({ sql, params });
      if (sql.includes("pg_advisory_xact_lock")) return { rows: [{}], rowCount: 1 };
      if (sql.startsWith("SELECT 1 FROM appointments")) return conflicting ? { rows: [{}], rowCount: 1 } : { rows: [], rowCount: 0 };
      if (sql.startsWith("INSERT INTO appointments") || sql.startsWith("UPDATE appointments")) return { rows: [storedRow], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release: () => statements.push({ sql: "RELEASE", params: undefined })
  };
  return { statements, pool: { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) } };
}

const scheduledValues = { patientName: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", status: "Booked", notes: "", patientId: 3, doctorId: 2, startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T10:30:00.000Z" };

test("scheduled creation locks the clinician and re-checks the slot inside one transaction", async () => {
  const { pool, statements } = recordingPool();
  const created = await createPostgresRepositories(pool).appointments.create(scheduledValues);
  assert.equal(created.id, 42);
  const order = statements.map((entry) => entry.sql.split(" ").slice(0, 3).join(" "));
  assert.deepEqual(order, ["BEGIN", "SELECT pg_advisory_xact_lock($1, $2)", "SELECT 1 FROM", "INSERT INTO appointments", "COMMIT", "RELEASE"]);
  const lock = statements.find((entry) => entry.sql.includes("pg_advisory_xact_lock"));
  assert.deepEqual(lock.params, [8471, 2]);
});

test("a slot taken between the pre-check and the write is rejected and rolled back", async () => {
  const { pool, statements } = recordingPool({ conflicting: true });
  await assert.rejects(() => createPostgresRepositories(pool).appointments.create(scheduledValues), { code: "APPOINTMENT_CONFLICT", statusCode: 409 });
  assert.equal(statements.some((entry) => entry.sql.startsWith("INSERT INTO appointments")), false);
  assert.equal(statements.at(-2).sql, "ROLLBACK");
  assert.equal(statements.at(-1).sql, "RELEASE");
});

test("rescheduling excludes the appointment being moved from its own conflict check", async () => {
  const { pool, statements } = recordingPool();
  await createPostgresRepositories(pool).appointments.update(42, scheduledValues);
  const check = statements.find((entry) => entry.sql.startsWith("SELECT 1 FROM appointments"));
  assert.deepEqual(check.params, [2, "2030-01-07T10:00:00.000Z", "2030-01-07T10:30:00.000Z", 42]);
});

test("cancellations and unscheduled appointments keep their existing write path", async () => {
  const cancelled = recordingPool();
  await createPostgresRepositories(cancelled.pool).appointments.update(42, { ...scheduledValues, status: "Cancelled" });
  assert.equal(cancelled.statements.some((entry) => entry.sql.includes("pg_advisory_xact_lock")), false);

  const unscheduled = recordingPool();
  await createPostgresRepositories(unscheduled.pool).appointments.create({ ...scheduledValues, doctorId: null, startAt: null, endAt: null });
  assert.equal(unscheduled.statements.some((entry) => entry.sql.includes("pg_advisory_xact_lock")), false);
  assert.equal(unscheduled.statements.some((entry) => entry.sql.startsWith("INSERT INTO appointments")), true);
});

test("an overlap rejected by the database returns the same conflict contract without leaking detail", async () => {
  const exclusionViolation = Object.assign(new Error('conflicting key value violates exclusion constraint "appointments_clinician_no_overlap"'), { code: "23P01", table: "appointments", constraint: "appointments_clinician_no_overlap" });
  const app = createApp({
    config: { appName: "Conflict test", environment: "production" },
    repositories: {
      appointments: { create: async () => { throw exclusionViolation; }, hasConflict: async () => false },
      doctors: { findById: async () => ({ id: 2, fullName: "Dr Lin", specialty: "Cardiology" }) },
      patients: { findById: async () => ({ id: 3, fullName: "Morgan Shaw" }) },
      availability: { listForDoctor: async () => [{ dayOfWeek: 1, startTime: "09:00", endTime: "17:00" }] }
    },
    database: { query: async () => ({}) }
  });
  const server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/appointments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(scheduledValues) });
  const body = await response.json();
  await new Promise((resolve) => server.close(resolve));

  assert.equal(response.status, 409);
  assert.equal(body.error.code, "APPOINTMENT_CONFLICT");
  assert.equal(body.error.message, "The doctor already has an appointment in that time range");
  assert.equal(JSON.stringify(body).includes("constraint"), false);
  assert.equal(JSON.stringify(body).includes("appointments_clinician_no_overlap"), false);
});

test("a malformed schedule rejected by the database has a stable validation contract", async () => {
  const checkViolation = Object.assign(new Error('new row for relation "appointments" violates check constraint "appointments_scheduled_range_consistent"'), { code: "23514", table: "appointments", constraint: "appointments_scheduled_range_consistent" });
  const app = createApp({
    config: { appName: "Schedule consistency test", environment: "production" },
    repositories: {
      appointments: { create: async () => { throw checkViolation; }, hasConflict: async () => false },
      doctors: { findById: async () => ({ id: 2, fullName: "Dr Lin", specialty: "Cardiology" }) },
      patients: { findById: async () => ({ id: 3, fullName: "Morgan Shaw" }) },
      availability: { listForDoctor: async () => [{ dayOfWeek: 1, startTime: "09:00", endTime: "17:00" }] }
    },
    database: { query: async () => ({}) }
  });
  const server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/appointments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(scheduledValues) });
  const body = await response.json();
  await new Promise((resolve) => server.close(resolve));

  assert.equal(response.status, 400);
  assert.equal(body.error.code, "SCHEDULING_INPUT_INVALID");
  assert.equal(body.error.message, "A scheduled appointment must include a valid time range");
  assert.equal(JSON.stringify(body).includes("appointments_scheduled_range_consistent"), false);
});

test("the migration installs an overlap exclusion constraint scoped to active bookings", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../src/data/migrations/004_appointment_conflict_guard.sql"), "utf8");
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS btree_gist/);
  assert.match(sql, /EXCLUDE USING gist/);
  assert.match(sql, /tstzrange\(start_at, end_at, '\[\)'\) WITH &&/);
  assert.match(sql, /status <> 'Cancelled'/);
});

test("the schedule consistency migration protects direct writes without blocking legacy rows", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../src/data/migrations/011_appointment_schedule_consistency.sql"), "utf8");
  assert.match(sql, /appointments_scheduled_range_consistent/);
  assert.match(sql, /doctor_id IS NULL AND start_at IS NULL AND end_at IS NULL/);
  assert.match(sql, /doctor_id IS NOT NULL AND start_at IS NOT NULL AND end_at IS NOT NULL AND start_at < end_at/);
  assert.match(sql, /NOT VALID/);
});

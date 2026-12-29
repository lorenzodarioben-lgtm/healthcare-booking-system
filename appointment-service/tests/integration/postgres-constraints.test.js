const assert = require("node:assert/strict");
const test = require("node:test");
const { addClinician, clinicDay, clinicTime, createDatabase, insertVisit } = require("./support");

// These write straight to the table. No application check runs, so whatever is refused
// here is refused by PostgreSQL itself.

const day = clinicDay();
const visit = (doctorId, from, to, status) => ({ doctorId, startAt: clinicTime(day, from), endAt: clinicTime(day, to), ...(status ? { status } : {}) });

test("PostgreSQL lets exactly one of two simultaneous overlapping inserts commit", async (context) => {
  const { pool } = await createDatabase(context);
  const doctorId = await addClinician(pool);
  for (let round = 0; round < 10; round += 1) {
    const hour = String(9 + round).padStart(2, "0");
    const [first, second] = await Promise.all([pool.connect(), pool.connect()]);
    try {
      await first.query("BEGIN");
      await second.query("BEGIN");
      await insertVisit(first, visit(doctorId, `${hour}:00`, `${hour}:30`));
      // The second insert has to wait for the first transaction's verdict.
      const { rows: [{ pid }] } = await second.query("SELECT pg_backend_pid() AS pid");
      const blocked = insertVisit(second, visit(doctorId, `${hour}:15`, `${hour}:45`)).then(() => null, (error) => error);
      for (let waiting = false; !waiting;) waiting = (await pool.query("SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = $1", [pid])).rows[0].waiting;
      await first.query("COMMIT");
      const error = await blocked;
      assert.equal(error?.code, "23P01");
      assert.equal(error.constraint, "appointments_clinician_no_overlap");
      await second.query("ROLLBACK");
    } finally { first.release(); second.release(); }
  }
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM appointments")).rows[0].n, 10);
});

test("the range is half open, per clinician, and ignores cancelled visits only", async (context) => {
  const { pool } = await createDatabase(context);
  const doctorId = await addClinician(pool);
  const colleague = await addClinician(pool, { name: "Dr Colleague" });
  const conflict = { code: "23P01", constraint: "appointments_clinician_no_overlap" };
  const { rows: [{ id }] } = await insertVisit(pool, visit(doctorId, "16:30", "17:00"));
  await assert.rejects(() => insertVisit(pool, visit(doctorId, "16:45", "17:15")), conflict);
  await assert.rejects(() => insertVisit(pool, visit(doctorId, "16:00", "18:00")), conflict);
  await insertVisit(pool, visit(doctorId, "17:00", "17:30"));
  await insertVisit(pool, visit(doctorId, "16:00", "16:30"));
  await insertVisit(pool, visit(colleague, "16:30", "17:00"));
  await insertVisit(pool, visit(doctorId, "16:30", "17:00", "Cancelled"));
  await pool.query("UPDATE appointments SET status = 'Completed' WHERE id = $1", [id]);
  await assert.rejects(() => insertVisit(pool, visit(doctorId, "16:30", "17:00")), conflict, "a completed visit still occupies its time");
  await pool.query("UPDATE appointments SET status = 'Cancelled' WHERE id = $1", [id]);
  await insertVisit(pool, visit(doctorId, "16:30", "17:00"));
  await assert.rejects(() => pool.query("UPDATE appointments SET status = 'Booked' WHERE id = $1", [id]), conflict, "reopening cannot bypass the constraint");
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM appointments WHERE status <> 'Cancelled'")).rows[0].n, 4);
});

test("a schedule is stored whole or not at all", async (context) => {
  const { pool } = await createDatabase(context);
  const doctorId = await addClinician(pool);
  const incomplete = { code: "23514", constraint: "appointments_scheduled_range_consistent" };
  const { startAt, endAt } = visit(doctorId, "09:00", "09:30");
  await assert.rejects(() => insertVisit(pool, { doctorId, startAt, endAt: null }), incomplete);
  await assert.rejects(() => insertVisit(pool, { doctorId: null, startAt, endAt }), incomplete);
  await assert.rejects(() => insertVisit(pool, { doctorId, startAt, endAt: startAt }), incomplete);
  await assert.rejects(() => insertVisit(pool, { doctorId, startAt: endAt, endAt: startAt }), (error) => ["23514", "22000"].includes(error.code));
  await pool.query("INSERT INTO appointments (patient_name, specialist, date) VALUES ('Unscheduled Record', 'Cardiology', $1)", [startAt]);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM appointments")).rows[0].n, 1);
});

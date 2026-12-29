const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const { createPostgresIdempotencyStore } = require("../../src/data/idempotency-store");
const { createPostgresRepositories } = require("../../src/data/postgres-repositories");
const { patient, staff, startApi, visitBody } = require("./api");
const { addClinician, clinicDay, clinicTime, createDatabase, holdClinician, until } = require("./support");

const day = clinicDay();
const at = (from, to) => ({ startAt: clinicTime(day, from), endAt: clinicTime(day, to) });
const counts = async (pool) => (await pool.query("SELECT (SELECT COUNT(*)::int FROM appointments WHERE status <> 'Cancelled') AS visits, (SELECT COUNT(*)::int FROM appointment_events WHERE event_type = 'appointment.created') AS events")).rows[0];
const stored = async (pool, id) => (await pool.query("SELECT patient_id, doctor_id, start_at, end_at, date, status, notes, version FROM appointments WHERE id = $1", [id])).rows[0];
const newKey = () => `key-${crypto.randomUUID()}`;

async function fixture(context, options) {
  const database = await createDatabase(context);
  const { pool } = database;
  const [first, second] = await Promise.all([startApi(context, database, options), startApi(context, database)]);
  const doctorId = await addClinician(pool);
  return { database, pool, first, second, doctorId, alex: await patient(pool, "Alex Example"), blair: await patient(pool, "Blair Example"), admin: staff() };
}

test("two instances booking one time at the same moment create one visit and one event, every round", async (context) => {
  const { pool, first, second, alex, blair } = await fixture(context);
  for (let round = 1; round <= 10; round += 1) {
    const doctorId = await addClinician(pool);
    const body = visitBody({ doctorId, ...at("16:30", "17:00") });
    // Both have passed their own first check before either is allowed to write.
    const gate = await holdClinician(pool, doctorId);
    const requests = [first("POST", "/appointments", { as: alex.token, body, key: newKey() }), second("POST", "/appointments", { as: blair.token, body, key: newKey() })];
    await gate.waiting(2);
    await gate.release();
    const results = await Promise.all(requests);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    assert.equal(results.find((result) => result.status === 409).code, "APPOINTMENT_CONFLICT");
    assert.deepEqual(await counts(pool), { visits: round, events: round });
  }
});

test("hours replaced while a booking is waiting decide that booking", async (context) => {
  const { database, pool, first, doctorId, alex } = await fixture(context);
  const change = async (statements, finish) => {
    const gate = await holdClinician(pool, doctorId);
    const request = first("POST", "/appointments", { as: alex.token, body: visitBody({ doctorId, ...at("16:30", "17:00") }), key: newKey() });
    await gate.waiting(1);
    for (const sql of statements) await gate.client.query(sql, [doctorId]);
    await gate.release(finish);
    return request;
  };
  const close = "DELETE FROM doctor_availability WHERE doctor_id = $1";
  const refused = await change([close], "COMMIT");
  assert.deepEqual([refused.status, refused.code], [409, "DOCTOR_UNAVAILABLE"]);
  assert.deepEqual(await counts(pool), { visits: 0, events: 0 });
  await createPostgresRepositories(database.connect()).availability.replaceForDoctor(doctorId, Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, startTime: "08:00", endTime: "20:00" })));
  const moved = await change(["UPDATE doctors SET schedule_time_zone = 'UTC' WHERE id = $1"], "COMMIT");
  assert.equal(moved.code, "DOCTOR_UNAVAILABLE");
  await pool.query("UPDATE doctors SET schedule_time_zone = 'Australia/Melbourne'");
  assert.equal((await change([close], "ROLLBACK")).status, 201, "a change that rolled back never happened");
  assert.deepEqual(await counts(pool), { visits: 1, events: 1 });
});

test("hours changed after a booking wait for it, and leave the confirmed visit alone", async (context) => {
  const { pool, first, doctorId, alex, admin } = await fixture(context);
  const repositories = createPostgresRepositories(pool);
  let commit;
  const reached = new Promise((resolve) => {
    const paused = new Promise((go) => { commit = go; });
    const values = { patientName: "Alex Example", specialist: "General Practice", date: at("16:30", "17:00").startAt, status: "Booked", notes: "", patientId: alex.id, doctorId, ...at("16:30", "17:00") };
    repositories.booked = repositories.appointments.create(values, null, { settle: async () => { resolve(); await paused; } });
  });
  await reached;
  let replaced = false;
  const replacement = first("PUT", `/doctors/${doctorId}/availability`, { as: admin, body: [] }).then((result) => { replaced = true; return result; });
  await until(async () => (await pool.query("SELECT COUNT(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = 8471 AND NOT granted")).rows[0].n === 1, "the hours change waits");
  assert.equal(replaced, false);
  commit();
  const visit = await repositories.booked;
  assert.equal((await replacement).status, 200);
  assert.equal((await stored(pool, visit.id)).status, "Booked");
  // The old hours are gone, yet a note can be added and the visit can still be cancelled.
  assert.equal((await first("PUT", `/appointments/${visit.id}`, { as: alex.token, body: { notes: "Running late" } })).status, 200);
  assert.equal((await first("PUT", `/appointments/${visit.id}`, { as: alex.token, body: at("17:00", "17:30") })).status, 400);
  assert.equal((await first("PUT", `/appointments/${visit.id}`, { as: alex.token, body: { doctorId, ...at("17:00", "17:30") } })).code, "DOCTOR_UNAVAILABLE");
  assert.equal((await first("PUT", `/appointments/${visit.id}`, { as: alex.token, body: { status: "Cancelled" } })).body.status, "Cancelled");
});

test("a booking whose instance dies after the commit is replayed by another instance", async (context) => {
  let committed;
  const stuck = new Promise((resolve) => { committed = resolve; });
  // The visit has committed, then this instance never gets as far as answering.
  const wrap = (repositories) => ({ ...repositories, audit: { ...repositories.audit, append: () => { committed(); return new Promise(() => {}); } } });
  const { pool, first, second, doctorId, alex } = await fixture(context, { wrap });
  const request = { as: alex.token, body: visitBody({ doctorId, ...at("16:30", "17:00"), notes: "Bring results" }), key: newKey() };
  const lost = new AbortController();
  const unanswered = first("POST", "/appointments", { ...request, signal: lost.signal }).catch((error) => error.name);
  await stuck;
  lost.abort();
  assert.equal(await unanswered, "AbortError");
  assert.deepEqual(await counts(pool), { visits: 1, events: 1 });
  const replay = await second("POST", "/appointments", request);
  assert.deepEqual([replay.status, replay.headers.get("idempotency-replayed")], [201, "true"]);
  assert.equal(replay.body.id, (await pool.query("SELECT id FROM appointments")).rows[0].id);
  assert.deepEqual(await counts(pool), { visits: 1, events: 1 });
});

test("a key whose first request stalled can be taken over, and the stalled one cannot book too", async (context) => {
  const { pool, first, second, doctorId, alex } = await fixture(context);
  const request = { as: alex.token, body: visitBody({ doctorId, ...at("16:30", "17:00") }), key: newKey() };
  const gate = await holdClinician(pool, doctorId);
  const stalled = first("POST", "/appointments", request);
  await gate.waiting(1);
  assert.equal((await second("POST", "/appointments", request)).code, "IDEMPOTENCY_REQUEST_IN_PROGRESS");
  await pool.query("UPDATE idempotency_keys SET lease_expires_at = NOW() - INTERVAL '1 second'");
  const takeover = second("POST", "/appointments", request);
  await gate.waiting(2);
  await gate.release();
  const results = await Promise.all([stalled, takeover]);
  assert.deepEqual(results.map((result) => result.status), [409, 201]);
  assert.equal(results[0].code, "IDEMPOTENCY_REQUEST_IN_PROGRESS");
  assert.deepEqual(await counts(pool), { visits: 1, events: 1 });
  const replay = await first("POST", "/appointments", request);
  assert.deepEqual([replay.status, replay.body.id], [201, results[1].body.id]);
});

test("a booking that fails inside its transaction leaves nothing behind and frees its key", async (context) => {
  const { pool, first, second, doctorId, alex } = await fixture(context);
  const request = { as: alex.token, body: visitBody({ doctorId, ...at("16:30", "17:00") }), key: newKey() };
  await pool.query("CREATE FUNCTION refuse_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$; CREATE TRIGGER refuse BEFORE INSERT ON appointment_events FOR EACH ROW EXECUTE FUNCTION refuse_event()");
  assert.equal((await first("POST", "/appointments", request)).status, 500);
  assert.deepEqual(await counts(pool), { visits: 0, events: 0 });
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM idempotency_keys")).rows[0].n, 0);
  await pool.query("DROP TRIGGER refuse ON appointment_events");
  const retried = await second("POST", "/appointments", request);
  assert.deepEqual([retried.status, retried.headers.get("idempotency-replayed")], [201, null]);
  assert.deepEqual(await counts(pool), { visits: 1, events: 1 });
});

test("a key belongs to one account and one payload, and only success is remembered", async (context) => {
  const { pool, first, second, doctorId, alex, blair } = await fixture(context);
  const key = newKey();
  const outside = visitBody({ doctorId, ...at("21:00", "21:30") });
  assert.equal((await first("POST", "/appointments", { as: alex.token, key, body: { ...outside, startAt: "soon" } })).code, "VALIDATION_ERROR");
  assert.equal((await first("POST", "/appointments", { as: alex.token, key, body: outside })).code, "DOCTOR_UNAVAILABLE");
  const body = visitBody({ doctorId, ...at("09:00", "09:30") });
  const booked = await first("POST", "/appointments", { as: alex.token, key, body });
  assert.equal(booked.status, 201);
  // The same intention written in another key order is still the same request.
  const reordered = await second("POST", "/appointments", { as: alex.token, key, body: Object.fromEntries(Object.entries(body).reverse()) });
  assert.deepEqual([reordered.status, reordered.body, reordered.headers.get("idempotency-replayed")], [201, booked.body, "true"]);
  assert.equal((await second("POST", "/appointments", { as: alex.token, key, body: { ...body, ...at("10:00", "10:30") } })).code, "IDEMPOTENCY_KEY_REUSED");
  const other = await second("POST", "/appointments", { as: blair.token, key, body: { ...body, ...at("10:00", "10:30"), date: at("10:00", "10:30").startAt } });
  assert.equal(other.status, 201);
  assert.notEqual(other.body.id, booked.body.id);
  assert.equal((await first("POST", "/appointments", { as: alex.token, key: "short", body })).code, "IDEMPOTENCY_KEY_INVALID");
  // Without a key the booking still works, and a repeat meets the ordinary conflict.
  const plain = { as: alex.token, body: visitBody({ doctorId, ...at("11:00", "11:30") }) };
  assert.equal((await first("POST", "/appointments", plain)).status, 201);
  assert.equal((await first("POST", "/appointments", plain)).code, "APPOINTMENT_CONFLICT");
  assert.deepEqual(await counts(pool), { visits: 3, events: 3 });
});

test("ten simultaneous copies of one request make one visit, and a later copy replays it", async (context) => {
  const { pool, first, second, doctorId, alex } = await fixture(context);
  const request = { as: alex.token, body: visitBody({ doctorId, ...at("16:30", "17:00") }), key: newKey() };
  const results = await Promise.all(Array.from({ length: 10 }, (_, index) => (index % 2 ? first : second)("POST", "/appointments", request)));
  for (const result of results) assert.ok(result.status === 201 || result.code === "IDEMPOTENCY_REQUEST_IN_PROGRESS", JSON.stringify(result.body));
  assert.equal(results.filter((result) => result.status === 201 && !result.headers.get("idempotency-replayed")).length, 1);
  assert.equal(new Set(results.filter((result) => result.status === 201).map((result) => result.body.id)).size, 1);
  assert.equal((await second("POST", "/appointments", request)).headers.get("idempotency-replayed"), "true");
  assert.deepEqual(await counts(pool), { visits: 1, events: 1 });
});

test("after a key expires its stored outcome is removed and the time itself still prevents a second visit", async (context) => {
  const { pool, first, doctorId, alex } = await fixture(context);
  const request = { as: alex.token, body: visitBody({ doctorId, ...at("16:30", "17:00") }), key: newKey() };
  assert.equal((await first("POST", "/appointments", request)).status, 201);
  await pool.query("UPDATE idempotency_keys SET expires_at = NOW() - INTERVAL '1 second'");
  assert.equal((await first("POST", "/appointments", request)).code, "APPOINTMENT_CONFLICT");
  await first("POST", "/appointments", { ...request, key: newKey(), body: visitBody({ doctorId, ...at("09:00", "09:30") }) });
  await pool.query("UPDATE idempotency_keys SET expires_at = NOW() - INTERVAL '1 second'");
  assert.equal(await createPostgresIdempotencyStore(pool).prune(), 1);
  assert.deepEqual(await counts(pool), { visits: 2, events: 2 });
});

test("two staff edits of one copy: the first is kept and the second is told to reload", async (context) => {
  const { pool, first, second, doctorId, alex, admin } = await fixture(context);
  const visit = (await first("POST", "/appointments", { as: alex.token, body: visitBody({ doctorId, ...at("09:00", "09:30") }) })).body;
  const path = `/appointments/${visit.id}`;
  const gate = await holdClinician(pool, doctorId);
  // Neither names a version. They overlap in time, so one of them is still refused.
  const edits = [first("PUT", path, { as: admin, body: { notes: "From the desk" } }), second("PUT", path, { as: admin, body: { doctorId, ...at("10:00", "10:30") } })];
  await gate.waiting(2);
  await gate.release();
  const results = await Promise.all(edits);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  assert.equal(results.find((result) => result.status === 409).code, "APPOINTMENT_STALE");
  assert.equal((await stored(pool, visit.id)).version, 2);
  assert.equal((await first("PUT", path, { as: admin, body: { version: 1, notes: "Old copy" } })).code, "APPOINTMENT_STALE");
  assert.equal((await first("PUT", path, { as: admin, body: { version: 2, notes: "Fresh copy" } })).body.version, 3);
});

test("an edit already in progress cannot bring back a visit that was cancelled meanwhile", async (context) => {
  const { pool, first, second, doctorId, alex, admin } = await fixture(context);
  for (const [status, who, times] of [["Cancelled", alex.token, at("09:00", "09:30")], ["Completed", admin, at("12:00", "12:30")]]) {
    const visit = (await first("POST", "/appointments", { as: alex.token, body: visitBody({ doctorId, ...times }) })).body;
    const path = `/appointments/${visit.id}`;
    const gate = await holdClinician(pool, doctorId);
    const late = first("PUT", path, { as: admin, body: { doctorId, ...at("14:00", "14:30") } });
    await gate.waiting(1);
    assert.equal((await second("PUT", path, { as: who, body: { status } })).status, 200);
    await gate.release();
    assert.equal((await late).code, "APPOINTMENT_LIFECYCLE_INVALID");
    const row = await stored(pool, visit.id);
    assert.deepEqual([row.status, row.start_at.toISOString()], [status, times.startAt]);
    assert.equal((await first("PUT", path, { as: admin, body: { status: "Booked" } })).code, "APPOINTMENT_LIFECYCLE_INVALID");
  }
});

test("a refused move changes nothing, and ending a visit cannot carry other changes with it", async (context) => {
  const { pool, first, doctorId, alex, blair, admin } = await fixture(context);
  const colleague = await addClinician(pool);
  const book = async (as, id, times) => first("POST", "/appointments", { as, body: visitBody({ doctorId: id, ...times }) });
  const visit = (await book(alex.token, doctorId, at("16:30", "17:00"))).body;
  assert.equal((await book(blair.token, doctorId, at("16:45", "17:15"))).code, "APPOINTMENT_CONFLICT");
  const next = (await book(blair.token, doctorId, at("17:00", "17:30"))).body;
  assert.equal((await book(blair.token, colleague, at("16:30", "17:00"))).status, 201);
  const before = [await stored(pool, visit.id), await counts(pool)];
  const refused = await first("PUT", `/appointments/${visit.id}`, { as: admin, body: { doctorId, ...at("16:45", "17:15"), notes: "Should not be saved" } });
  assert.equal(refused.code, "APPOINTMENT_CONFLICT");
  assert.deepEqual([await stored(pool, visit.id), await counts(pool)], before);
  assert.equal((await book(blair.token, doctorId, at("16:30", "17:00"))).code, "APPOINTMENT_CONFLICT", "the original time is still held");

  assert.equal((await first("PUT", `/appointments/${visit.id}`, { as: alex.token, body: { status: "Completed" } })).code, "APPOINTMENT_LIFECYCLE_INVALID");
  const cancelled = await first("PUT", `/appointments/${visit.id}`, { as: alex.token, body: { status: "Cancelled", patientId: blair.id, doctorId: colleague, ...at("10:00", "10:30") } });
  assert.equal(cancelled.status, 200);
  const { status, version, ...unchanged } = await stored(pool, visit.id);
  assert.deepEqual([status, version], ["Cancelled", 2]);
  assert.deepEqual({ ...unchanged, status: "Booked", version: 1 }, before[0]);
  assert.equal((await book(blair.token, doctorId, at("16:30", "17:00"))).status, 201, "the cancelled time is free again");
  const completed = await first("PUT", `/appointments/${next.id}`, { as: admin, body: { status: "Completed", patientId: alex.id } });
  assert.deepEqual([completed.body.status, completed.body.patientId], ["Completed", blair.id]);
});

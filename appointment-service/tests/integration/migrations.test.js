const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { listMigrationFiles, runMigrations } = require("../../src/data/migrator");
const { createPostgresIdempotencyStore } = require("../../src/data/idempotency-store");
const { createDatabase, insertVisit, migrationsThrough } = require("./support");

const constraintsOf = async (pool, table = "appointments") => (await pool.query("SELECT conname, contype, convalidated, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = $1::regclass ORDER BY conname", [table])).rows;
const overlap = (constraints) => constraints.find((row) => row.conname === "appointments_clinician_no_overlap");
const slot = { startAt: "2031-02-03T00:00:00Z", endAt: "2031-02-03T00:30:00Z" };

test("a fresh database receives every migration once, and a second start applies none", async (context) => {
  const { pool } = await createDatabase(context, { migrate: false });
  const files = await listMigrationFiles();
  assert.deepEqual(await runMigrations(pool), files);
  assert.deepEqual(await runMigrations(pool), []);
  assert.deepEqual((await pool.query("SELECT name FROM schema_migrations ORDER BY name")).rows.map((row) => row.name), files);
  const constraints = await constraintsOf(pool);
  assert.equal(overlap(constraints).contype, "x");
  assert.match(overlap(constraints).definition, /EXCLUDE USING gist \(doctor_id WITH =, tstzrange\(start_at, end_at, '\[\)'::text\) WITH &&\)/);
  assert.match(overlap(constraints).definition, /status <> 'Cancelled'/);
  assert.equal(constraints.find((row) => row.conname === "appointments_scheduled_range_consistent").contype, "c");
});

test("an August database keeps its visits, hours and replay keys through the upgrade", async (context) => {
  const { pool } = await createDatabase(context, { migrate: false });
  assert.equal((await runMigrations(pool, await migrationsThrough(context, 11))).length, 11);
  const doctor = (await pool.query("INSERT INTO doctors (full_name, specialty, location, available_days) VALUES ('Dr August', 'Cardiology', 'Old Clinic', 'Monday') RETURNING id")).rows[0].id;
  await pool.query("INSERT INTO doctor_availability (doctor_id, day_of_week, start_time, end_time) VALUES ($1, 1, '09:00', '17:00')", [doctor]);
  await insertVisit(pool, { doctorId: doctor, ...slot });
  await insertVisit(pool, { doctorId: doctor, ...slot, status: "Cancelled" });
  await pool.query("INSERT INTO appointments (patient_name, specialist, date) VALUES ('Unscheduled Record', 'Cardiology', '2031-02-04T00:00:00Z')");
  await pool.query("INSERT INTO appointment_events (event_id, event_type, payload) VALUES (gen_random_uuid(), 'appointment.created', '{}')");
  await pool.query("INSERT INTO idempotency_keys (scope, operation, idempotency_key, request_fingerprint, response_status, response_body, expires_at) VALUES ('s', 'o', 'finished-key', repeat('a', 64), 201, '{\"id\":1}', NOW() + INTERVAL '1 hour'), ('s', 'o', 'stranded-key', repeat('a', 64), NULL, NULL, NOW() + INTERVAL '1 hour')");
  await pool.query("UPDATE idempotency_keys SET created_at = NOW() - INTERVAL '10 minutes'");
  const before = (await pool.query("SELECT id, patient_name, status, start_at, end_at, date FROM appointments ORDER BY id")).rows;

  assert.deepEqual((await runMigrations(pool)).map((name) => name.slice(0, 3)), ["012", "013", "014", "015"]);

  assert.deepEqual((await pool.query("SELECT id, patient_name, status, start_at, end_at, date FROM appointments ORDER BY id")).rows, before);
  assert.deepEqual((await pool.query("SELECT DISTINCT version FROM appointments")).rows, [{ version: 1 }]);
  // Old windows were compared with UTC clock text, and still are until someone changes them.
  assert.equal((await pool.query("SELECT schedule_time_zone FROM doctors")).rows[0].schedule_time_zone, "UTC");
  assert.equal((await pool.query("SELECT status FROM appointment_events")).rows[0].status, "pending");
  assert.equal((await constraintsOf(pool)).filter((row) => row.contype === "x").length, 1);
  const store = createPostgresIdempotencyStore(pool, { pruneProbability: 0 });
  const key = (name) => ({ scope: "s", operation: "o", key: name, fingerprint: "a".repeat(64), ttlSeconds: 60 });
  assert.deepEqual(await store.reserve(key("finished-key")), { state: "completed", status: 201, body: { id: 1 } });
  assert.equal((await store.reserve(key("stranded-key"))).state, "reserved");
});

test("a database that already has the December time-zone migration moves on without repeating it", async (context) => {
  const { pool } = await createDatabase(context, { migrate: false });
  await runMigrations(pool, await migrationsThrough(context, 12));
  await pool.query("INSERT INTO doctors (full_name, specialty, location, schedule_time_zone) VALUES ('Dr December', 'Skin Health', 'Clinic', 'Australia/Melbourne')");
  assert.deepEqual((await runMigrations(pool)).map((name) => name.slice(0, 3)), ["013", "014", "015"]);
  assert.equal((await pool.query("SELECT schedule_time_zone FROM doctors")).rows[0].schedule_time_zone, "Australia/Melbourne");
});

test("same-named constraints in another schema cannot leave this one unprotected", async (context) => {
  const { pool } = await createDatabase(context, { migrate: false });
  // Migration 004 looks the name up across the whole database, so this makes it skip.
  await pool.query("CREATE SCHEMA other; CREATE TABLE other.appointments (id INT, CONSTRAINT appointments_clinician_no_overlap CHECK (id > 0), CONSTRAINT appointments_scheduled_range_consistent CHECK (id < 100))");
  await runMigrations(pool, await migrationsThrough(context, 12));
  assert.equal(overlap(await constraintsOf(pool)), undefined, "the original defect should reproduce before migration 013");
  await runMigrations(pool);
  const constraints = await constraintsOf(pool);
  assert.equal(overlap(constraints).contype, "x");
  assert.ok(constraints.some((row) => row.conname === "appointments_scheduled_range_consistent" && row.contype === "c"));
  assert.equal((await constraintsOf(pool, "other.appointments")).length, 2);
});

test("visits that already overlap stop the upgrade instead of being hidden", async (context) => {
  const { pool } = await createDatabase(context, { migrate: false });
  await pool.query("CREATE SCHEMA other; CREATE TABLE other.appointments (id INT, CONSTRAINT appointments_clinician_no_overlap CHECK (id > 0))");
  await runMigrations(pool, await migrationsThrough(context, 12));
  const doctor = (await pool.query("INSERT INTO doctors (full_name, specialty, location) VALUES ('Dr Double', 'Cardiology', 'Clinic') RETURNING id")).rows[0].id;
  const first = (await insertVisit(pool, { doctorId: doctor, ...slot })).rows[0].id;
  await insertVisit(pool, { doctorId: doctor, ...slot });
  await assert.rejects(() => runMigrations(pool), { code: "23P01", message: /^Migration 013_/ });
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM appointments")).rows[0].n, 2);
  await pool.query("UPDATE appointments SET status = 'Cancelled' WHERE id = $1", [first]);
  assert.equal((await runMigrations(pool)).length, 3);
});

test("several instances starting at once migrate one database once, even with one connection each", async (context) => {
  const { pool, connect } = await createDatabase(context, { migrate: false });
  const contenders = Array.from({ length: 3 }, () => connect({ max: 1 }));
  const applied = await Promise.all(contenders.map((contender) => runMigrations(contender)));
  assert.equal(applied.flat().length, (await listMigrationFiles()).length);
  assert.equal(applied.filter((names) => names.length > 0).length, 1);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND objid = 8470 AND database = (SELECT oid FROM pg_database WHERE datname = current_database())")).rows[0].n, 0);
});

test("a failing migration rolls back, names its file, and releases the lock", async (context) => {
  const { connect } = await createDatabase(context, { migrate: false });
  const pool = connect({ max: 1 });
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "harbour-broken-"));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(path.join(directory, "001_good.sql"), "CREATE TABLE good (id INT);");
  await fs.writeFile(path.join(directory, "002_bad.sql"), "CREATE TABLE half_done (id INT); SELECT no_such_column FROM good;");
  await assert.rejects(() => runMigrations(pool, directory), /^Error: Migration 002_bad\.sql failed|Migration 002_bad\.sql failed/);
  const { rows } = await pool.query("SELECT to_regclass('good') IS NOT NULL AS good, to_regclass('half_done') IS NOT NULL AS half_done");
  assert.deepEqual(rows, [{ good: true, half_done: false }]);
  await fs.writeFile(path.join(directory, "002_bad.sql"), "CREATE TABLE half_done (id INT);");
  assert.deepEqual(await runMigrations(connect({ max: 1 }), directory), ["002_bad.sql"]);
});

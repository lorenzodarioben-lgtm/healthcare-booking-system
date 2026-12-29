const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Pool } = require("pg");
const { runMigrations } = require("../../src/data/migrator");
const { instantsFor, addDays, wallClock, weekdayOf } = require("../../src/domain/clinic-time");

const ZONE = "Australia/Melbourne";
const MIGRATIONS = path.join(__dirname, "..", "..", "src", "data", "migrations");

// There is no skip. Without a database these tests prove nothing, so a missing setting
// is a failure and a green run always means PostgreSQL really answered.
const target = process.env.TEST_DATABASE_URL;
if (!target) throw new Error("TEST_DATABASE_URL is required: point it at a disposable PostgreSQL server");

// Every test file works in databases it creates and drops itself, so nothing already
// in the server is read or changed, whichever database the URL names.
async function createDatabase(context, { migrate = true, max = 10 } = {}) {
  const name = `harbour_test_${crypto.randomBytes(8).toString("hex")}`;
  const admin = new Pool({ connectionString: target, max: 1, connectionTimeoutMillis: 5000 });
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(target);
  url.pathname = `/${name}`;
  const pools = [];
  const connect = (options = {}) => {
    const pool = new Pool({ connectionString: url.toString(), max, connectionTimeoutMillis: 5000, ...options });
    pool.on("error", () => {});
    pools.push(pool);
    return pool;
  };
  context.after(async () => {
    await Promise.all(pools.map((pool) => (pool.ended ? null : pool.end())));
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  });
  const pool = connect();
  if (migrate) await runMigrations(pool);
  return { name, url: url.toString(), pool, connect };
}

// A copy of the migrations up to and including one number, as an older release had them.
async function migrationsThrough(context, last) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "harbour-migrations-"));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  for (const file of await fs.readdir(MIGRATIONS)) if (Number(file.slice(0, 3)) <= last) await fs.copyFile(path.join(MIGRATIONS, file), path.join(directory, file));
  return directory;
}

async function addClinician(pool, { name = "Dr Test Clinician", windows = [[0, 6, "08:00", "20:00"]], timeZone = ZONE } = {}) {
  const { rows } = await pool.query("INSERT INTO doctors (full_name, specialty, location, schedule_time_zone) VALUES ($1, 'General Practice', 'Test Clinic', $2) RETURNING id", [name, timeZone]);
  for (const [from, to, start, end] of windows) for (let day = from; day <= to; day += 1) await pool.query("INSERT INTO doctor_availability (doctor_id, day_of_week, start_time, end_time) VALUES ($1, $2, $3, $4)", [rows[0].id, day, start, end]);
  return rows[0].id;
}

async function addPatient(pool, name = "Pat Example") {
  const { rows } = await pool.query("INSERT INTO patients (full_name, email) VALUES ($1, $2) RETURNING id", [name, `${crypto.randomUUID()}@example.test`]);
  return rows[0].id;
}

// A clinic day far enough ahead that no test depends on the date it runs on.
function clinicDay(daysAhead = 30) {
  return addDays(wallClock(Date.now(), ZONE).date, daysAhead);
}

function clinicTime(date, time, zone = ZONE) {
  const [first] = instantsFor(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), zone);
  return new Date(first).toISOString();
}

function insertVisit(client, { doctorId, startAt, endAt, status = "Booked", patientId = null }) {
  return client.query("INSERT INTO appointments (patient_name, specialist, date, status, patient_id, doctor_id, start_at, end_at) VALUES ('Pat Example', 'General Practice', $1, $2, $3, $4, $1, $5) RETURNING id", [startAt, status, patientId, doctorId, endAt]);
}

// Waits for a database condition instead of sleeping for a guessed time.
async function until(check, label, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) assert.fail(`Timed out waiting until ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// Holds a clinician's schedule lock so that writers queue behind it, then lets them go
// together. waiting(n) resolves once n sessions are provably blocked on that lock.
async function holdClinician(pool, doctorId) {
  const client = await pool.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(8471, $1)", [doctorId]);
  return {
    client,
    waiting: (count) => until(async () => (await pool.query("SELECT COUNT(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND classid = 8471 AND objid = $1 AND database = (SELECT oid FROM pg_database WHERE datname = current_database())", [doctorId])).rows[0].n >= count, `${count} writers wait for the clinician lock`),
    async release(statement = "COMMIT") { await client.query(statement); client.release(); }
  };
}

module.exports = { MIGRATIONS, ZONE, addClinician, addPatient, clinicDay, clinicTime, createDatabase, holdClinician, insertVisit, migrationsThrough, until, weekdayOf };

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");
const { createOpeningsService } = require("../../src/application/openings-service");
const { createPostgresRepositories } = require("../../src/data/postgres-repositories");
const { seedDemoVisits, seedDevelopmentData, seedDoctors } = require("../../src/data/seed");
const { ZONE, clinicTime, createDatabase } = require("./support");

const snapshot = async (pool) => ({
  doctors: (await pool.query("SELECT id, full_name, available_days, schedule_time_zone FROM doctors ORDER BY id")).rows,
  hours: (await pool.query("SELECT doctor_id, day_of_week, start_time, end_time FROM doctor_availability ORDER BY doctor_id, day_of_week, start_time")).rows,
  patients: (await pool.query("SELECT id, full_name, email, notes FROM patients ORDER BY id")).rows,
  visits: (await pool.query("SELECT id, patient_id, doctor_id, start_at, end_at, status, version FROM appointments ORDER BY id")).rows
});
// Any fixed moment works. This one is a Monday morning at the clinic.
const monday = Date.parse(clinicTime("2031-03-03", "07:00"));

test("seeding twice, or from two instances at once, changes nothing after the first time", async (context) => {
  const { pool, connect } = await createDatabase(context);
  await Promise.all([seedDevelopmentData(pool), seedDevelopmentData(connect())]);
  const first = await snapshot(pool);
  assert.equal(first.doctors.length, seedDoctors.length);
  assert.ok(first.doctors.every((doctor) => doctor.schedule_time_zone === ZONE));
  await seedDevelopmentData(pool);
  assert.deepEqual(await snapshot(pool), first);
});

test("a restart never restores what an administrator has changed or removed", async (context) => {
  const { pool } = await createDatabase(context);
  await seedDevelopmentData(pool);
  const { availability } = createPostgresRepositories(pool);
  const id = async (name) => (await pool.query("SELECT id FROM doctors WHERE full_name = $1", [name])).rows[0].id;
  await availability.replaceForDoctor(await id("Dr Mei Chen"), [{ dayOfWeek: 2, startTime: "10:00", endTime: "11:00" }], "Australia/Perth");
  await availability.replaceForDoctor(await id("Dr Sam Ellis"), []);
  await pool.query("UPDATE doctors SET full_name = 'Dr Renamed' WHERE full_name = 'Dr Ava Patel'");
  await pool.query("DELETE FROM patients WHERE email = 'noah.patel@example.test'");
  const edited = await snapshot(pool);
  await seedDevelopmentData(pool);
  assert.deepEqual(await snapshot(pool), edited);
});

test("demo visits repeat nothing, leave Dr Chen's 4:30 pm open and include one full day", async (context) => {
  const { pool } = await createDatabase(context);
  const { created } = await seedDemoVisits(pool, { now: monday });
  assert.ok(created > 50);
  const first = await snapshot(pool);
  assert.equal((await seedDemoVisits(pool, { now: monday })).created, 0);
  assert.deepEqual(await snapshot(pool), first);

  const service = createOpeningsService({ ...createPostgresRepositories(pool), now: () => monday });
  const named = (name) => first.doctors.find((doctor) => doctor.full_name === name).id;
  const range = { from: "2031-03-03", to: "2031-03-16", duration: 30 };
  const chen = await service.forDoctor(named("Dr Mei Chen"), range);
  const weekdays = chen.days.filter((day) => day.status !== "closed");
  assert.equal(weekdays.length, 10);
  for (const day of weekdays) assert.ok(day.slots.some((slot) => slot.startAt === clinicTime(day.date, "16:30")), day.date);
  const wong = await service.forDoctor(named("Dr Ruth Wong"), { ...range, duration: 15 });
  assert.equal(wong.days.find((day) => day.date === "2031-03-05").status, "full");
  assert.equal(wong.days.find((day) => day.date === "2031-03-07").status, "open");
});

test("the seed command refuses to run against production settings", async (context) => {
  const { pool, url } = await createDatabase(context);
  const { hostname, port, username, password, pathname } = new URL(url);
  const env = { ...process.env, ENV: "production", NODE_ENV: "production", DB_HOST: hostname, DB_PORT: port || "5432", DB_NAME: pathname.slice(1), DB_USER: decodeURIComponent(username), DB_PASSWORD: `${decodeURIComponent(password)}-padded-to-pass-length`, JWT_SECRET: "x".repeat(20) + "integration-only-secret" };
  const result = spawnSync(process.execPath, [path.join(__dirname, "..", "..", "src", "cli", "seed.js"), "--demo-visits"], { env, encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to seed production data/);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM doctors")).rows[0].n, 0);
});

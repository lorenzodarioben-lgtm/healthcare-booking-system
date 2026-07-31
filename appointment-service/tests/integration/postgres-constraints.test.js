const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const { Pool } = require("pg");
const { runMigrations } = require("../../src/data/migrator");
const { createPostgresRepositories } = require("../../src/data/postgres-repositories");

const integrationTest = process.env.TEST_DATABASE_URL ? test : test.skip;

function quoteIdentifier(value) {
  return `"${value.replace(/"/g, '""')}"`;
}

function scopedPool(pool, schema) {
  const searchPath = `SET search_path TO ${quoteIdentifier(schema)}, public`;
  async function connect() {
    const client = await pool.connect();
    await client.query(searchPath);
    return client;
  }
  return {
    async query(text, parameters) {
      const client = await connect();
      try {
        return await client.query(text, parameters);
      } finally {
        client.release();
      }
    },
    connect
  };
}

integrationTest("PostgreSQL migrations enforce appointment overlap and schedule consistency", async (context) => {
  const rawPool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const schema = `appointment_integration_${crypto.randomUUID().replaceAll("-", "")}`;
  const schemaIdentifier = quoteIdentifier(schema);
  await rawPool.query(`CREATE SCHEMA ${schemaIdentifier}`);
  context.after(async () => {
    await rawPool.query(`DROP SCHEMA IF EXISTS ${schemaIdentifier} CASCADE`);
    await rawPool.end();
  });

  const pool = scopedPool(rawPool, schema);
  await runMigrations(pool);
  const doctor = await pool.query("INSERT INTO doctors (full_name, specialty, location) VALUES ($1, $2, $3) RETURNING id", ["Dr Jordan Lee", "Cardiology", "Harbour Clinic"]);
  const patient = await pool.query("INSERT INTO patients (full_name, email) VALUES ($1, $2) RETURNING id", ["Morgan Shaw", "morgan.integration@example.test"]);
  const values = { patientName: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", status: "Booked", notes: "", patientId: patient.rows[0].id, doctorId: doctor.rows[0].id, startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T10:30:00.000Z" };
  const repositories = createPostgresRepositories(pool);

  const created = await repositories.appointments.create(values);
  assert.equal(created.doctorId, doctor.rows[0].id);
  await assert.rejects(() => pool.query("INSERT INTO appointments (patient_name, specialist, date, status, doctor_id, start_at, end_at) VALUES ($1, $2, $3, 'Booked', $4, $5, $6)", ["Another Patient", "Cardiology", "2030-01-07T10:15:00.000Z", doctor.rows[0].id, "2030-01-07T10:15:00.000Z", "2030-01-07T10:45:00.000Z"]), { code: "23P01", constraint: "appointments_clinician_no_overlap" });
  await assert.rejects(() => pool.query("INSERT INTO appointments (patient_name, specialist, date, status, doctor_id, start_at) VALUES ($1, $2, $3, 'Booked', $4, $5)", ["Broken Schedule", "Cardiology", "2030-01-08T10:00:00.000Z", doctor.rows[0].id, "2030-01-08T10:00:00.000Z"]), { code: "23514", constraint: "appointments_scheduled_range_consistent" });
});

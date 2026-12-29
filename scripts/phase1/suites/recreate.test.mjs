// Takes the whole stack down, keeping its volumes, and brings it back.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { clinicDay, interval, openClient, visitBody } from "../lib/client.mjs";

const client = openClient();
const { urls, expect, one, db, stack } = client;
after(() => client.close());

test("G5 recreating every container keeps bookings, edits and changed hours, and seeds nothing again", async (t) => {
  const staff = await client.staff();
  const patient = await client.register(urls.raceA, "Recreate Patient");
  const doctorId = await client.clinician(staff);
  const book = (from, to) =>
    expect(201, urls.raceA, "POST", "/appointments", {
      as: patient,
      body: visitBody({ doctorId, ...interval(clinicDay(36), from, to) }),
    });
  const { body: visit } = await book("09:00", "09:30");
  // An administrator's change to a seeded clinician must survive the restart too.
  const seeded = await one(
    "SELECT id FROM doctors WHERE full_name = 'Dr Sofia Malik'",
  );
  await expect(200, urls.api, "PUT", `/doctors/${seeded.id}/availability`, {
    as: staff,
    body: [{ dayOfWeek: 1, startTime: "10:00", endTime: "11:00" }],
  });
  const snapshot = async () => {
    const tables = {};
    for (const table of [
      "appointments",
      "doctors",
      "doctor_availability",
      "patients",
      "users",
      "schema_migrations",
      "development_seed_log",
    ]) {
      const { rows } = await db.query(
        `SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`,
      );
      tables[table] = {
        rows: rows.length,
        digest: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
      };
    }
    return tables;
  };
  const before = await snapshot();
  await stack.must(["down", "--timeout", "15"], { timeoutMs: 120000 });
  await stack.must(["up", "--detach", "--no-build", "--wait"], {
    timeoutMs: 240000,
  });
  assert.deepEqual(await snapshot(), before);
  const again = await client.signIn(urls.api, patient.email, patient.password);
  const list = await expect(
    200,
    `${urls.gateway}/api`,
    "GET",
    "/appointments?pageSize=100",
    { as: again },
  );
  assert.deepEqual(list.body, [visit]);
  await book("10:00", "10:30");
  t.diagnostic(
    `containers removed and recreated; ${Object.entries(before)
      .map(([name, { rows }]) => `${name} ${rows}`)
      .join(", ")} unchanged`,
  );
});

const assert = require("node:assert/strict");
const test = require("node:test");
const { addDays } = require("../../src/domain/clinic-time");
const { patient, staff, startApi } = require("./api");
const { addClinician, clinicDay, clinicTime, createDatabase, insertVisit } = require("./support");

test("lists page, filter, sort and stay private over far more visits than one page holds", async (context) => {
  const database = await createDatabase(context);
  const { pool } = database;
  const api = await startApi(context, database);
  const [alex, blair] = [await patient(pool, "Alex Example"), await patient(pool, "Blair Example")];
  const doctors = [await addClinician(pool), await addClinician(pool)];
  const day = clinicDay();
  // Inserted out of order. Both clinicians share start times, so ties have to be broken.
  const times = Array.from({ length: 60 }, (_, index) => ({ date: addDays(day, (index * 7) % 30), time: `${9 + (index % 2)}:00`.padStart(5, "0") }));
  for (const [index, { date, time }] of times.entries()) {
    const startAt = clinicTime(date, time);
    await insertVisit(pool, { doctorId: doctors[index < 30 ? 0 : 1], patientId: index % 3 ? alex.id : blair.id, startAt, endAt: new Date(Date.parse(startAt) + 1800000).toISOString(), status: index % 10 === 0 ? "Cancelled" : "Booked" });
  }
  const page = async (query, as = staff()) => { const result = await api("GET", `/appointments?${query}`, { as }); return { items: result.body, ...JSON.parse(result.headers.get("x-pagination")) }; };
  const all = async (query, as) => {
    const items = [];
    for (let number = 1, total = 1; number <= total; number += 1) { const result = await page(`${query}&page=${number}&pageSize=7`, as); total = result.totalPages; items.push(...result.items); }
    return items;
  };

  const everything = await all("sort=scheduledAtAsc");
  assert.equal(everything.length, 60);
  assert.equal(new Set(everything.map((visit) => visit.id)).size, 60);
  const order = (items) => items.map((visit) => [visit.startAt, visit.id]);
  assert.deepEqual(order(everything), order(everything).sort((left, right) => left[0].localeCompare(right[0]) || left[1] - right[1]));
  assert.deepEqual(order(await all("sort=scheduledAtDesc")), order(everything).reverse());

  assert.equal((await all("status=Cancelled")).length, 6);
  const own = await all("sort=scheduledAtAsc", alex.token);
  assert.equal(own.length, 40);
  assert.ok(own.every((visit) => visit.patientId === alex.id));
  assert.equal((await all(`doctorId=${doctors[1]}`, blair.token)).length, 10);
  assert.equal((await all("q=Blair", alex.token)).length, 0);
  assert.equal((await all("q=%25")).length, 0, "a percent sign is text, not a wildcard");

  // from is included and to is not, to the exact instant.
  const [first] = everything;
  const following = everything.find((visit) => visit.startAt > first.startAt);
  const window = await all(`from=${first.startAt}&to=${following.startAt}`);
  assert.ok(window.length > 0 && window.every((visit) => visit.startAt === first.startAt));
  const beyond = await page("page=99&pageSize=7");
  assert.deepEqual([beyond.items, beyond.total], [[], 60]);
  assert.equal((await api("GET", "/appointments?pageSize=101", { as: staff() })).status, 400);
});

test("staff can search the audit trail and read people from a real database", async (context) => {
  const database = await createDatabase(context);
  const api = await startApi(context, database);
  const as = staff();
  const person = { fullName: "Robin Example", email: "robin@example.test", dateOfBirth: "1984-02-29" };
  const created = await api("POST", "/patients", { as, body: person });
  assert.deepEqual([created.status, created.body.dateOfBirth], [201, "1984-02-29"]);
  assert.equal((await api("GET", "/patients?q=robin", { as })).body[0].dateOfBirth, "1984-02-29");
  assert.equal((await api("POST", "/patients", { as, body: { ...person, email: "r2@example.test", dateOfBirth: "2027-02-29" } })).code, "VALIDATION_ERROR");
  const audit = await api("GET", "/audit-events?action=patient.record.created", { as });
  assert.equal(audit.status, 200);
  assert.deepEqual(audit.body.map((event) => [event.id, event.targetId]), [[1, String(created.body.id)]]);
  const doctor = await api("POST", "/doctors", { as, body: { fullName: "Dr Notes", specialty: "General Practice", location: "Clinic", notes: "Staff only" } });
  assert.equal(doctor.body.notes, "Staff only");
  const seen = await api("GET", `/doctors/${doctor.body.id}`);
  assert.equal("notes" in seen.body, false);
  assert.equal((await api("GET", `/doctors/${doctor.body.id}`, { as })).body.notes, "Staff only");
});

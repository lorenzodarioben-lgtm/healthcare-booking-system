const assert = require("node:assert/strict");
const test = require("node:test");
const { addDays, wallClock } = require("../../src/domain/clinic-time");
const { patient, staff, startApi, visitBody } = require("./api");
const { ZONE, addClinician, addPatient, clinicDay, clinicTime, createDatabase, insertVisit, weekdayOf } = require("./support");

const HALF_HOUR = 30 * 60000;
const local = (instant) => { const { minutes } = wallClock(instant, ZONE); return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`; };
const booking = (doctorId, startAt, minutes = 30, extra = {}) => visitBody({ doctorId, startAt, endAt: new Date(Date.parse(startAt) + minutes * 60000).toISOString(), ...extra });

test("one 9 to 11 window with a 9:45 to 10:15 visit offers 9:00, 9:15, 10:15 and 10:30, and only those can be booked", async (context) => {
  const database = await createDatabase(context);
  const api = await startApi(context, database);
  const alex = await patient(database.pool);
  const day = clinicDay();
  // Each start is tried against a clinician of its own, so no write affects another.
  const fixture = async () => {
    const doctorId = await addClinician(database.pool, { windows: [[weekdayOf(day), weekdayOf(day), "09:00", "11:00"]] });
    await insertVisit(database.pool, { doctorId, startAt: clinicTime(day, "09:45"), endAt: clinicTime(day, "10:15") });
    return doctorId;
  };
  const { body } = await api("GET", `/doctors/${await fixture()}/openings?from=${day}&to=${day}&duration=30`);
  const offered = body.days[0].slots.map((slot) => local(slot.startAt));
  assert.deepEqual(offered, ["09:00", "09:15", "10:15", "10:30"]);
  for (const time of ["08:45", "09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30", "10:45", "11:00"]) {
    const result = await api("POST", "/appointments", { as: alex.token, body: booking(await fixture(), clinicTime(day, time)) });
    assert.equal(result.status, offered.includes(time) ? 201 : 409, time);
    if (result.status === 409) assert.equal(result.code, ["08:45", "10:45", "11:00"].includes(time) ? "DOCTOR_UNAVAILABLE" : "APPOINTMENT_CONFLICT", time);
  }
});

// The clinic days on which Melbourne's clocks next change, found rather than written down.
function clockChanges() {
  const offset = (date) => (Date.parse(`${date}T00:00:00Z`) - Date.parse(clinicTime(date, "00:00"))) / 60000;
  const found = {};
  for (let date = clinicDay(2), end = addDays(date, 400); date < end; date = addDays(date, 1)) {
    const change = offset(addDays(date, 1)) - offset(date);
    if (change) found[change > 0 ? "forward" : "back"] ??= date;
  }
  return found;
}

test("on both daylight-saving Sundays the write accepts every offered start and no other", async (context) => {
  const database = await createDatabase(context);
  const api = await startApi(context, database);
  const alex = await patient(database.pool);
  const doctorId = await addClinician(database.pool, { windows: [[0, 0, "00:30", "06:00"]] });
  const { forward, back } = clockChanges();
  assert.ok(forward && back);
  for (const [day, expected] of [[forward, 17], [back, 21]]) {
    const { body } = await api("GET", `/doctors/${doctorId}/openings?from=${day}&to=${day}&duration=30`);
    const offered = body.days[0].slots.map((slot) => slot.startAt);
    assert.equal(offered.length, expected, day);
    assert.equal(new Set(offered.map(local)).size, offered.length, "no printed time appears twice");
    if (day === forward) assert.ok(!offered.some((start) => local(start).startsWith("02:")), "2 am does not exist");
    const first = Date.parse(clinicTime(day, "00:00"));
    let accepted = 0;
    for (let start = first; start < first + 8 * 3600000; start += HALF_HOUR / 2) {
      const startAt = new Date(start).toISOString();
      const result = await api("POST", "/appointments", { as: alex.token, body: booking(doctorId, startAt) });
      assert.equal(result.status, offered.includes(startAt) ? 201 : 409, `${day} ${startAt}`);
      if (result.status !== 201) continue;
      accepted += 1;
      await database.pool.query("DELETE FROM appointments WHERE id = $1", [result.body.id]);
    }
    assert.equal(accepted, offered.length);
  }
});

test("openings follow bookings, moves, cancellations, hours and the clinician's time zone at once", async (context) => {
  const database = await createDatabase(context);
  const api = await startApi(context, database);
  const alex = await patient(database.pool);
  const admin = staff();
  const day = clinicDay();
  const doctorId = await addClinician(database.pool, { windows: [[0, 6, "09:00", "12:00"]] });
  const open = async () => (await api("GET", `/doctors/${doctorId}/openings?from=${day}&to=${day}&duration=30`)).body.days[0].slots.map((slot) => local(slot.startAt));
  const nine = clinicTime(day, "09:00");
  const visit = (await api("POST", "/appointments", { as: alex.token, body: booking(doctorId, nine) })).body;
  assert.ok(!(await open()).includes("09:00"));
  const moved = await api("PUT", `/appointments/${visit.id}`, { as: alex.token, body: { version: visit.version, doctorId, startAt: clinicTime(day, "11:00"), endAt: clinicTime(day, "11:30") } });
  assert.equal(moved.status, 200);
  assert.ok((await open()).includes("09:00") && !(await open()).includes("11:00"));
  assert.equal((await api("PUT", `/appointments/${visit.id}`, { as: alex.token, body: { status: "Cancelled" } })).status, 200);
  assert.ok((await open()).includes("11:00"));

  await api("PUT", `/doctors/${doctorId}/availability`, { as: admin, body: [{ dayOfWeek: weekdayOf(day), startTime: "13:00", endTime: "14:00" }] });
  assert.deepEqual(await open(), ["13:00", "13:15", "13:30"]);
  assert.equal((await api("POST", "/appointments", { as: alex.token, body: booking(doctorId, nine) })).code, "DOCTOR_UNAVAILABLE");
  await api("PUT", `/doctors/${doctorId}/availability?timeZone=UTC`, { as: admin, body: [{ dayOfWeek: weekdayOf(day), startTime: "00:00", endTime: "01:00" }] });
  const { body } = await api("GET", `/doctors/${doctorId}/openings?from=${day}&to=${day}&duration=60`);
  assert.equal(body.timeZone, "UTC");
  assert.deepEqual(body.days[0].slots, [{ startAt: `${day}T00:00:00.000Z`, endAt: `${day}T01:00:00.000Z` }]);
  assert.equal((await api("PUT", `/doctors/${doctorId}/availability?timeZone=%2B10:00`, { as: admin, body: [] })).status, 400);
  assert.equal((await api("PUT", `/doctors/${doctorId}/availability`, { as: admin, body: [] })).status, 200);
  assert.equal((await api("GET", `/doctors/${doctorId}/openings`)).body.hoursPublished, false);
});

test("public openings reveal no visit, and a full or impossible request is described, not hidden", async (context) => {
  const database = await createDatabase(context);
  const api = await startApi(context, database);
  const day = clinicDay();
  const doctorId = await addClinician(database.pool, { windows: [[0, 6, "09:00", "10:00"]] });
  const patientId = await addPatient(database.pool, "Very Private Person");
  const { rows: [{ id }] } = await insertVisit(database.pool, { doctorId, patientId, startAt: clinicTime(day, "09:00"), endAt: clinicTime(day, "10:00") });
  const full = await api("GET", `/doctors/${doctorId}/openings?from=${day}&to=${addDays(day, 1)}`);
  assert.deepEqual(full.body.days.map((entry) => entry.status), ["full", "open"]);
  assert.deepEqual(Object.keys(full.body).sort(), ["cadenceMinutes", "days", "doctorId", "durationMinutes", "hoursPublished", "timeZone", "today"]);
  assert.ok(!/private|patient|notes/i.test(JSON.stringify(full.body)));
  const past = addDays(clinicDay(0), -7);
  assert.equal((await api("GET", `/doctors/${doctorId}/openings?from=${past}&to=${past}`)).body.days[0].status, "past");
  const other = await patient(database.pool);
  const excluding = `/doctors/${doctorId}/openings?from=${day}&to=${day}&excludeAppointmentId=${id}`;
  assert.equal((await api("GET", excluding)).status, 401);
  assert.equal((await api("GET", excluding, { as: other.token })).status, 404);
  assert.equal((await api("GET", excluding, { as: staff() })).body.days[0].status, "open");
  for (const query of ["duration=20", "duration=135", "from=2027-02-29", `from=${day}&to=${addDays(day, 42)}`, `from=${day}&to=${addDays(day, -1)}`, `to=${day}`, "unknown=1"]) {
    assert.equal((await api("GET", `/doctors/${doctorId}/openings?${query}`)).code, "VALIDATION_ERROR", query);
  }
  assert.equal((await api("GET", "/doctors/999999/openings")).status, 404);
});

test("the next openings are bounded, in the order asked for, and all bookable", async (context) => {
  const database = await createDatabase(context);
  const api = await startApi(context, database);
  const alex = await patient(database.pool);
  const busy = await addClinician(database.pool, { windows: [[0, 6, "09:00", "10:00"]] });
  const quiet = await addClinician(database.pool, { windows: [] });
  const { body } = await api("GET", `/openings?doctorIds=${quiet},999999,${busy}&duration=30&perDoctor=4`);
  assert.deepEqual(body.map((entry) => entry.doctorId), [quiet, busy]);
  assert.deepEqual([body[0].hoursPublished, body[0].next], [false, []]);
  assert.equal(body[1].next.length, 4);
  assert.deepEqual([...body[1].next].sort((left, right) => left.startAt.localeCompare(right.startAt)), body[1].next);
  assert.equal((await api("POST", "/appointments", { as: alex.token, body: visitBody({ doctorId: busy, ...body[1].next[0] }) })).status, 201);
  for (const query of ["", "doctorIds=1;2", `doctorIds=${Array.from({ length: 31 }, (_, index) => index + 1)}`, "doctorIds=1&perDoctor=13"]) assert.equal((await api("GET", `/openings?${query}`)).status, 400, query);
});

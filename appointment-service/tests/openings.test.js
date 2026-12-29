const assert = require("node:assert/strict");
const test = require("node:test");
const { createApp } = require("../src/app");
const { createAppointmentService } = require("../src/application/appointment-service");
const { createOpeningsService } = require("../src/application/openings-service");
const { appointmentUpdateSchema } = require("../src/http/schemas");

const zone = "Australia/Melbourne";
const now = Date.parse("2027-03-15T00:00:00Z");
const visit = { id: 9, patientId: 3, patientName: "Alex Morgan", specialist: "General Practice", doctorId: 1, status: "Booked", notes: "", date: "2027-03-18T05:30:00.000Z", startAt: "2027-03-18T05:30:00.000Z", endAt: "2027-03-18T06:00:00.000Z" };
const doctor = { id: 1, fullName: "Dr Mei Chen", specialty: "General Practice", location: "Harbour Clinic", availableDays: ["Thursday"], notes: "Staff only", timeZone: zone };
const windows = [{ dayOfWeek: 4, startTime: "13:00:00", endTime: "17:00:00" }];

function repositories(overrides = {}) {
  return {
    appointments: { list: async () => [visit], findById: async (id) => (id === 9 ? { ...visit } : null), hasConflict: async () => false, update: async (id, values) => ({ ...values, id }), ...overrides },
    doctors: { findById: async (id) => (id === 1 ? doctor : null), list: async () => [doctor] },
    patients: { findById: async (id) => ({ id, fullName: "Alex Morgan" }), list: async () => [] },
    availability: { listForDoctor: async () => windows }
  };
}
const openings = () => createOpeningsService({ ...repositories(), now: () => now });
const thursday = { from: "2027-03-18", to: "2027-03-18", duration: 30 };
const starts = (result) => result.days[0].slots.map((slot) => slot.startAt);

test("free slots hide a booked time and say nothing about who holds it", async () => {
  const result = await openings().forDoctor(1, thursday);
  assert.equal(result.timeZone, zone);
  assert.ok(!starts(result).includes(visit.startAt));
  assert.ok(!JSON.stringify(result).match(/Alex|patient/i));
});

test("only the visit's owner or staff can ask what is free without it", async () => {
  const query = { ...thursday, excludeAppointmentId: 9 };
  await assert.rejects(() => openings().forDoctor(1, query), { status: 401 });
  await assert.rejects(() => openings().forDoctor(1, query, { role: "patient", patientId: 4 }), { status: 404 });
  assert.ok(starts(await openings().forDoctor(1, query, { role: "patient", patientId: 3 })).includes(visit.startAt));
  assert.ok(starts(await openings().forDoctor(1, query, { role: "admin" })).includes(visit.startAt));
});

test("closed, full and open days are reported as different things", async () => {
  const service = createOpeningsService({ ...repositories({ list: async () => [{ ...visit, startAt: "2027-03-18T02:00:00Z", endAt: "2027-03-18T06:00:00Z" }] }), now: () => now });
  const result = await service.forDoctor(1, { from: "2027-03-17", to: "2027-03-25", duration: 30 });
  assert.deepEqual(result.days.map((day) => day.status), ["closed", "full", "closed", "closed", "closed", "closed", "closed", "closed", "open"]);
});

test("next openings respect the earliest instant and skip unknown clinicians", async () => {
  const result = await openings().next({ doctorIds: [1, 77], duration: 30, from: "2027-03-18T05:15:00.000Z", perDoctor: 2 });
  assert.equal(result.length, 1);
  // 4:15 and 4:30 pm both meet the booked visit, so the search moves to next Thursday.
  assert.deepEqual(result[0].next.map((slot) => slot.startAt), ["2027-03-25T02:00:00.000Z", "2027-03-25T02:15:00.000Z"]);
});

test("a terminal change cannot move a visit to another patient, clinician or time", async () => {
  let saved;
  const service = createAppointmentService({ ...repositories({ update: async (id, values) => { saved = values; return { ...values, id }; } }), audit: { actions: {}, record: async () => {} } });
  await service.update(9, { status: "Cancelled", patientId: 4, patientName: "Someone Else", doctorId: 2, startAt: "2027-03-19T00:00:00Z" }, { role: "patient", patientId: 3 });
  assert.deepEqual({ ...saved, id: 9 }, { ...visit, status: "Cancelled" });
});

test("a patient cannot file an unscheduled record under another patient", async () => {
  let saved;
  const service = createAppointmentService({ ...repositories({ create: async (values) => { saved = values; return { id: 1, ...values }; } }), audit: { actions: {}, record: async () => {} } });
  await service.create({ patientName: "Alex Morgan", specialist: "General Practice", date: visit.date, patientId: 44 }, { role: "patient", patientId: 3 });
  assert.equal(saved.patientId, 3);
});

test("the HTTP routes validate bounds and keep staff notes out of public responses", async (context) => {
  const app = createApp({ config: { environment: "test", corsOrigin: "http://localhost", trustProxy: false, logging: { enabled: false }, auth: { enabled: false }, redis: { enabled: false }, rateLimit: { enabled: false }, rabbitmq: { enabled: false }, idempotency: { enabled: true, ttlSeconds: 60 }, outbox: {} }, repositories: repositories() });
  const server = app.listen(0);
  context.after(() => server.close());
  const get = async (path) => { const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`); return { status: response.status, body: await response.json() }; };
  for (const path of ["/doctors/1/openings?duration=20", "/doctors/1/openings?from=2027-02-30", "/doctors/1/openings?from=2027-01-01&to=2027-06-01", "/openings", "/openings?doctorIds=1;drop"]) assert.equal((await get(path)).status, 400, path);
  assert.equal((await get("/doctors/5/openings")).status, 404);
  assert.equal((await get("/openings?doctorIds=1")).status, 200);
  for (const path of ["/doctors", "/doctors/1"]) { const { body } = await get(path); assert.ok(!JSON.stringify(body).includes("Staff only"), path); }
});

test("an edit made from an old copy is refused, and one that names nothing is invalid", async () => {
  const stored = { ...visit, version: 4 };
  const update = async (id, values, { expectedVersion }) => (expectedVersion === stored.version ? { ...stored, ...values, version: 5 } : null);
  const service = createAppointmentService({ ...repositories({ findById: async () => ({ ...stored }), update }), now: () => now });
  await assert.rejects(() => service.update(9, { version: 3, notes: "Late" }, { role: "admin" }), { code: "APPOINTMENT_STALE", statusCode: 409 });
  assert.equal((await service.update(9, { version: 4, notes: "In time" }, { role: "admin" })).notes, "In time");
  assert.equal(appointmentUpdateSchema.safeParse({}).success, false);
  assert.equal(appointmentUpdateSchema.safeParse({ version: 4 }).success, false);
});

test("a partial edit supplies no defaults, and a stored record can be sent back whole", () => {
  assert.deepEqual(appointmentUpdateSchema.parse({ status: "Cancelled" }), { status: "Cancelled" });
  const unscheduled = { id: 9, version: 1, patientName: "Alex Morgan", specialist: "General Practice", date: visit.date, status: "Booked", notes: "", patientId: null, doctorId: null, startAt: null, endAt: null };
  assert.equal(appointmentUpdateSchema.safeParse(unscheduled).success, true);
  assert.equal(appointmentUpdateSchema.safeParse({ startAt: visit.startAt }).success, false);
});

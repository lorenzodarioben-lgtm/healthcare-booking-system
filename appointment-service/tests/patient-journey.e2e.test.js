const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createApp } = require("../src/app");

function createJourneyRepositories(slot) {
  const appointments = [];
  const patients = [];
  const users = [];
  const doctors = [{ id: 1, fullName: "Dr Maya Chen", specialty: "General practice", location: "Northside Clinic", availableDays: ["Monday"], notes: "" }];
  return {
    users: { findByEmail: async (email) => users.find((user) => user.email === email) || null, create: async (values) => { const value = { id: users.length + 1, ...values }; users.push(value); return value; } },
    patients: { list: async () => patients, findById: async (id) => patients.find((patient) => patient.id === Number(id)) || null, create: async (values) => { const value = { id: patients.length + 1, ...values }; patients.push(value); return value; } },
    doctors: { list: async () => doctors, findById: async (id) => doctors.find((doctor) => doctor.id === Number(id)) || null, create: async (values) => ({ id: doctors.length + 1, ...values }) },
    availability: { listForDoctor: async () => [slot], replaceForDoctor: async (_id, slots) => slots },
    appointments: {
      list: async () => appointments,
      findById: async (id) => appointments.find((appointment) => appointment.id === Number(id)) || null,
      create: async (values) => { const value = { id: appointments.length + 1, ...values }; appointments.push(value); return value; },
      update: async (id, values) => { const value = appointments.find((appointment) => appointment.id === Number(id)); return value ? Object.assign(value, values) : null; },
      remove: async (id) => { const index = appointments.findIndex((appointment) => appointment.id === Number(id)); return index >= 0 && Boolean(appointments.splice(index, 1)); },
      hasConflict: async (doctorId, startAt, endAt, excludeId) => appointments.some((appointment) => Number(appointment.id) !== Number(excludeId) && appointment.status !== "Cancelled" && Number(appointment.doctorId) === Number(doctorId) && appointment.startAt < endAt && appointment.endAt > startAt),
      summary: async () => ({ total: appointments.length, booked: appointments.filter((appointment) => appointment.status === "Booked").length, completed: 0, cancelled: appointments.filter((appointment) => appointment.status === "Cancelled").length })
    }
  };
}

function futureSlot() {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 7);
  start.setUTCHours(9, 0, 0, 0);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  return { start, end, availability: { dayOfWeek: start.getUTCDay(), startTime: "08:00", endTime: "17:00" } };
}

let server;
let baseUrl;

before(async () => {
  const { availability } = futureSlot();
  const app = createApp({
    config: { appName: "Patient journey test", environment: "test", corsOrigin: "http://localhost", trustProxy: false, logging: { enabled: false }, redis: { enabled: false }, rateLimit: { enabled: false }, rabbitmq: { enabled: false }, auth: { enabled: true, jwtSecret: "patient-journey-test-secret-that-is-long-enough", jwtTtl: "1h" } },
    repositories: createJourneyRepositories(availability),
    database: { query: async () => ({}) }
  });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});

after(async () => new Promise((resolve) => server.close(resolve)));

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers: { "content-type": "application/json", ...(options.headers || {}) } });
  return { response, body: response.status === 204 ? null : await response.json() };
}

test("patient HTTP journey registers, books, reschedules, cancels, and cannot enter administration", async () => {
  const directory = await request("/doctors");
  assert.equal(directory.response.status, 200);
  assert.equal(directory.body[0].fullName, "Dr Maya Chen");

  const registration = await request("/auth/register", { method: "POST", body: JSON.stringify({ fullName: "Jordan Patel", email: "jordan@example.test", password: "correct-horse-battery-staple", phone: "+61 400 000 001", dateOfBirth: "1990-05-14" }) });
  assert.equal(registration.response.status, 201);
  assert.equal(registration.body.user.role, "patient");
  const authorization = { authorization: `Bearer ${registration.body.token}` };

  const adminBoundary = await request("/patients", { headers: authorization });
  assert.equal(adminBoundary.response.status, 403);
  assert.equal(adminBoundary.body.error.code, "FORBIDDEN");

  const first = futureSlot();
  const booking = await request("/appointments", { method: "POST", headers: authorization, body: JSON.stringify({ patientName: "Jordan Patel", specialist: "General practice", date: first.start.toISOString(), doctorId: 1, startAt: first.start.toISOString(), endAt: first.end.toISOString(), status: "Booked", notes: "" }) });
  assert.equal(booking.response.status, 201);
  assert.equal(booking.body.patientName, "Jordan Patel");
  assert.equal(booking.body.doctorId, 1);

  const second = futureSlot();
  second.start.setUTCDate(second.start.getUTCDate() + 7);
  second.end.setUTCDate(second.end.getUTCDate() + 7);
  const rescheduled = await request(`/appointments/${booking.body.id}`, { method: "PUT", headers: authorization, body: JSON.stringify({ ...booking.body, date: second.start.toISOString(), startAt: second.start.toISOString(), endAt: second.end.toISOString(), status: "Booked" }) });
  assert.equal(rescheduled.response.status, 200);
  assert.equal(rescheduled.body.startAt, second.start.toISOString());

  const cancelled = await request(`/appointments/${booking.body.id}`, { method: "PUT", headers: authorization, body: JSON.stringify({ ...rescheduled.body, status: "Cancelled" }) });
  assert.equal(cancelled.response.status, 200);
  assert.equal(cancelled.body.status, "Cancelled");
  const history = await request("/appointments?status=Cancelled", { headers: authorization });
  assert.equal(history.response.status, 200);
  assert.equal(history.body.length, 1);
});

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createApp } = require("../src/app");

function createMemoryRepositories() {
  const appointments = [
    {
      id: 1,
      patientName: "Amelia Shaw",
      specialist: "Cardiology",
      date: "2026-08-12T09:00:00.000Z",
      status: "Booked",
      notes: "",
    },
  ];
  const patients = [
    {
      id: 1,
      fullName: "Amelia Shaw",
      email: "amelia@example.test",
      phone: "",
      dateOfBirth: "",
      notes: "",
    },
  ];
  const doctors = [
    {
      id: 1,
      fullName: "Dr Ruth Wong",
      specialty: "Cardiology",
      location: "Harbour Clinic",
      availableDays: ["Monday", "Wednesday"],
      notes: "",
    },
  ];
  const makeRepository = (rows) => ({
    list: async () => rows,
    findById: async (id) => rows.find((item) => item.id === Number(id)) || null,
    create: async (values) => {
      const item = { id: rows.length + 1, ...values };
      rows.push(item);
      return item;
    },
  });
  return {
    appointments: {
      ...makeRepository(appointments),
      update: async (id, values) => {
        const item = appointments.find((entry) => entry.id === Number(id));
        if (!item) return null;
        Object.assign(item, values);
        return item;
      },
      remove: async (id) => {
        const index = appointments.findIndex((item) => item.id === Number(id));
        if (index < 0) return false;
        appointments.splice(index, 1);
        return true;
      },
      summary: async () => ({
        total: appointments.length,
        booked: appointments.filter((item) => item.status === "Booked").length,
        completed: 0,
        cancelled: 0,
      }),
    },
    patients: makeRepository(patients),
    doctors: makeRepository(doctors),
  };
}

let server;
let baseUrl;
before(async () => {
  const app = createApp({
    config: { appName: "Test API", environment: "test" },
    repositories: createMemoryRepositories(),
    database: { query: async () => ({}) },
  });
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});
after(async () => new Promise((resolve) => server.close(resolve)));
async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { "content-type": "application/json", ...(options.headers || {}) },
  });
  return {
    response,
    body: response.status === 204 ? null : await response.json(),
  };
}

test("composed application exposes health and readiness boundaries", async () => {
  const health = await request("/health");
  assert.equal(health.response.status, 200);
  assert.equal(health.body.appName, "Test API");
  assert.equal(health.body.database, "connected");
  assert.equal(health.body.redis, "disabled");
  assert.equal(health.body.messaging, "disabled");
  assert.deepEqual(health.body.outbox, {
    enabled: false,
    pending: 0,
    failed: 0,
  });
  const ready = await request("/ready");
  assert.deepEqual(ready.body, {
    status: "ready",
    checks: { database: "connected" },
  });
});
test("readiness returns a stable service-unavailable contract when the database is down", async () => {
  const app = createApp({
    config: { appName: "Test API", environment: "test" },
    repositories: createMemoryRepositories(),
    database: {
      query: async () => {
        throw new Error("connection string must not escape");
      },
    },
  });
  let temporary;
  await new Promise((resolve) => {
    temporary = app.listen(0, "127.0.0.1", resolve);
  });
  const response = await fetch(
    `http://127.0.0.1:${temporary.address().port}/ready`,
  );
  const body = await response.json();
  await new Promise((resolve) => temporary.close(resolve));
  assert.equal(response.status, 503);
  assert.equal(body.error.code, "DATABASE_UNAVAILABLE");
  assert.equal(
    body.error.message,
    "Database connectivity is temporarily unavailable",
  );
});
test("API responses carry browser hardening headers even when bypassing the proxy", async () => {
  const { response } = await request("/health");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(
    response.headers.get("cross-origin-opener-policy"),
    "same-origin",
  );
  assert.equal(
    response.headers.get("permissions-policy"),
    "camera=(), geolocation=(), microphone=()",
  );
  assert.equal(response.headers.get("x-frame-options"), "DENY");
});
test("CORS permits the supported request headers and exposes operational response metadata", async () => {
  const app = createApp({
    config: {
      appName: "Test API",
      environment: "test",
      corsOrigin: "https://portal.example.test",
    },
    repositories: createMemoryRepositories(),
    database: { query: async () => ({}) },
  });
  let temporary;
  await new Promise((resolve) => {
    temporary = app.listen(0, "127.0.0.1", resolve);
  });
  const response = await fetch(
    `http://127.0.0.1:${temporary.address().port}/health`,
    { headers: { origin: "https://portal.example.test" } },
  );
  await new Promise((resolve) => temporary.close(resolve));
  assert.equal(
    response.headers.get("access-control-allow-origin"),
    "https://portal.example.test",
  );
  assert.match(
    response.headers.get("access-control-expose-headers"),
    /X-Request-Id/,
  );
  assert.match(
    response.headers.get("access-control-expose-headers"),
    /X-Pagination/,
  );
});
test("appointment controller delegates validated workflow to the service", async () => {
  const created = await request("/appointments", {
    method: "POST",
    body: JSON.stringify({
      patientName: "Kai Mendoza",
      specialist: "Cardiology",
      date: "2026-08-13T09:00:00.000Z",
    }),
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.status, "Booked");
  const list = await request(
    "/appointments?page=1&pageSize=1&sort=scheduledAtAsc",
  );
  assert.equal(list.body.length, 1);
  assert.deepEqual(JSON.parse(list.response.headers.get("x-pagination")), {
    page: 1,
    pageSize: 1,
    total: 2,
    totalPages: 2,
  });
});
test("invalid payloads and unknown resources use stable API errors", async () => {
  const invalid = await request("/appointments", {
    method: "POST",
    body: "{}",
  });
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.body.error.code, "VALIDATION_ERROR");
  const unknownField = await request("/appointments", {
    method: "POST",
    body: JSON.stringify({
      patientName: "Kai Mendoza",
      specialist: "Cardiology",
      date: "2026-08-13T09:00:00.000Z",
      priorityOverride: true,
    }),
  });
  assert.equal(unknownField.response.status, 400);
  assert.match(unknownField.body.error.fields.body, /Unrecognized key/);
  const partialSchedule = await request("/appointments", {
    method: "POST",
    body: JSON.stringify({
      patientName: "Kai Mendoza",
      specialist: "Cardiology",
      date: "2026-08-13T09:00:00.000Z",
      doctorId: 1,
    }),
  });
  assert.equal(partialSchedule.response.status, 400);
  assert.equal(
    partialSchedule.body.error.fields.doctorId,
    "doctorId, startAt and endAt must be supplied together",
  );
  const unexpectedQuery = await request("/appointments?include=private");
  assert.equal(unexpectedQuery.response.status, 400);
  assert.match(unexpectedQuery.body.error.fields.query, /Unrecognized key/);
  const missing = await request("/appointments/99");
  assert.equal(missing.response.status, 404);
  assert.equal(missing.body.error.code, "NOT_FOUND");
});
test("directory resources and specialist projection retain API capabilities", async () => {
  const doctors = await request("/doctors");
  assert.equal(doctors.body[0].fullName, "Dr Ruth Wong");
  const specialists = await request("/specialists");
  assert.equal(specialists.body[0].specialty, "Cardiology");
});
test("schemas reject invalid route parameters and produce a public response contract", async () => {
  const invalid = await request("/appointments/not-an-id");
  assert.equal(invalid.response.status, 400);
  assert.match(invalid.body.error.fields.id, /expected number, received nan/i);
  const appointment = await request("/appointments/1");
  assert.match(appointment.body.date, /^2026-08-12T09:00:00\.000Z$/);
});
test("a visit stored before years were limited can be read, but a new one is refused", () => {
  const { appointmentResponseSchema, schedulingRequestSchema } = require("../src/http/schemas");
  const visit = { patientName: "Old Record", specialist: "Cardiology", status: "Booked", notes: "" };
  for (const date of ["0206-04-18T00:00:00.000Z", "2300-01-01T00:00:00.000Z"]) {
    assert.equal(appointmentResponseSchema.parse({ ...visit, id: 1, date: new Date(date) }).date, date);
    assert.equal(schedulingRequestSchema.safeParse({ ...visit, date }).success, false);
  }
});
test("metrics endpoint exports request and database metrics in Prometheus format", async () => {
  await fetch(`${baseUrl}/does-not-exist-random-probe-9911`);
  const response = await fetch(`${baseUrl}/metrics`);
  const text = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/plain/);
  assert.match(text, /healthcare_http_requests_total/);
  assert.match(text, /healthcare_database_connected/);
  assert.equal(text.includes("does-not-exist-random-probe-9911"), false);
  assert.match(text, /route="unmatched"/);
});
test("production error contract does not expose infrastructure details", async () => {
  const app = createApp({
    config: { appName: "Test API", environment: "production" },
    repositories: {
      ...createMemoryRepositories(),
      appointments: {
        ...createMemoryRepositories().appointments,
        list: async () => {
          throw new Error("database password rejected");
        },
      },
    },
    database: { query: async () => ({}) },
  });
  let temporary;
  await new Promise((resolve) => {
    temporary = app.listen(0, "127.0.0.1", resolve);
  });
  const response = await fetch(
    `http://127.0.0.1:${temporary.address().port}/appointments`,
  );
  const body = await response.json();
  await new Promise((resolve) => temporary.close(resolve));
  assert.equal(response.status, 500);
  assert.equal(body.error.message, "An unexpected error occurred");
  assert.equal("detail" in body.error, false);
});

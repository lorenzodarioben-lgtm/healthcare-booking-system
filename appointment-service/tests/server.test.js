process.env.APP_NAME = "Appointment Service Test";
process.env.ENV = "test";
process.env.DB_HOST = "postgres-test";
process.env.DB_NAME = "healthcare_test";
process.env.DB_USER = "test-postgres-user";
process.env.DB_PASSWORD = "test-postgres-password";
process.env.HOSTNAME = "appointment-service-test-pod";
process.env.REDIS_ENABLED = "false";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.AUTH_ENABLED = "true";
process.env.AUTH_REQUIRED_FOR_CRUD = "false";
process.env.DEMO_ADMIN_USER = "test-demo-admin-user";
process.env.DEMO_ADMIN_PASSWORD = "test-demo-admin-password";
process.env.JWT_SECRET = "test-only-long-random-jwt-secret";
process.env.NOTIFICATION_URL = "http://notification-service-test:4000";
process.env.RABBITMQ_ENABLED = "false";

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const {
  app,
  parseAppointmentId,
  pool,
  validateAppointmentPayload,
  validateDoctorPayload,
  validatePatientPayload
} = require("../server");

const appointmentRows = [
  {
    id: 1,
    patientName: "John Smith",
    specialist: "Cardiologist",
    date: "2026-04-15 10:00 AM",
    status: "Booked",
    notes: ""
  },
  {
    id: 2,
    patientName: "Sarah Lee",
    specialist: "Dermatologist",
    date: "2026-04-16 02:30 PM",
    status: "Booked",
    notes: ""
  },
  {
    id: 3,
    patientName: "Michael Brown",
    specialist: "Neurologist",
    date: "2026-04-17 09:15 AM",
    status: "Booked",
    notes: ""
  }
];

const patientRows = [
  {
    id: 1,
    fullName: "John Smith",
    email: "john.smith@example.local",
    phone: "0400 111 222",
    dateOfBirth: "1985-03-12",
    notes: "Seed patient from original appointment data"
  },
  {
    id: 2,
    fullName: "Sarah Lee",
    email: "sarah.lee@example.local",
    phone: "0400 333 444",
    dateOfBirth: "1990-07-25",
    notes: "Seed patient from original appointment data"
  }
];

const doctorRows = [
  {
    id: 1,
    fullName: "Dr Emily Carter",
    specialty: "Cardiologist",
    location: "Melbourne Clinic",
    availableDays: "Monday,Wednesday,Friday",
    notes: "Seed doctor for demo specialist list"
  },
  {
    id: 2,
    fullName: "Dr James Wilson",
    specialty: "Dermatologist",
    location: "Skin Health Centre",
    availableDays: "Tuesday,Thursday",
    notes: "Seed doctor for demo specialist list"
  }
];

let server;
let baseUrl;

function normaliseSql(sql) {
  return String(sql).replace(/\s+/g, " ").trim();
}

function isMutatingSql(sql) {
  return /^(ALTER|CREATE|DELETE|DROP|INSERT|TRUNCATE|UPDATE)\b/i.test(sql);
}

function countByStatus(status) {
  return appointmentRows.filter((appointment) => appointment.status === status).length;
}

async function fakeQuery(sql, params = []) {
  const normalised = normaliseSql(sql);

  if (isMutatingSql(normalised)) {
    throw new Error(`Mutating SQL is disabled in automated tests: ${normalised}`);
  }

  if (normalised === "SELECT 1") {
    return { rows: [{ result: 1 }], rowCount: 1 };
  }

  if (normalised.includes('COUNT(*)::int AS "totalAppointments"')) {
    return {
      rows: [
        {
          totalAppointments: appointmentRows.length,
          uniqueSpecialists: new Set(appointmentRows.map((appointment) => appointment.specialist)).size,
          bookedAppointments: countByStatus("Booked"),
          cancelledAppointments: countByStatus("Cancelled"),
          completedAppointments: countByStatus("Completed")
        }
      ],
      rowCount: 1
    };
  }

  if (normalised.includes('COUNT(*)::int AS "total"')) {
    return {
      rows: [
        {
          total: appointmentRows.length,
          uniqueSpecialists: new Set(appointmentRows.map((appointment) => appointment.specialist)).size,
          booked: countByStatus("Booked"),
          completed: countByStatus("Completed"),
          cancelled: countByStatus("Cancelled")
        }
      ],
      rowCount: 1
    };
  }

  if (normalised.includes("FROM appointments") && normalised.includes("WHERE id = $1")) {
    const id = Number(params[0]);
    const row = appointmentRows.find((appointment) => appointment.id === id);
    return {
      rows: row ? [row] : [],
      rowCount: row ? 1 : 0
    };
  }

  if (normalised.includes("FROM appointments") && normalised.includes("ORDER BY id")) {
    return {
      rows: appointmentRows,
      rowCount: appointmentRows.length
    };
  }

  if (normalised.includes("FROM patients") && normalised.includes("WHERE id = $1")) {
    const id = Number(params[0]);
    const row = patientRows.find((patient) => patient.id === id);
    return {
      rows: row ? [row] : [],
      rowCount: row ? 1 : 0
    };
  }

  if (normalised.includes("FROM patients") && normalised.includes("ORDER BY id")) {
    return {
      rows: patientRows,
      rowCount: patientRows.length
    };
  }

  if (normalised.includes("FROM doctors") && normalised.includes("WHERE id = $1")) {
    const id = Number(params[0]);
    const row = doctorRows.find((doctor) => doctor.id === id);
    return {
      rows: row ? [row] : [],
      rowCount: row ? 1 : 0
    };
  }

  if (normalised.includes("FROM doctors") && normalised.includes("ORDER BY id")) {
    return {
      rows: doctorRows,
      rowCount: doctorRows.length
    };
  }

  throw new Error(`Unhandled SQL in automated test fake: ${normalised}`);
}

async function requestJson(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  return {
    response,
    body: await response.json()
  };
}

before(async () => {
  pool.query = fakeQuery;

  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  await pool.end();
});

test("parseAppointmentId accepts positive numeric ids only", () => {
  assert.equal(parseAppointmentId("1"), 1);
  assert.equal(parseAppointmentId("0"), null);
  assert.equal(parseAppointmentId("-3"), null);
  assert.equal(parseAppointmentId("abc"), null);
});

test("validateAppointmentPayload reports missing required fields", () => {
  const result = validateAppointmentPayload({});

  assert.deepEqual(result.values, {
    patientName: "",
    specialist: "",
    date: "",
    status: "Booked",
    notes: ""
  });
  assert.ok(result.validationErrors.includes("patientName is required"));
  assert.ok(result.validationErrors.includes("specialist is required"));
  assert.ok(result.validationErrors.includes("date is required"));
});

test("validatePatientPayload reports invalid patient details", () => {
  const result = validatePatientPayload({ fullName: "A", email: "not-an-email" });

  assert.ok(result.validationErrors.includes("fullName must be at least 2 characters"));
  assert.ok(result.validationErrors.includes("email must be a valid email address"));
});

test("validateDoctorPayload reports missing doctor details", () => {
  const result = validateDoctorPayload({ fullName: "A" });

  assert.ok(result.validationErrors.includes("fullName must be at least 2 characters"));
  assert.ok(result.validationErrors.includes("specialty is required"));
  assert.ok(result.validationErrors.includes("location is required"));
});

test("GET /live returns process liveness without a database dependency", async () => {
  const { response, body } = await requestJson("/live");

  assert.equal(response.status, 200);
  assert.equal(body.status, "alive");
  assert.equal(body.podName, "appointment-service-test-pod");
  assert.equal(typeof body.uptimeSeconds, "number");
});

test("GET /health reports app config and database connectivity", async () => {
  const { response, body } = await requestJson("/health");

  assert.equal(response.status, 200);
  assert.equal(body.status, "OK");
  assert.equal(body.appName, "Appointment Service Test");
  assert.equal(body.environment, "test");
  assert.equal(body.database, "connected");
  assert.equal(body.dbHost, "postgres-test");
});

test("GET /ready reports readiness when the database check succeeds", async () => {
  const { response, body } = await requestJson("/ready");

  assert.equal(response.status, 200);
  assert.equal(body.status, "ready");
  assert.equal(body.database, "connected");
});

test("auth endpoints issue and verify a demo admin token", async () => {
  const status = await requestJson("/auth/status");
  assert.equal(status.response.status, 200);
  assert.equal(status.body.enabled, true);
  assert.equal(status.body.authRequiredForCrud, false);
  assert.equal(status.body.redisSessions.enabled, true);
  assert.equal(status.body.redisSessions.redisBacked, true);

  const failedLogin = await requestJson("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username: "test-demo-admin-user", password: "wrong" })
  });
  assert.equal(failedLogin.response.status, 401);

  const login = await requestJson("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username: "test-demo-admin-user", password: "test-demo-admin-password" })
  });
  assert.equal(login.response.status, 200);
  assert.equal(login.body.tokenType, "Bearer");
  assert.equal(typeof login.body.token, "string");

  const verify = await requestJson("/auth/verify", {
    headers: { Authorization: `Bearer ${login.body.token}` }
  });
  assert.equal(verify.response.status, 200);
  assert.equal(verify.body.valid, true);
  assert.equal(verify.body.subject, "test-demo-admin-user");
  assert.equal(verify.body.role, "admin");
});

test("Redis session endpoints report safe status when Redis is disabled in tests", async () => {
  const status = await requestJson("/auth/session/status");

  assert.equal(status.response.status, 200);
  assert.equal(status.body.enabled, true);
  assert.equal(status.body.redisBacked, true);
  assert.equal(status.body.authenticated, false);
  assert.equal(status.body.redis.enabled, false);
  assert.equal(status.body.redis.connected, false);

  const invalidLogin = await requestJson("/auth/session/login", {
    method: "POST",
    body: JSON.stringify({ username: "test-demo-admin-user", password: "wrong" })
  });

  assert.equal(invalidLogin.response.status, 401);

  const redisUnavailableLogin = await requestJson("/auth/session/login", {
    method: "POST",
    body: JSON.stringify({ username: "test-demo-admin-user", password: "test-demo-admin-password" })
  });

  assert.equal(redisUnavailableLogin.response.status, 503);
  assert.equal(redisUnavailableLogin.body.redisBacked, true);
  assert.equal(redisUnavailableLogin.body.failOpen, false);

  const logoutWithoutSession = await requestJson("/auth/session/logout", {
    method: "POST",
    body: JSON.stringify({})
  });

  assert.equal(logoutWithoutSession.response.status, 400);
});

test("protected admin endpoint requires a valid bearer token", async () => {
  const unauthorised = await requestJson("/admin/system-summary");
  assert.equal(unauthorised.response.status, 401);

  const login = await requestJson("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username: "test-demo-admin-user", password: "test-demo-admin-password" })
  });

  const authorised = await requestJson("/admin/system-summary", {
    headers: { Authorization: `Bearer ${login.body.token}` }
  });

  assert.equal(authorised.response.status, 200);
  assert.equal(authorised.body.auth.enabled, true);
  assert.equal(authorised.body.auth.currentRole, "admin");
  assert.equal(authorised.body.services.databaseHost, "postgres-test");
});

test("GET /appointments returns the original demo appointments from the test fixture", async () => {
  const { response, body } = await requestJson("/appointments");

  assert.equal(response.status, 200);
  assert.equal(body.length, 3);
  assert.deepEqual(
    body.map((appointment) => appointment.patientName),
    ["John Smith", "Sarah Lee", "Michael Brown"]
  );
});

test("GET /appointments/:id returns a single appointment or a clear error", async () => {
  const found = await requestJson("/appointments/1");
  assert.equal(found.response.status, 200);
  assert.equal(found.body.patientName, "John Smith");

  const missing = await requestJson("/appointments/999");
  assert.equal(missing.response.status, 404);
  assert.equal(missing.body.error, "Appointment not found");

  const invalid = await requestJson("/appointments/not-a-number");
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.body.error, "Invalid appointment id");
});

test("POST /appointments validation fails before any database write", async () => {
  const { response, body } = await requestJson("/appointments", {
    method: "POST",
    body: JSON.stringify({})
  });

  assert.equal(response.status, 400);
  assert.equal(body.error, "Invalid appointment request");
  assert.ok(body.details.includes("patientName is required"));
  assert.ok(body.details.includes("specialist is required"));
  assert.ok(body.details.includes("date is required"));
});

test("GET /patients returns seeded patient records from the test fixture", async () => {
  const { response, body } = await requestJson("/patients");

  assert.equal(response.status, 200);
  assert.equal(body.length, 2);
  assert.equal(body[0].fullName, "John Smith");
  assert.equal(body[0].email, "john.smith@example.local");
});

test("GET /patients/:id returns one patient or a clear error", async () => {
  const found = await requestJson("/patients/1");
  assert.equal(found.response.status, 200);
  assert.equal(found.body.fullName, "John Smith");

  const missing = await requestJson("/patients/999");
  assert.equal(missing.response.status, 404);
  assert.equal(missing.body.error, "Patient not found");
});

test("POST /patients validation fails before any database write", async () => {
  const { response, body } = await requestJson("/patients", {
    method: "POST",
    body: JSON.stringify({})
  });

  assert.equal(response.status, 400);
  assert.equal(body.error, "Invalid patient request");
  assert.ok(body.details.includes("fullName is required"));
  assert.ok(body.details.includes("email is required"));
});

test("GET /doctors returns seeded doctor records from the test fixture", async () => {
  const { response, body } = await requestJson("/doctors");

  assert.equal(response.status, 200);
  assert.equal(body.length, 2);
  assert.equal(body[0].fullName, "Dr Emily Carter");
  assert.deepEqual(body[0].availableDays, ["Monday", "Wednesday", "Friday"]);
});

test("GET /doctors/:id returns one doctor or a clear error", async () => {
  const found = await requestJson("/doctors/1");
  assert.equal(found.response.status, 200);
  assert.equal(found.body.fullName, "Dr Emily Carter");

  const missing = await requestJson("/doctors/999");
  assert.equal(missing.response.status, 404);
  assert.equal(missing.body.error, "Doctor not found");
});

test("POST /doctors validation fails before any database write", async () => {
  const { response, body } = await requestJson("/doctors", {
    method: "POST",
    body: JSON.stringify({})
  });

  assert.equal(response.status, 400);
  assert.equal(body.error, "Invalid doctor request");
  assert.ok(body.details.includes("fullName is required"));
  assert.ok(body.details.includes("specialty is required"));
});

test("GET /specialists returns the static specialist list with Redis disabled", async () => {
  const { response, body } = await requestJson("/specialists");

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-cache"), "BYPASS");
  assert.equal(body.length, 4);
  assert.equal(body[0].name, "Dr Emily Carter");
});

test("GET /cache/status reports Redis disabled in the test environment", async () => {
  const { response, body } = await requestJson("/cache/status");

  assert.equal(response.status, 200);
  assert.equal(body.enabled, false);
  assert.equal(body.connected, false);
  assert.equal(body.cachedEndpoint, "/specialists");
  assert.equal(body.lastError, "Redis disabled by REDIS_ENABLED");
});

test("GET /rate-limit/status reports disabled rate limiting in the test environment", async () => {
  const { response, body } = await requestJson("/rate-limit/status");

  assert.equal(response.status, 200);
  assert.equal(body.enabled, false);
  assert.equal(body.failOpen, true);
  assert.equal(body.redisEnabled, false);
  assert.equal(body.redisConnected, false);
  assert.equal(body.windowSeconds, 60);
  assert.equal(body.maxRequests, 30);
  assert.ok(body.protectedRoutes.some((route) => route.method === "POST" && route.path === "/appointments"));
});

test("GET /queue/status reports RabbitMQ disabled in the test environment", async () => {
  const { response, body } = await requestJson("/queue/status");

  assert.equal(response.status, 200);
  assert.equal(body.enabled, false);
  assert.equal(body.connected, false);
  assert.equal(body.failOpen, true);
  assert.equal(body.queue, "appointment.notifications");
  assert.equal(body.lastError, "RabbitMQ disabled by RABBITMQ_ENABLED");
});

test("GET /stats returns dashboard counts from the test fixture", async () => {
  const { response, body } = await requestJson("/stats");

  assert.equal(response.status, 200);
  assert.equal(body.totalAppointments, 3);
  assert.equal(body.uniqueSpecialists, 3);
  assert.equal(body.bookedAppointments, 3);
  assert.equal(body.cancelledAppointments, 0);
  assert.equal(body.completedAppointments, 0);
  assert.equal(body.databaseStatus, "connected");
});

test("GET /metrics exposes Prometheus-style appointment and database metrics", async () => {
  const response = await fetch(`${baseUrl}/metrics`);
  const body = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/plain/);
  assert.match(body, /healthcare_appointments_total 3/);
  assert.match(body, /healthcare_appointments_booked 3/);
  assert.match(body, /healthcare_database_connected 1/);
  assert.match(body, /healthcare_process_uptime_seconds /);
});

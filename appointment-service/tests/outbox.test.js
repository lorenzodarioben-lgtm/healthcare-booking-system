const assert = require("node:assert/strict");
const test = require("node:test");
const { appointmentCreatedEvent, appointmentEventPayload } = require("../src/application/appointment-events");
const { createAppointmentService } = require("../src/application/appointment-service");
const { createOutboxDispatcher } = require("../src/application/outbox-dispatcher");
const { createMemoryOutbox, createPostgresOutbox } = require("../src/data/outbox");
const { createPostgresRepositories } = require("../src/data/postgres-repositories");

const storedRow = { id: 42, patient_name: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", status: "Booked", notes: "Private clinical note", patient_id: 3, doctor_id: 2, start_at: "2030-01-07T10:00:00.000Z", end_at: "2030-01-07T10:30:00.000Z" };
const scheduledValues = { patientName: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", status: "Booked", notes: "Private clinical note", patientId: 3, doctorId: 2, startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T10:30:00.000Z" };

function recordingPool({ failOn } = {}) {
  const statements = [];
  const client = {
    query: async (text, params) => {
      const sql = String(text).replace(/\s+/g, " ").trim();
      statements.push({ sql, params });
      if (failOn && sql.startsWith(failOn)) throw new Error("write rejected");
      if (sql.startsWith("SELECT 1 FROM appointments")) return { rows: [], rowCount: 0 };
      if (sql.startsWith("INSERT INTO appointments")) return { rows: [storedRow], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release: () => statements.push({ sql: "RELEASE" })
  };
  return { statements, pool: { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) } };
}

function publisherStub({ enabled = true, failAfter = Infinity } = {}) {
  const published = [];
  return {
    published,
    status: () => ({ enabled }),
    publish: async (type, payload, options) => {
      if (published.length >= failAfter) return { published: false, reason: "unavailable" };
      published.push({ type, payload, eventId: options?.eventId });
      return { published: true };
    }
  };
}

test("the appointment and its pending event are written in one transaction", async () => {
  const { pool, statements } = recordingPool();
  await createPostgresRepositories(pool).appointments.create(scheduledValues, appointmentCreatedEvent);
  const order = statements.map((entry) => entry.sql.split(" ").slice(0, 3).join(" "));
  assert.deepEqual(order.filter((sql) => sql === "BEGIN" || sql === "COMMIT" || sql.startsWith("INSERT INTO")), ["BEGIN", "INSERT INTO appointments", "INSERT INTO appointment_events", "COMMIT"]);
  assert.equal(order.indexOf("COMMIT") > order.indexOf("INSERT INTO appointment_events"), true);
});

test("a rejected event write rolls the appointment back rather than losing the event", async () => {
  const { pool, statements } = recordingPool({ failOn: "INSERT INTO appointment_events" });
  await assert.rejects(() => createPostgresRepositories(pool).appointments.create(scheduledValues, appointmentCreatedEvent), /write rejected/);
  assert.equal(statements.some((entry) => entry.sql === "COMMIT"), false);
  assert.equal(statements.at(-2).sql, "ROLLBACK");
});

test("no event row is written when messaging is not configured", async () => {
  const { pool, statements } = recordingPool();
  await createPostgresRepositories(pool).appointments.create(scheduledValues, null);
  assert.equal(statements.some((entry) => entry.sql.startsWith("INSERT INTO appointment_events")), false);
  assert.equal(statements.some((entry) => entry.sql.startsWith("INSERT INTO appointments")), true);
});

test("event payloads carry identifiers instead of patient name, notes, or contact detail", () => {
  const payload = appointmentEventPayload({ id: 42, patientId: 3, doctorId: 2, specialist: "Cardiology", status: "Booked", startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T10:30:00.000Z", patientName: "Morgan Shaw", notes: "Private clinical note", email: "morgan@example.test" });
  assert.deepEqual(Object.keys(payload).sort(), ["appointmentId", "doctorId", "endAt", "patientId", "specialist", "startAt", "status"]);
  const serialised = JSON.stringify(payload);
  for (const leaked of ["Morgan Shaw", "Private clinical note", "morgan@example.test"]) assert.equal(serialised.includes(leaked), false);
});

test("an event that cannot be published stays pending and is delivered on a later pass", async () => {
  const outbox = createMemoryOutbox();
  const offline = publisherStub({ failAfter: 0 });
  const recorded = await outbox.recordWithin(null, appointmentCreatedEvent({ id: 42, patientId: 3, doctorId: 2, specialist: "Cardiology", status: "Booked" }));

  const failing = createOutboxDispatcher({ outbox, publisher: offline, config: { retryBaseSeconds: 0 } });
  assert.deepEqual(await failing.deliverPending(), { claimed: 1, delivered: 0, retried: 1, failed: 0 });
  assert.equal((await outbox.summary()).pending, 1);

  const online = publisherStub();
  const recovered = createOutboxDispatcher({ outbox, publisher: online, config: { retryBaseSeconds: 0 } });
  assert.deepEqual(await recovered.deliverPending(), { claimed: 1, delivered: 1, retried: 0, failed: 0 });
  assert.deepEqual(await outbox.summary(), { pending: 0, delivered: 1, failed: 0 });
  assert.equal(online.published[0].eventId, recorded.eventId);
  assert.equal(online.published[0].type, "appointment.created");
});

test("a booking still succeeds when the broker is unavailable", async () => {
  const outbox = createMemoryOutbox();
  const dispatcher = createOutboxDispatcher({ outbox, publisher: publisherStub({ failAfter: 0 }) });
  const service = createAppointmentService({
    appointments: { create: async (values, eventFactory) => { const appointment = { id: 7, ...values }; if (eventFactory) await outbox.recordWithin(null, eventFactory(appointment)); return appointment; }, hasConflict: async () => false },
    doctors: { findById: async () => ({ id: 2, fullName: "Dr Lin", specialty: "Cardiology" }) },
    patients: { findById: async () => ({ id: 3, fullName: "Morgan Shaw" }) },
    availability: { listForDoctor: async () => [{ dayOfWeek: 1, startTime: "09:00", endTime: "17:00" }] },
    dispatcher
  });
  const created = await service.create({ patientName: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", doctorId: 2, patientId: 3, startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T10:30:00.000Z" });
  assert.equal(created.id, 7);
  assert.equal((await outbox.summary()).pending, 1);
});

test("the PostgreSQL outbox records the event through the caller's transaction client", async () => {
  const statements = [];
  const pool = { query: async () => ({ rows: [], rowCount: 0 }) };
  const client = { query: async (text, params) => { statements.push({ sql: String(text).replace(/\s+/g, " ").trim(), params }); return { rows: [], rowCount: 1 }; } };

  const recorded = await createPostgresOutbox(pool).recordWithin(client, { type: "appointment.created", payload: { appointmentId: 1 } });
  assert.match(recorded.eventId, /^[0-9a-f-]{36}$/);
  assert.equal(statements.length, 1, "the event must be written on the caller's client, not a separate connection");
  assert.match(statements[0].sql, /^INSERT INTO appointment_events/);
  assert.deepEqual(statements[0].params, [recorded.eventId, "appointment.created", JSON.stringify({ appointmentId: 1 }), null]);
});

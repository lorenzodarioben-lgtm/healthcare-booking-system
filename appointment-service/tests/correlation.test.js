const assert = require("node:assert/strict");
const test = require("node:test");
const { createApp } = require("../src/app");
const { normalizeCorrelationId } = require("../src/http/correlation");
const { appointmentCreatedEvent } = require("../src/application/appointment-events");
const { createAppointmentService } = require("../src/application/appointment-service");
const { createOutboxDispatcher } = require("../src/application/outbox-dispatcher");
const { createMemoryOutbox, createPostgresOutbox } = require("../src/data/outbox");
const { createEventPublisher } = require("../src/integrations/amqp");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function memoryRepositories() {
  const appointments = [{ id: 1, patientName: "Amelia Shaw", specialist: "Cardiology", date: "2026-08-12T09:00:00.000Z", status: "Booked", notes: "" }];
  return {
    appointments: { list: async () => appointments, findById: async (id) => appointments.find((item) => item.id === Number(id)) || null, summary: async () => ({ total: 1, booked: 1, completed: 0, cancelled: 0 }) },
    patients: { list: async () => [] },
    doctors: { list: async () => [] }
  };
}

async function withServer(handler) {
  const app = createApp({ config: { appName: "Correlation test", environment: "test" }, repositories: memoryRepositories(), database: { query: async () => ({}) } });
  const server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  try {
    return await handler(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("a well-formed correlation id is accepted and returned unchanged", async () => {
  await withServer(async (baseUrl) => {
    const supplied = "trace-0123456789-abcdefg";
    const response = await fetch(`${baseUrl}/appointments/1`, { headers: { "x-request-id": supplied } });
    assert.equal(response.headers.get("x-request-id"), supplied);
  });
});

test("malformed, oversized, and injected correlation ids are replaced rather than echoed", () => {
  const rejected = ["short", "a".repeat(129), "has spaces", "../../etc/passwd", "trace\r\nx-injected: 1", "1; DROP TABLE appointments", "$(whoami)", "../../../windows", "", "   ", "trace.with.dots"];
  for (const value of rejected) {
    const normalized = normalizeCorrelationId(value);
    assert.match(normalized, UUID, `expected ${JSON.stringify(value)} to be replaced`);
    if (value.trim()) assert.equal(normalized.includes(value.trim()), false);
  }
  assert.match(normalizeCorrelationId(undefined), UUID);
  assert.equal(normalizeCorrelationId("valid-correlation-id-1"), "valid-correlation-id-1");
});

test("a header injection attempt cannot reach the response headers", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/appointments/1`, { headers: { "x-request-id": "abcdefgh-injected-value-here" } });
    assert.equal(response.headers.get("x-request-id"), "abcdefgh-injected-value-here");

    const hostile = await fetch(`${baseUrl}/appointments/1`, { headers: { "x-request-id": "bad value with spaces" } });
    assert.match(hostile.headers.get("x-request-id"), UUID);
    assert.equal(hostile.headers.get("x-injected"), null);
  });
});

test("error responses carry the same correlation id as the response header", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/appointments/9999`, { headers: { "x-request-id": "trace-missing-appointment" } });
    const body = await response.json();
    assert.equal(response.status, 404);
    assert.equal(body.error.requestId, "trace-missing-appointment");
    assert.equal(response.headers.get("x-request-id"), "trace-missing-appointment");
  });
});

test("the correlation id reaches the outbox event and the broker message metadata", async () => {
  const outbox = createMemoryOutbox();
  const published = [];
  const publisher = { status: () => ({ enabled: true }), publish: async (type, payload, options) => { published.push({ type, payload, ...options }); return { published: true }; } };
  const dispatcher = createOutboxDispatcher({ outbox, publisher, config: { retryBaseSeconds: 0 } });
  const service = createAppointmentService({
    appointments: { create: async (values, eventFactory) => { const appointment = { id: 5, ...values }; if (eventFactory) await outbox.recordWithin(null, eventFactory(appointment)); return appointment; }, hasConflict: async () => false },
    doctors: { findById: async () => ({ id: 2, fullName: "Dr Lin", specialty: "Cardiology" }) },
    patients: { findById: async () => ({ id: 3, fullName: "Morgan Shaw" }) },
    availability: { listForDoctor: async () => [{ dayOfWeek: 1, startTime: "09:00", endTime: "17:00" }] },
    dispatcher
  });

  await service.create({ patientName: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", doctorId: 2, patientId: 3, startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T10:30:00.000Z" }, undefined, { correlationId: "trace-booking-0000001" });

  assert.equal(outbox.inspect()[0].correlationId, "trace-booking-0000001");
  assert.equal(published[0].correlationId, "trace-booking-0000001");
  assert.equal(published[0].type, "appointment.created");
});

test("the AMQP message sets a correlation id property and body field", async () => {
  const sent = [];
  const channel = { assertExchange: async () => {}, publish: (exchange, key, content, options) => { sent.push({ options, body: JSON.parse(content.toString("utf8")) }); return true; }, waitForConfirms: async () => {} };
  const publisher = createEventPublisher({ enabled: true, url: "amqp://test", exchange: "healthcare.events" }, async () => ({ on: () => {}, createConfirmChannel: async () => channel }));
  await publisher.publish("appointment.created", { appointmentId: 1 }, { eventId: "11111111-2222-3333-4444-555555555555", correlationId: "trace-amqp-000000001" });

  assert.equal(sent[0].options.correlationId, "trace-amqp-000000001");
  assert.equal(sent[0].options.messageId, "11111111-2222-3333-4444-555555555555");
  assert.equal(sent[0].body.correlationId, "trace-amqp-000000001");
});

test("the outbox stores the correlation id alongside the event", async () => {
  const statements = [];
  const client = { query: async (text, params) => { statements.push({ sql: String(text).replace(/\s+/g, " ").trim(), params }); return { rows: [], rowCount: 1 }; } };
  const recorded = await createPostgresOutbox({ query: async () => ({ rows: [], rowCount: 0 }) }).recordWithin(client, appointmentCreatedEvent({ id: 1, status: "Booked" }, "trace-stored-00000001"));
  assert.match(statements[0].sql, /INSERT INTO appointment_events \(event_id, event_type, payload, correlation_id\)/);
  assert.deepEqual(statements[0].params.at(-1), "trace-stored-00000001");
  assert.equal(recorded.correlationId, "trace-stored-00000001");
});

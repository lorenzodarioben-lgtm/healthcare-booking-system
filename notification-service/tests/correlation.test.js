const assert = require("node:assert/strict");
const test = require("node:test");
const { createNotificationConsumer, safeCorrelationId } = require("../src/amqp-consumer");
const { createDeliveryStore } = require("../src/delivery-store");

test("correlation ids from broker metadata are re-validated before use", () => {
  assert.equal(safeCorrelationId("trace-consumer-000001"), "trace-consumer-000001");
  assert.equal(safeCorrelationId("  trace-consumer-000001  "), "trace-consumer-000001");
  for (const hostile of ["short", "a".repeat(129), "has spaces", "../../etc/passwd", "trace\r\ninjected", "", null, undefined, 42, {}]) {
    assert.equal(safeCorrelationId(hostile), null, `expected ${JSON.stringify(hostile)} to be discarded`);
  }
});

test("a consumed event carries its correlation id into the delivery record", async () => {
  const received = [];
  const channel = {
    assertExchange: async () => {}, assertQueue: async () => {}, bindQueue: async () => {}, prefetch: async () => {},
    ack: () => {}, nack: () => {}, publish: () => true,
    consume: async (_queue, handler) => { channel.handler = handler; }
  };
  const consumer = createNotificationConsumer({ enabled: true, url: "amqp://test", exchange: "healthcare.events", queue: "appointment.notifications" }, async () => ({ createChannel: async () => channel }));
  await consumer.start(async (event, source, attempt) => { received.push({ event, source, attempt }); return { duplicate: false }; });

  const body = { id: "11111111-2222-3333-4444-555555555555", type: "appointment.created", payload: { appointmentId: 4, patientId: 2, status: "Booked" } };
  await channel.handler({ content: Buffer.from(JSON.stringify(body)), properties: { headers: {}, correlationId: "trace-consumer-000001" } });
  assert.equal(received[0].event.correlationId, "trace-consumer-000001");

  const delivery = createDeliveryStore().process(received[0].event, "amqp", 1).delivery;
  assert.equal(delivery.correlationId, "trace-consumer-000001");
  assert.equal("patientName" in delivery, false);
});

test("an unusable correlation id becomes null rather than being stored as supplied", async () => {
  const received = [];
  const channel = {
    assertExchange: async () => {}, assertQueue: async () => {}, bindQueue: async () => {}, prefetch: async () => {},
    ack: () => {}, nack: () => {}, publish: () => true,
    consume: async (_queue, handler) => { channel.handler = handler; }
  };
  const consumer = createNotificationConsumer({ enabled: true, url: "amqp://test", exchange: "healthcare.events", queue: "appointment.notifications" }, async () => ({ createChannel: async () => channel }));
  await consumer.start(async (event) => { received.push(event); return { duplicate: false }; });

  await channel.handler({ content: Buffer.from(JSON.stringify({ id: "event-1", payload: { appointmentId: 1 }, correlationId: "../../etc/passwd" })), properties: { headers: {}, correlationId: "also bad" } });
  assert.equal(received[0].correlationId, null);
});

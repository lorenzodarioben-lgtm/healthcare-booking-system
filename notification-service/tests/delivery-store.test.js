const assert = require("node:assert/strict");
const test = require("node:test");
const { createDeliveryStore } = require("../src/delivery-store");

test("delivery store records observable states and treats duplicate events idempotently", () => {
  const store = createDeliveryStore();
  const event = { id: "event-1", payload: { appointmentId: 8, patientId: 3, doctorId: 2, specialist: "Cardiology", status: "Booked", startAt: "2030-01-07T10:00:00.000Z" } };
  assert.equal(store.process(event, "amqp", 1).delivery.state, "delivered");
  assert.equal(store.process(event, "amqp", 2).duplicate, true);
  assert.deepEqual(store.summary(), { total: 1, delivered: 1 });
});

test("delivery records identify the appointment without retaining patient detail", () => {
  const store = createDeliveryStore();
  const { delivery } = store.process({ id: "event-2", payload: { appointmentId: 9, patientId: 4, doctorId: 1, specialist: "General practice", status: "Booked", startAt: "2030-02-01T09:00:00.000Z" } }, "amqp", 1);
  assert.equal(delivery.appointmentId, 9);
  assert.equal(delivery.patientId, 4);
  assert.equal("patientName" in delivery, false);
  assert.equal("notes" in delivery, false);
});

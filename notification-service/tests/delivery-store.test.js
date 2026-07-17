const assert = require("node:assert/strict");
const test = require("node:test");
const { createDeliveryStore } = require("../src/delivery-store");

test("delivery store records observable states and treats duplicate events idempotently", () => {
  const store = createDeliveryStore();
  const event = { id: "event-1", payload: { id: 8, patientName: "Avery", specialist: "Cardiology" } };
  assert.equal(store.process(event, "amqp", 1).delivery.state, "delivered");
  assert.equal(store.process(event, "amqp", 2).duplicate, true);
  assert.deepEqual(store.summary(), { total: 1, delivered: 1 });
});

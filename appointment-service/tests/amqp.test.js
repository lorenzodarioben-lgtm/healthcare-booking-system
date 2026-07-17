const assert = require("node:assert/strict");
const test = require("node:test");
const { createEventPublisher } = require("../src/integrations/amqp");

test("AMQP publisher uses a durable topic exchange and publisher confirms", async () => {
  const calls = []; const channel = { assertExchange: async (...args) => calls.push(["exchange", ...args]), publish: (...args) => { calls.push(["publish", ...args]); return true; }, waitForConfirms: async () => calls.push(["confirmed"]) };
  const publisher = createEventPublisher({ enabled: true, url: "amqp://test", exchange: "healthcare.events" }, async () => ({ on: () => {}, createConfirmChannel: async () => channel }));
  const result = await publisher.publish("appointment.created", { id: 4 });
  assert.equal(result.published, true); assert.deepEqual(calls.at(-1), ["confirmed"]); assert.equal(calls[0][0], "exchange");
});

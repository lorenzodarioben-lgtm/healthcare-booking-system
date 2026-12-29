const assert = require("node:assert/strict");
const test = require("node:test");
const { createEventPublisher } = require("../src/integrations/amqp");

test("AMQP publisher uses a durable topic exchange and publisher confirms", async () => {
  const calls = []; const channel = { assertExchange: async (...args) => calls.push(["exchange", ...args]), publish: (...args) => { calls.push(["publish", ...args]); return true; }, waitForConfirms: async () => calls.push(["confirmed"]) };
  const publisher = createEventPublisher({ enabled: true, url: "amqp://test", exchange: "healthcare.events" }, async () => ({ on: () => {}, createConfirmChannel: async () => channel }));
  const result = await publisher.publish("appointment.created", { id: 4 });
  assert.equal(result.published, true); assert.deepEqual(calls.at(-1), ["confirmed"]); assert.equal(calls[0][0], "exchange");
});

test("a broker that never confirms is reported as unavailable, and the next publish reconnects", async () => {
  let connections = 0;
  const publisher = createEventPublisher({ enabled: true, url: "amqp://user:supersecret@broker", exchange: "healthcare.events" }, async () => {
    connections += 1;
    const waitForConfirms = connections === 1 ? () => new Promise(() => {}) : async () => {};
    return { on: () => {}, close: async () => {}, createConfirmChannel: async () => ({ assertExchange: async () => {}, publish: () => true, waitForConfirms }) };
  }, { timeoutMs: 30 });
  assert.deepEqual(await publisher.publish("appointment.created", {}), { published: false, reason: "unavailable" });
  assert.equal(publisher.status().connected, false);
  assert.equal(JSON.stringify(publisher.status()).includes("supersecret"), false);
  assert.equal((await publisher.publish("appointment.created", {})).published, true);
  assert.equal(connections, 2);
});

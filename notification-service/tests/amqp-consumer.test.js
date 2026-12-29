const assert = require("node:assert/strict");
const test = require("node:test");
const { createNotificationConsumer } = require("../src/amqp-consumer");

test("AMQP consumer declares a durable exchange queue binding and acknowledges handled events", async () => {
  const calls = []; let callback;
  const channel = { assertExchange: async (...args) => calls.push(["exchange", ...args]), assertQueue: async (...args) => calls.push(["queue", ...args]), bindQueue: async (...args) => calls.push(["bind", ...args]), prefetch: async () => {}, consume: async (queue, handler) => { callback = handler; }, ack: () => calls.push(["ack"]), nack: () => calls.push(["nack"]), publish: () => calls.push(["publish"]) };
  const consumer = createNotificationConsumer({ enabled: true, url: "amqp://test", exchange: "healthcare.events", queue: "appointment.notifications" }, async () => ({ createChannel: async () => channel }));
  let received; await consumer.start(async (event, source) => { received = { event, source }; }); await callback({ content: Buffer.from(JSON.stringify({ id: "event-1", payload: { id: 9 } })) });
  assert.equal(received.source, "amqp"); assert.deepEqual(calls.at(-1), ["ack"]); assert.equal(consumer.status().consumedCount, 1);
});

test("AMQP consumer retries failures then dead-letters after the configured limit", async () => {
  let callback; const calls = []; const channel = { assertExchange: async () => {}, assertQueue: async () => {}, bindQueue: async () => {}, prefetch: async () => {}, consume: async (queue, handler) => { callback = handler; }, ack: () => calls.push("ack"), nack: () => calls.push("nack"), publish: () => calls.push("retry") };
  const consumer = createNotificationConsumer({ enabled: true, url: "amqp://test", exchange: "events", queue: "notifications", maxAttempts: 2 }, async () => ({ createChannel: async () => channel }));
  await consumer.start(async () => { throw new Error("delivery provider unavailable"); });
  await callback({ content: Buffer.from(JSON.stringify({ id: "event-2", payload: {} })), properties: { headers: {} } });
  await callback({ content: Buffer.from(JSON.stringify({ id: "event-2", payload: {} })), properties: { headers: { "x-retry-count": 1 } } });
  assert.deepEqual(calls, ["retry", "ack", "nack"]); assert.equal(consumer.status().deadLetteredCount, 1);
});

test("AMQP consumer closes broker resources during graceful shutdown", async () => {
  const closed = []; const channel = { assertExchange: async () => {}, assertQueue: async () => {}, bindQueue: async () => {}, prefetch: async () => {}, consume: async () => {}, close: async () => { closed.push("channel"); } };
  const consumer = createNotificationConsumer({ enabled: true, url: "amqp://test", exchange: "events", queue: "notifications" }, async () => ({ createChannel: async () => channel, close: async () => { closed.push("connection"); } }));
  await consumer.start(async () => {});
  await consumer.stop();
  assert.deepEqual(closed, ["channel", "connection"]);
  assert.equal(consumer.status().connected, false);
});

test("AMQP consumer reconnects after an initial broker refusal and dead-letters malformed JSON or non-numeric retry headers", async () => {
  let attempts = 0; let callback; const nacks = [];
  const channel = { assertExchange: async () => {}, assertQueue: async () => {}, bindQueue: async () => {}, prefetch: async () => {}, consume: async (_q, handler) => { callback = handler; }, ack: () => {}, nack: (...args) => nacks.push(args), publish: () => {} };
  const consumer = createNotificationConsumer({ enabled: true, url: "amqp://test", exchange: "events", queue: "notifications", maxAttempts: 1, reconnectBaseMs: 10, reconnectMaxMs: 20 }, async () => {
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    return { createChannel: async () => channel };
  });
  await consumer.start(async () => { throw new Error("transient"); });
  assert.equal(consumer.status().connected, false);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(consumer.status().connected, true);
  await callback({ content: Buffer.from("not-json"), properties: { headers: {} } });
  await callback({ content: Buffer.from(JSON.stringify({ id: "e-nan", payload: {} })), properties: { headers: { "x-retry-count": "corrupt" } } });
  assert.equal(nacks.length, 2);
  assert.equal(consumer.status().deadLetteredCount, 2);
  await consumer.stop();
});

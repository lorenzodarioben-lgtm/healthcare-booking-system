const assert = require("node:assert/strict");
const test = require("node:test");
const { backoffSeconds, createOutboxDispatcher, safeReason } = require("../src/application/outbox-dispatcher");
const { createMemoryOutbox, createPostgresOutbox } = require("../src/data/outbox");
const { appointmentCreatedEvent } = require("../src/application/appointment-events");
const { createEventPublisher } = require("../src/integrations/amqp");

const settings = { batchSize: 20, maxAttempts: 3, retryBaseSeconds: 5, retryMaxSeconds: 60, pollSeconds: 15 };

function publisherStub({ enabled = true, results = [] } = {}) {
  const calls = [];
  return {
    calls,
    status: () => ({ enabled }),
    publish: async (type, payload, options) => {
      calls.push({ type, payload, eventId: options?.eventId });
      return results[calls.length - 1] ?? { published: true };
    }
  };
}

function metricsStub() {
  const counted = [];
  const gauged = [];
  return { counted, gauged, outboxEvents: { inc: (labels, value) => counted.push({ ...labels, value }) }, outboxPending: { set: (labels, value) => gauged.push({ ...labels, value }) } };
}

async function outboxWith(events, clock) {
  const outbox = createMemoryOutbox(clock);
  for (const event of events) await outbox.recordWithin(null, event);
  return outbox;
}

const sampleEvent = () => appointmentCreatedEvent({ id: 1, patientId: 3, doctorId: 2, specialist: "Cardiology", status: "Booked" });

test("a failed delivery backs off exponentially and is capped", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((attempt) => backoffSeconds(attempt, settings)), [5, 10, 20, 40, 60]);
  assert.equal(backoffSeconds(20, settings), 60);
});

test("an undeliverable event retries with backoff before it is marked failed", async () => {
  let now = 1_000_000;
  const outbox = await outboxWith([sampleEvent()], { now: () => now });
  const offline = publisherStub({ results: [{ published: false, reason: "unavailable" }, { published: false, reason: "unavailable" }, { published: false, reason: "unavailable" }] });
  const dispatcher = createOutboxDispatcher({ outbox, publisher: offline, config: settings });

  assert.deepEqual(await dispatcher.deliverPending(), { claimed: 1, delivered: 0, retried: 1, failed: 0 });
  // The event is not claimable again until its backoff elapses.
  assert.deepEqual(await dispatcher.deliverPending(), { claimed: 0, delivered: 0, retried: 0, failed: 0 });

  now += 5_000;
  assert.deepEqual(await dispatcher.deliverPending(), { claimed: 1, delivered: 0, retried: 1, failed: 0 });
  now += 10_000;
  assert.deepEqual(await dispatcher.deliverPending(), { claimed: 1, delivered: 0, retried: 0, failed: 1 });

  assert.deepEqual(await outbox.summary(), { pending: 0, delivered: 0, failed: 1 });
  const [stored] = outbox.inspect();
  assert.equal(stored.attempts, settings.maxAttempts);
  assert.equal(stored.lastError, "unavailable");
});

test("a permanently failed event stays inspectable and is not retried again", async () => {
  let now = 1_000_000;
  const outbox = await outboxWith([sampleEvent()], { now: () => now });
  const offline = publisherStub({ results: Array(5).fill({ published: false, reason: "unavailable" }) });
  const dispatcher = createOutboxDispatcher({ outbox, publisher: offline, config: { ...settings, maxAttempts: 1 } });

  await dispatcher.deliverPending();
  assert.equal((await outbox.summary()).failed, 1);
  now += 3_600_000;
  assert.deepEqual(await dispatcher.deliverPending(), { claimed: 0, delivered: 0, retried: 0, failed: 0 });
  assert.equal(outbox.inspect()[0].status, "failed");
});

test("a recovered broker delivers the pending event exactly once", async () => {
  const outbox = await outboxWith([sampleEvent()], {});
  const publisher = publisherStub({ results: [{ published: false, reason: "unavailable" }, { published: true }] });
  const dispatcher = createOutboxDispatcher({ outbox, publisher, config: { ...settings, retryBaseSeconds: 0 } });

  await dispatcher.deliverPending();
  await dispatcher.deliverPending();
  assert.deepEqual(await outbox.summary(), { pending: 0, delivered: 1, failed: 0 });

  await dispatcher.deliverPending();
  assert.equal(publisher.calls.length, 2);
  assert.equal(publisher.calls[0].eventId, publisher.calls[1].eventId);
});

test("delivery outcomes are counted with fixed metric labels and never event content", async () => {
  const outbox = await outboxWith([sampleEvent(), sampleEvent()], {});
  const metrics = metricsStub();
  const publisher = publisherStub({ results: [{ published: true }, { published: false, reason: "unavailable" }] });
  const dispatcher = createOutboxDispatcher({ outbox, publisher, metrics, config: settings });

  await dispatcher.deliverPending();
  assert.deepEqual(metrics.counted.sort((a, b) => a.outcome.localeCompare(b.outcome)), [{ outcome: "delivered", value: 1 }, { outcome: "retried", value: 1 }]);
  assert.deepEqual([...new Set(metrics.counted.map((entry) => entry.outcome))].sort(), ["delivered", "retried"]);
});

test("stored and logged failure reasons come from a fixed vocabulary", () => {
  assert.equal(safeReason("unavailable"), "unavailable");
  assert.equal(safeReason("disabled"), "disabled");
  assert.equal(safeReason("Error: connect ECONNREFUSED amqp://user:secret@rabbitmq:5672"), "unavailable");
  assert.equal(safeReason(undefined), "unavailable");
});

test("publisher status reports a bounded state instead of the driver message", async () => {
  const publisher = createEventPublisher({ enabled: true, url: "amqp://user:hunter2@broker:5672", exchange: "healthcare.events" }, async () => { throw Object.assign(new Error("connect ECONNREFUSED amqp://user:hunter2@broker:5672"), { code: "ECONNREFUSED" }); });
  const result = await publisher.publish("appointment.created", { appointmentId: 1 });
  assert.deepEqual(result, { published: false, reason: "unavailable" });

  const status = publisher.status();
  assert.equal(status.lastError, "unreachable");
  assert.equal(JSON.stringify(status).includes("hunter2"), false);
  assert.equal(JSON.stringify(status).includes("broker:5672"), false);
});

test("the poller only runs when messaging is enabled and stops cleanly", () => {
  const disabled = createOutboxDispatcher({ outbox: createMemoryOutbox(), publisher: publisherStub({ enabled: false }), config: settings });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.start(), false);

  const active = createOutboxDispatcher({ outbox: createMemoryOutbox(), publisher: publisherStub(), config: settings });
  assert.equal(active.start(), true);
  assert.equal(active.start(), false, "a second start must not schedule a duplicate poller");
  active.stop();
  assert.equal(active.start(), false, "a stopped dispatcher must not restart itself");
});

test("the PostgreSQL outbox claims with SKIP LOCKED and applies each outcome in one transaction", async () => {
  const statements = [];
  const client = {
    query: async (text, params) => {
      const sql = String(text).replace(/\s+/g, " ").trim();
      statements.push({ sql, params });
      if (sql.startsWith("SELECT event_id")) return { rows: [{ eventId: "event-a", type: "appointment.created", payload: {}, attempts: 0 }, { eventId: "event-b", type: "appointment.created", payload: {}, attempts: 4 }], rowCount: 2 };
      return { rows: [], rowCount: 0 };
    },
    release: () => statements.push({ sql: "RELEASE" })
  };
  const outbox = createPostgresOutbox({ connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) });
  const outcomes = await outbox.processBatch(20, async (event) => (event.eventId === "event-a" ? { outcome: "retry", retryInSeconds: 5, reason: "unavailable" } : { outcome: "failed", reason: "unavailable" }));

  assert.deepEqual(outcomes, { claimed: 2, delivered: 0, retried: 1, failed: 1 });
  const claim = statements.find((entry) => entry.sql.startsWith("SELECT event_id"));
  assert.match(claim.sql, /WHERE status = 'pending' AND available_at <= NOW\(\)/);
  assert.match(claim.sql, /FOR UPDATE SKIP LOCKED$/);
  assert.deepEqual(claim.params, [20]);
  assert.equal(statements[0].sql, "BEGIN");
  assert.equal(statements.at(-2).sql, "COMMIT");

  const retry = statements.find((entry) => entry.sql.startsWith("UPDATE appointment_events SET attempts"));
  assert.deepEqual(retry.params, ["event-a", 5, "unavailable"]);
  const failed = statements.find((entry) => entry.sql.includes("status = 'failed'"));
  assert.deepEqual(failed.params, ["event-b", "unavailable"]);
});

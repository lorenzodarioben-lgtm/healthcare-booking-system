const assert = require("node:assert/strict");
const test = require("node:test");
const { createOutboxDispatcher } = require("../../src/application/outbox-dispatcher");
const { createPostgresOutbox } = require("../../src/data/outbox");
const { withTransaction } = require("../../src/data/transaction");
const { createDatabase } = require("./support");

const REQUEUE = "UPDATE appointment_events SET status = 'pending', attempts = 0, failed_at = NULL, available_at = NOW() WHERE status = 'failed' AND event_id = $1";

test("an event is retried a bounded number of times, fails visibly, and can be put back by hand", async (context) => {
  const { pool } = await createDatabase(context);
  const outbox = createPostgresOutbox(pool);
  const event = await withTransaction(pool, (client) => outbox.recordWithin(client, { type: "appointment.created", payload: { appointmentId: 1 } }));
  let available = false;
  const published = [];
  const publisher = { status: () => ({ enabled: true }), publish: async (type, payload, { eventId }) => { if (!available) return { published: false, reason: "unavailable" }; published.push(eventId); return { published: true }; } };
  const dispatcher = createOutboxDispatcher({ outbox, publisher, config: { maxAttempts: 3 } });
  const row = async () => (await pool.query("SELECT status, attempts, last_error, available_at > NOW() AS waiting FROM appointment_events")).rows[0];
  assert.deepEqual(await dispatcher.deliverPending(), { claimed: 1, delivered: 0, retried: 1, failed: 0 });
  assert.deepEqual(await row(), { status: "pending", attempts: 1, last_error: "unavailable", waiting: true });
  assert.equal((await dispatcher.deliverPending()).claimed, 0, "it waits for its backoff");
  for (let attempt = 0; attempt < 2; attempt += 1) { await pool.query("UPDATE appointment_events SET available_at = NOW()"); await dispatcher.deliverPending(); }
  const { waiting, ...failed } = await row();
  assert.equal(typeof waiting, "boolean");
  assert.deepEqual(failed, { status: "failed", attempts: 3, last_error: "unavailable" });
  assert.equal((await dispatcher.deliverPending()).claimed, 0, "a failed event is not retried on its own");
  available = true;
  assert.equal((await pool.query(REQUEUE, [event.eventId])).rowCount, 1);
  assert.equal((await dispatcher.deliverPending()).delivered, 1);
  assert.deepEqual(published, [event.eventId]);
});

test("two dispatchers never hold the same event at the same time", async (context) => {
  const { pool, connect } = await createDatabase(context);
  const outbox = createPostgresOutbox(pool);
  for (let index = 0; index < 10; index += 1) await withTransaction(pool, (client) => outbox.recordWithin(client, { type: "appointment.created", payload: { appointmentId: index } }));
  const seen = [];
  let arrivals = 0;
  let open;
  const bothInside = new Promise((resolve) => { open = resolve; });
  const pass = (store) => {
    let first = true;
    return store.processBatch(5, async (event) => {
      if (first) { first = false; arrivals += 1; if (arrivals === 2) open(); await bothInside; }
      seen.push(event.eventId);
      return { outcome: "delivered" };
    });
  };
  await Promise.all([pass(outbox), pass(createPostgresOutbox(connect()))]);
  assert.equal(seen.length, 10);
  assert.equal(new Set(seen).size, 10);
});

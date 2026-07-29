const crypto = require("crypto");
const { withTransaction } = require("./transaction");

const RECORD_SQL = `INSERT INTO appointment_events (event_id, event_type, payload, correlation_id) VALUES ($1, $2, $3, $4) RETURNING event_id`;

// SKIP LOCKED lets several instances drain the outbox at once without any of them
// seeing a row another instance already holds. The lock lives only as long as the
// surrounding transaction, so a crash or restart releases claims automatically.
const CLAIM_SQL = `SELECT event_id AS "eventId", event_type AS "type", payload, attempts, correlation_id AS "correlationId" FROM appointment_events
  WHERE status = 'pending' AND available_at <= NOW()
  ORDER BY id ASC LIMIT $1
  FOR UPDATE SKIP LOCKED`;

const DELIVERED_SQL = `UPDATE appointment_events SET status = 'delivered', delivered_at = NOW(), attempts = attempts + 1, last_error = NULL WHERE event_id = $1`;
const RETRY_SQL = `UPDATE appointment_events SET attempts = attempts + 1, available_at = NOW() + make_interval(secs => $2), last_error = $3 WHERE event_id = $1`;
const FAILED_SQL = `UPDATE appointment_events SET status = 'failed', failed_at = NOW(), attempts = attempts + 1, last_error = $2 WHERE event_id = $1`;

const SUMMARY_SQL = `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
  COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
  COUNT(*) FILTER (WHERE status = 'failed')::int AS failed FROM appointment_events`;

function createPostgresOutbox(pool) {
  return {
    // Called with the caller's transaction client so the event and the appointment
    // it describes commit or roll back together.
    async recordWithin(client, event) {
      const eventId = event.eventId || crypto.randomUUID();
      await client.query(RECORD_SQL, [eventId, event.type, JSON.stringify(event.payload), event.correlationId || null]);
      return { ...event, eventId };
    },
    // deliver() returns { outcome: "delivered" | "retry" | "failed", retryInSeconds, reason }.
    // Claiming, delivery, and the resulting state change share one transaction.
    async processBatch(limit, deliver) {
      return withTransaction(pool, async (client) => {
        const claimed = await client.query(CLAIM_SQL, [limit]);
        const outcomes = { claimed: claimed.rowCount, delivered: 0, retried: 0, failed: 0 };
        for (const event of claimed.rows) {
          const result = await deliver(event);
          if (result.outcome === "delivered") { await client.query(DELIVERED_SQL, [event.eventId]); outcomes.delivered += 1; }
          else if (result.outcome === "failed") { await client.query(FAILED_SQL, [event.eventId, result.reason]); outcomes.failed += 1; }
          else { await client.query(RETRY_SQL, [event.eventId, result.retryInSeconds, result.reason]); outcomes.retried += 1; }
        }
        return outcomes;
      });
    },
    async summary() {
      const result = await pool.query(SUMMARY_SQL);
      return result.rows[0];
    }
  };
}

// Used when no PostgreSQL repository is supplied, so development and tests keep the
// same handoff shape without a database.
function createMemoryOutbox({ now = () => Date.now() } = {}) {
  const events = [];
  return {
    async recordWithin(_client, event) {
      const recorded = { ...event, eventId: event.eventId || crypto.randomUUID(), status: "pending", attempts: 0, availableAt: now() };
      events.push(recorded);
      return recorded;
    },
    async processBatch(limit, deliver) {
      const claimed = events.filter((event) => event.status === "pending" && event.availableAt <= now()).slice(0, limit);
      const outcomes = { claimed: claimed.length, delivered: 0, retried: 0, failed: 0 };
      for (const event of claimed) {
        const result = await deliver({ eventId: event.eventId, type: event.type, payload: event.payload, attempts: event.attempts, correlationId: event.correlationId || null });
        event.attempts += 1;
        if (result.outcome === "delivered") { event.status = "delivered"; event.lastError = null; outcomes.delivered += 1; }
        else if (result.outcome === "failed") { event.status = "failed"; event.lastError = result.reason; outcomes.failed += 1; }
        else { event.availableAt = now() + result.retryInSeconds * 1000; event.lastError = result.reason; outcomes.retried += 1; }
      }
      return outcomes;
    },
    async summary() {
      const count = (status) => events.filter((event) => event.status === status).length;
      return { pending: count("pending"), delivered: count("delivered"), failed: count("failed") };
    },
    inspect: () => events.map((event) => ({ ...event }))
  };
}

module.exports = { createMemoryOutbox, createPostgresOutbox };

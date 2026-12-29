const DEFAULTS = { batchSize: 20, maxAttempts: 5, retryBaseSeconds: 5, retryMaxSeconds: 300, pollSeconds: 15 };

// Publisher outcomes are reduced to a fixed vocabulary before they are stored or
// logged. Driver messages are unbounded and can carry broker connection detail, so
// they never reach the outbox, the logs, or the metrics.
const REASONS = new Set(["unavailable", "disabled", "rejected"]);

function safeReason(reason) {
  return REASONS.has(reason) ? reason : "unavailable";
}

function backoffSeconds(attempt, { retryBaseSeconds, retryMaxSeconds }) {
  return Math.min(retryBaseSeconds * 2 ** Math.max(0, attempt - 1), retryMaxSeconds);
}

// Reads events the appointment transaction already committed and hands them to
// RabbitMQ. Delivery never throws into the request path: an event that cannot be
// published is retried with backoff and, once its attempts are exhausted, is marked
// failed so it stays inspectable instead of being retried forever.
function createOutboxDispatcher({ outbox, publisher, metrics = null, logger = null, config = {} }) {
  const settings = { ...DEFAULTS, ...config };
  const enabled = Boolean(publisher.status().enabled);
  let timer = null;
  let stopping = false;
  let passRunning = false;
  let passRequested = false;

  async function deliverPending(limit = settings.batchSize) {
    const outcomes = await outbox.processBatch(limit, async (event) => {
      const result = await publisher.publish(event.type, event.payload, { eventId: event.eventId, correlationId: event.correlationId });
      if (result.published) return { outcome: "delivered" };
      const reason = safeReason(result.reason);
      const attempt = Number(event.attempts || 0) + 1;
      if (attempt >= settings.maxAttempts) return { outcome: "failed", reason };
      return { outcome: "retry", reason, retryInSeconds: backoffSeconds(attempt, settings) };
    });
    if (metrics) {
      for (const outcome of ["delivered", "retried", "failed"]) {
        const count = outcomes[outcome];
        if (count) metrics.outboxEvents.inc({ outcome }, count);
      }
    }
    if (logger && outcomes.claimed) logger.info({ event: "outbox_delivery_pass", ...outcomes }, "Outbox delivery pass completed");
    return outcomes;
  }

  async function refreshPending() {
    if (!metrics) return;
    try {
      const summary = await outbox.summary();
      metrics.outboxPending.set({ status: "pending" }, summary.pending || 0);
      metrics.outboxPending.set({ status: "failed" }, summary.failed || 0);
    } catch {
      // A summary is diagnostic only; a failure here must not disturb delivery.
    }
  }

  // Asks for a prompt pass without making the caller wait for the broker. Requests made
  // while one is running fold into a single follow-up, so a burst of bookings cannot
  // occupy the connection pool.
  function deliverSoon() {
    if (!enabled || stopping) return;
    if (passRunning) { passRequested = true; return; }
    passRunning = true;
    deliverPending()
      .catch(() => logger?.warn({ event: "outbox_delivery_failed" }, "Outbox delivery pass could not complete"))
      .finally(() => {
        passRunning = false;
        if (passRequested) { passRequested = false; deliverSoon(); }
      });
  }

  function schedule() {
    if (stopping) return;
    timer = setTimeout(run, settings.pollSeconds * 1000);
    timer.unref?.();
  }

  async function run() {
    try {
      // Restores a dropped broker connection even when nothing is waiting, so health
      // reports the current state rather than the last failure.
      await publisher.probe?.();
      await deliverPending();
      await refreshPending();
    } catch {
      // The batch transaction rolled back and nothing was claimed; try again next pass.
      if (logger) logger.warn({ event: "outbox_delivery_failed" }, "Outbox delivery pass could not complete");
    }
    schedule();
  }

  return {
    enabled,
    status: () => publisher.status(),
    deliverPending,
    deliverSoon,
    summary: () => outbox.summary(),
    start() {
      if (!enabled || timer || stopping) return false;
      schedule();
      return true;
    },
    // Claims are transaction-scoped row locks, so stopping between passes cannot
    // leave an event stranded: an interrupted pass simply rolls back.
    stop() {
      stopping = true;
      if (timer) clearTimeout(timer);
      timer = null;
    }
  };
}

module.exports = { backoffSeconds, createOutboxDispatcher, safeReason };

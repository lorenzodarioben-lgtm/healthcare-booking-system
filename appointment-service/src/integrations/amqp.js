const amqp = require("amqplib");
const crypto = require("crypto");

// A broker that accepts a connection but stops answering must not hold an outbox pass,
// and the database transaction around it, open indefinitely.
const BROKER_TIMEOUT_MS = 5000;

// Driver errors are unbounded and can embed the broker URL and its credentials, so
// only a fixed diagnostic token is ever retained or surfaced.
function connectionState(error) {
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH/.test(error?.code || error?.message || "")) return "unreachable";
  if (/ACCESS[-_]REFUSED|403/.test(error?.message || "")) return "rejected_credentials";
  return "unavailable";
}

function within(promise, milliseconds) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("The broker did not answer in time"), { code: "ETIMEDOUT" })), milliseconds); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

const closeQuietly = async (resource) => { try { await resource?.close?.(); } catch { /* already closed */ } };

function createEventPublisher(config = { enabled: false }, connect = amqp.connect, { timeoutMs = BROKER_TIMEOUT_MS } = {}) {
  let channel = null;
  let connection = null;
  let connecting = null;
  let lastError = config.enabled ? null : "disabled";

  // Forgets a connection only if it is still the current one, so a late event from an
  // old connection cannot discard its replacement.
  function drop(failed, error) {
    if (error) lastError = connectionState(error);
    if (connection !== failed) return;
    channel = null;
    connection = null;
    closeQuietly(failed);
  }

  async function open() {
    const next = await connect(config.url, { timeout: timeoutMs });
    next.on?.("error", (error) => drop(next, error));
    next.on?.("close", () => drop(next));
    try {
      const nextChannel = await next.createConfirmChannel();
      nextChannel.on?.("error", (error) => drop(next, error));
      nextChannel.on?.("close", () => drop(next));
      await nextChannel.assertExchange(config.exchange, "topic", { durable: true });
      connection = next;
      channel = nextChannel;
      lastError = null;
      return nextChannel;
    } catch (error) {
      closeQuietly(next);
      throw error;
    }
  }

  function ensureChannel() {
    if (channel) return Promise.resolve(channel);
    connecting ||= within(open(), timeoutMs).finally(() => { connecting = null; });
    return connecting;
  }

  return {
    status: () => ({ enabled: Boolean(config.enabled), connected: Boolean(channel), exchange: config.exchange, lastError }),
    async probe() {
      if (!config.enabled) return false;
      try { await ensureChannel(); return true; }
      catch (error) { lastError = connectionState(error); return false; }
    },
    // eventId lets the caller carry an outbox identity through to the broker, so a
    // republished event is recognised as a duplicate rather than delivered twice.
    // correlationId travels as AMQP message metadata so the consumer can log the
    // request that caused the event.
    async publish(type, payload, { eventId, correlationId } = {}) {
      if (!config.enabled) return { published: false, reason: "disabled" };
      try {
        const active = await ensureChannel();
        const event = { id: eventId || crypto.randomUUID(), type, occurredAt: new Date().toISOString(), correlationId: correlationId || null, payload };
        active.publish(config.exchange, type, Buffer.from(JSON.stringify(event)), { contentType: "application/json", deliveryMode: 2, messageId: event.id, type, ...(correlationId ? { correlationId } : {}) });
        await within(active.waitForConfirms(), timeoutMs);
        lastError = null;
        return { published: true, event };
      } catch (error) {
        drop(connection, error);
        return { published: false, reason: lastError === "rejected_credentials" ? "rejected" : "unavailable" };
      }
    },
    async close() {
      const active = connection;
      const activeChannel = channel;
      channel = null;
      connection = null;
      await closeQuietly(activeChannel);
      await closeQuietly(active);
    }
  };
}

module.exports = { createEventPublisher };

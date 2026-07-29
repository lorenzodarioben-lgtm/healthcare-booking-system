const amqp = require("amqplib");
const crypto = require("crypto");

// Driver errors are unbounded and can embed the broker URL and its credentials, so
// only a fixed diagnostic token is ever retained or surfaced.
function connectionState(error) {
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH/.test(error?.code || error?.message || "")) return "unreachable";
  if (/ACCESS[-_]REFUSED|403/.test(error?.message || "")) return "rejected_credentials";
  return "unavailable";
}

function createEventPublisher(config = { enabled: false }, connect = amqp.connect) {
  let channel; let connection; let lastError = config.enabled ? null : "disabled";
  async function ensureChannel() {
    if (!config.enabled) return null;
    if (channel) return channel;
    connection = await connect(config.url);
    connection.on?.("error", (error) => { lastError = connectionState(error); channel = null; });
    channel = await connection.createConfirmChannel();
    await channel.assertExchange(config.exchange, "topic", { durable: true });
    return channel;
  }
  return {
    status: () => ({ enabled: Boolean(config.enabled), connected: Boolean(channel), exchange: config.exchange, lastError }),
    // eventId lets the caller carry an outbox identity through to the broker, so a
    // republished event is recognised as a duplicate rather than delivered twice.
    // correlationId travels as AMQP message metadata so the consumer can log the
    // request that caused the event.
    async publish(type, payload, { eventId, correlationId } = {}) {
      if (!config.enabled) return { published: false, reason: "disabled" };
      try { const active = await ensureChannel(); const event = { id: eventId || crypto.randomUUID(), type, occurredAt: new Date().toISOString(), correlationId: correlationId || null, payload }; active.publish(config.exchange, type, Buffer.from(JSON.stringify(event)), { contentType: "application/json", deliveryMode: 2, messageId: event.id, type, ...(correlationId ? { correlationId } : {}) }); await active.waitForConfirms(); lastError = null; return { published: true, event }; }
      catch (error) { lastError = connectionState(error); return { published: false, reason: "unavailable" }; }
    }
  };
}

module.exports = { createEventPublisher };

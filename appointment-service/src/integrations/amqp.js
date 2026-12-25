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
  let channel = null;
  let connection = null;
  let connecting = null;
  let lastError = config.enabled ? null : "disabled";

  function reset(error) {
    if (error) lastError = connectionState(error);
    channel = null;
    connection = null;
  }

  async function ensureChannel() {
    if (!config.enabled) return null;
    if (channel) return channel;
    connecting ||= (async () => {
      const nextConnection = await connect(config.url);
      nextConnection.on?.("error", (error) => reset(error));
      nextConnection.on?.("close", () => reset());
      const nextChannel = await nextConnection.createConfirmChannel();
      nextChannel.on?.("error", (error) => { lastError = connectionState(error); channel = null; });
      nextChannel.on?.("close", () => { channel = null; });
      await nextChannel.assertExchange(config.exchange, "topic", { durable: true });
      connection = nextConnection;
      channel = nextChannel;
      lastError = null;
      return channel;
    })().finally(() => { connecting = null; });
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
        await active.waitForConfirms();
        lastError = null;
        return { published: true, event };
      } catch (error) {
        const reason = connectionState(error);
        reset(error);
        return { published: false, reason: reason === "rejected_credentials" ? "rejected" : "unavailable" };
      }
    },
    async close() {
      const activeChannel = channel;
      const activeConnection = connection;
      channel = null;
      connection = null;
      await activeChannel?.close?.().catch(() => {});
      await activeConnection?.close?.().catch(() => {});
    }
  };
}

module.exports = { createEventPublisher };

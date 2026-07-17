const amqp = require("amqplib");
const crypto = require("crypto");

function createEventPublisher(config = { enabled: false }, connect = amqp.connect) {
  let channel; let connection; let lastError = config.enabled ? null : "RabbitMQ disabled by configuration";
  async function ensureChannel() {
    if (!config.enabled) return null;
    if (channel) return channel;
    connection = await connect(config.url);
    connection.on?.("error", (error) => { lastError = error.message; channel = null; });
    channel = await connection.createConfirmChannel();
    await channel.assertExchange(config.exchange, "topic", { durable: true });
    return channel;
  }
  return {
    status: () => ({ enabled: Boolean(config.enabled), connected: Boolean(channel), exchange: config.exchange, lastError }),
    async publish(type, payload) {
      if (!config.enabled) return { published: false, reason: "disabled" };
      try { const active = await ensureChannel(); const event = { id: crypto.randomUUID(), type, occurredAt: new Date().toISOString(), payload }; active.publish(config.exchange, type, Buffer.from(JSON.stringify(event)), { contentType: "application/json", deliveryMode: 2, messageId: event.id, type }); await active.waitForConfirms(); lastError = null; return { published: true, event }; }
      catch (error) { lastError = error.message; return { published: false, reason: "unavailable" }; }
    }
  };
}

module.exports = { createEventPublisher };

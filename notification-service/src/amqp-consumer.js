const amqp = require("amqplib");

// /queue/status and /health surface this value, so it is reduced to a fixed token.
// Raw driver and handler messages are unbounded and can embed the broker URL, its
// credentials, or event content.
function stateOf(error) {
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH/.test(error?.code || error?.message || "")) return "unreachable";
  if (/ACCESS[-_]REFUSED|403/.test(error?.message || "")) return "rejected_credentials";
  return "unavailable";
}

function createNotificationConsumer(config = { enabled: false }, connect = amqp.connect) {
  const status = { enabled: Boolean(config.enabled), connected: false, consumedCount: 0, retriedCount: 0, deadLetteredCount: 0, duplicateCount: 0, lastError: config.enabled ? null : "disabled" };
  const maxAttempts = config.maxAttempts || 3;
  return {
    status: () => ({ ...status, queue: config.queue, exchange: config.exchange, deadLetterQueue: `${config.queue}.dlq`, maxAttempts }),
    async start(onEvent) {
      if (!config.enabled) return;
      try {
        const connection = await connect(config.url);
        const channel = await connection.createChannel();
        const deadLetterExchange = `${config.exchange}.dead-letter`;
        await channel.assertExchange(config.exchange, "topic", { durable: true });
        await channel.assertExchange(deadLetterExchange, "topic", { durable: true });
        await channel.assertQueue(`${config.queue}.dlq`, { durable: true });
        await channel.bindQueue(`${config.queue}.dlq`, deadLetterExchange, "appointment.created");
        await channel.assertQueue(config.queue, { durable: true, arguments: { "x-dead-letter-exchange": deadLetterExchange } });
        await channel.bindQueue(config.queue, config.exchange, "appointment.created");
        await channel.prefetch(1);
        await channel.consume(config.queue, async (message) => {
          if (!message) return;
          const attempt = Number(message.properties?.headers?.["x-retry-count"] || 0);
          try {
            const outcome = await onEvent(JSON.parse(message.content.toString("utf8")), "amqp", attempt + 1);
            if (outcome?.duplicate) status.duplicateCount += 1;
            else status.consumedCount += 1;
            channel.ack(message);
          } catch (error) {
            status.lastError = stateOf(error);
            if (attempt + 1 >= maxAttempts) { status.deadLetteredCount += 1; channel.nack(message, false, false); return; }
            channel.publish(config.exchange, "appointment.created", message.content, { ...(message.properties || {}), persistent: true, headers: { ...(message.properties?.headers || {}), "x-retry-count": attempt + 1 } });
            status.retriedCount += 1;
            channel.ack(message);
          }
        });
        status.connected = true; status.lastError = null;
      } catch (error) { status.connected = false; status.lastError = stateOf(error); }
    }
  };
}

module.exports = { createNotificationConsumer };

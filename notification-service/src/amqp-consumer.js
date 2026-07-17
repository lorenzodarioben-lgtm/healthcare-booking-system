const amqp = require("amqplib");

function createNotificationConsumer(config = { enabled: false }, connect = amqp.connect) {
  const status = { enabled: Boolean(config.enabled), connected: false, consumedCount: 0, lastError: config.enabled ? null : "RabbitMQ disabled by configuration" };
  return {
    status: () => ({ ...status, queue: config.queue, exchange: config.exchange }),
    async start(onEvent) {
      if (!config.enabled) return;
      try {
        const connection = await connect(config.url);
        const channel = await connection.createChannel();
        await channel.assertExchange(config.exchange, "topic", { durable: true });
        await channel.assertQueue(config.queue, { durable: true });
        await channel.bindQueue(config.queue, config.exchange, "appointment.created");
        await channel.prefetch(1);
        await channel.consume(config.queue, async (message) => { if (!message) return; try { await onEvent(JSON.parse(message.content.toString("utf8")), "amqp"); status.consumedCount += 1; channel.ack(message); } catch (error) { status.lastError = error.message; channel.nack(message, false, false); } });
        status.connected = true; status.lastError = null;
      } catch (error) { status.connected = false; status.lastError = error.message; }
    }
  };
}

module.exports = { createNotificationConsumer };

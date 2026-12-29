const amqp = require("amqplib");

// /queue/status and /health surface this value, so it is reduced to a fixed token.
// Raw driver and handler messages are unbounded and can embed the broker URL, its
// credentials, or event content.

// A broker that accepts a connection but never answers must not stop reconnection.
const CONNECT_TIMEOUT_MS = 10000;

// Broker metadata is untrusted input here, so the publisher's normalisation is
// repeated rather than assumed. An unusable value becomes null instead of being
// stored or logged as-is.
const CORRELATION_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function safeCorrelationId(value) {
  return typeof value === "string" && CORRELATION_PATTERN.test(value.trim()) ? value.trim() : null;
}

function stateOf(error) {
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH/.test(error?.code || error?.message || "")) return "unreachable";
  if (/ACCESS[-_]REFUSED|403/.test(error?.message || "")) return "rejected_credentials";
  return "unavailable";
}

function safeRetryCount(headers) {
  const raw = Number(headers?.["x-retry-count"] ?? 0);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
}

function createNotificationConsumer(config = { enabled: false }, connect = amqp.connect) {
  const status = { enabled: Boolean(config.enabled), connected: false, consumedCount: 0, retriedCount: 0, deadLetteredCount: 0, duplicateCount: 0, lastError: config.enabled ? null : "disabled" };
  const maxAttempts = config.maxAttempts || 3;
  const reconnectBaseMs = config.reconnectBaseMs ?? 1000;
  const reconnectMaxMs = config.reconnectMaxMs ?? 30000;
  let connection = null;
  let channel = null;
  let consumerTag = null;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let stopped = false;
  let handlerRef = null;

  function scheduleReconnect() {
    if (stopped || !config.enabled || !handlerRef || reconnectTimer) return;
    const delay = Math.min(reconnectBaseMs * 2 ** reconnectAttempt, reconnectMaxMs);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectAndConsume(handlerRef).catch(() => {});
    }, delay);
    reconnectTimer.unref?.();
  }

  // A closed channel can leave its connection open, so the connection is closed too
  // before a new one replaces it. Events from an already replaced connection are ignored.
  function handleDisconnect(failed, error) {
    if (error) status.lastError = stateOf(error);
    if (stopped || connection !== failed) return;
    failed.close?.()?.catch?.(() => {});
    status.connected = false;
    channel = null;
    connection = null;
    consumerTag = null;
    scheduleReconnect();
  }

  async function connectAndConsume(onEvent) {
    if (stopped || !config.enabled) return;
    try {
      const nextConnection = await connect(config.url, { timeout: CONNECT_TIMEOUT_MS });
      if (stopped) {
        await nextConnection.close?.().catch(() => {});
        return;
      }
      connection = nextConnection;
      nextConnection.on?.("error", (error) => handleDisconnect(nextConnection, error));
      nextConnection.on?.("close", () => handleDisconnect(nextConnection));
      const nextChannel = nextConnection.createConfirmChannel
        ? await nextConnection.createConfirmChannel()
        : await nextConnection.createChannel();
      nextChannel.on?.("error", (error) => handleDisconnect(nextConnection, error));
      nextChannel.on?.("close", () => handleDisconnect(nextConnection));

      const deadLetterExchange = `${config.exchange}.dead-letter`;
      await nextChannel.assertExchange(config.exchange, "topic", { durable: true });
      await nextChannel.assertExchange(deadLetterExchange, "topic", { durable: true });
      await nextChannel.assertQueue(`${config.queue}.dlq`, { durable: true });
      await nextChannel.bindQueue(`${config.queue}.dlq`, deadLetterExchange, "#");
      await nextChannel.assertQueue(config.queue, { durable: true, arguments: { "x-dead-letter-exchange": deadLetterExchange } });
      await nextChannel.bindQueue(config.queue, config.exchange, "appointment.created");
      await nextChannel.prefetch(1);
      const consumed = await nextChannel.consume(config.queue, async (message) => {
        if (!message) return;
        const attempt = safeRetryCount(message.properties?.headers);
        let event;
        try {
          event = JSON.parse(message.content.toString("utf8"));
        } catch {
          status.lastError = "invalid_payload";
          status.deadLetteredCount += 1;
          try { nextChannel.nack(message, false, false); } catch { /* channel closed */ }
          return;
        }
        try {
          const correlationId = safeCorrelationId(message.properties?.correlationId) || safeCorrelationId(event.correlationId);
          const outcome = await onEvent({ ...event, correlationId }, "amqp", attempt + 1);
          if (outcome?.duplicate) status.duplicateCount += 1;
          else status.consumedCount += 1;
          try { nextChannel.ack(message); } catch { /* channel closed */ }
        } catch (error) {
          status.lastError = stateOf(error);
          if (error?.statusCode === 400 || attempt + 1 >= maxAttempts) {
            status.deadLetteredCount += 1;
            try { nextChannel.nack(message, false, false); } catch { /* channel closed */ }
            return;
          }
          try {
            const routingKey = message.fields?.routingKey || "appointment.created";
            nextChannel.publish(config.exchange, routingKey, message.content, { ...(message.properties || {}), persistent: true, headers: { ...(message.properties?.headers || {}), "x-retry-count": attempt + 1 } });
            await nextChannel.waitForConfirms?.();
            status.retriedCount += 1;
            nextChannel.ack(message);
          } catch (publishError) {
            status.lastError = stateOf(publishError);
            try { nextChannel.nack(message, false, true); } catch { /* channel closed */ }
          }
        }
      });
      if (stopped || connection !== nextConnection) return;
      channel = nextChannel;
      consumerTag = consumed?.consumerTag || null;
      reconnectAttempt = 0;
      status.connected = true;
      status.lastError = null;
    } catch (error) {
      const failed = connection;
      connection = null;
      channel = null;
      failed?.close?.()?.catch?.(() => {});
      status.connected = false;
      status.lastError = stateOf(error);
      scheduleReconnect();
    }
  }

  return {
    status: () => ({ ...status, queue: config.queue, exchange: config.exchange, deadLetterQueue: `${config.queue}.dlq`, maxAttempts }),
    async start(onEvent) {
      if (!config.enabled) return;
      stopped = false;
      handlerRef = onEvent;
      await connectAndConsume(onEvent);
    },
    async stop() {
      stopped = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const activeChannel = channel;
      const activeConnection = connection;
      const activeTag = consumerTag;
      channel = null;
      connection = null;
      consumerTag = null;
      if (activeTag) await activeChannel?.cancel?.(activeTag).catch(() => {});
      await activeChannel?.close?.().catch(() => {});
      await activeConnection?.close?.().catch(() => {});
      status.connected = false;
    }
  };
}

module.exports = { createNotificationConsumer, safeCorrelationId };

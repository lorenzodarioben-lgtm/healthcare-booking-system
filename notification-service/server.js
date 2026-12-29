const crypto = require("crypto");
const express = require("express");
const { createNotificationConsumer, safeCorrelationId } = require("./src/amqp-consumer");
const { createDeliveryStore } = require("./src/delivery-store");
const { configureHttpServer, createGracefulShutdown, installShutdownHandlers } = require("./src/http-lifecycle");

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY"
  });
  next();
});
app.use(express.json({ limit: "100kb" }));
const deliveries = createDeliveryStore();
const consumer = createNotificationConsumer({
  enabled: String(process.env.RABBITMQ_ENABLED || "false") === "true",
  url: process.env.RABBITMQ_URL || "amqp://rabbitmq:5672",
  exchange: process.env.RABBITMQ_EXCHANGE || "healthcare.events",
  queue: process.env.RABBITMQ_QUEUE || "appointment.notifications",
  maxAttempts: Number(process.env.NOTIFICATION_MAX_ATTEMPTS || 3)
});

function processNotification(event, source = "http", attempt = 1) {
  const input = event && typeof event === "object" && !Array.isArray(event) ? event : {};
  const normalized = Object.prototype.hasOwnProperty.call(input, "payload")
    ? { ...input, correlationId: safeCorrelationId(input.correlationId) }
    : { id: `http-${crypto.randomUUID()}`, correlationId: safeCorrelationId(input.correlationId), payload: input };
  const result = deliveries.process(normalized, source, attempt);
  // Identifiers only: the log line must stay correlatable without carrying event
  // content or patient detail.
  if (source === "amqp") console.log(JSON.stringify({ event: "notification_delivery", correlationId: result.delivery.correlationId, eventId: result.delivery.eventId, appointmentId: result.delivery.appointmentId, duplicate: result.duplicate, attempt: result.delivery.attempt }));
  return result;
}

function recordNotification(event, source = "http", attempt = 1) {
  return processNotification(event, source, attempt).delivery;
}

app.get("/health", (req, res) => res.json({ status: "OK", service: "notification-service", deliveries: deliveries.summary(), rabbitmq: consumer.status() }));
app.get("/ready", (req, res) => {
  const rabbitmq = consumer.status();
  if (rabbitmq.enabled && !rabbitmq.connected) return res.status(503).json({ status: "not_ready", rabbitmq: "unavailable" });
  return res.json({ status: "ready", rabbitmq: rabbitmq.enabled ? "connected" : "disabled" });
});
app.get("/notifications", (req, res) => res.json({ ...deliveries.summary(), notifications: deliveries.list() }));
app.get("/queue/status", (req, res) => res.json(consumer.status()));
app.post("/notifications", (req, res) => res.status(201).json(recordNotification(req.body || {})));

app.use((error, req, res, _next) => {
  if (error?.type === "entity.parse.failed") return res.status(400).json({ error: { code: "BAD_JSON", message: "Request body must be valid JSON" } });
  const status = error?.statusCode && error.statusCode < 500 ? error.statusCode : 500;
  const code = status < 500 && error?.code ? error.code : "INTERNAL_ERROR";
  const message = status < 500 ? error.message : "An unexpected error occurred";
  return res.status(status).json({ error: { code, message } });
});

function startServer(port = process.env.PORT || 4000) {
  const server = configureHttpServer(app.listen(port, () => {
    console.log("Notification service listening");
    consumer.start(processNotification);
  }));
  const shutdown = createGracefulShutdown({
    server,
    stop: () => consumer.stop()
  });
  installShutdownHandlers(shutdown);
  return server;
}

if (require.main === module) startServer();
module.exports = { app, processNotification, recordNotification, startServer };

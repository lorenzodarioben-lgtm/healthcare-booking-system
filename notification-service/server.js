const express = require("express");
const { createNotificationConsumer } = require("./src/amqp-consumer");
const { createDeliveryStore } = require("./src/delivery-store");
const {
  configureHttpServer,
  createGracefulShutdown,
  installShutdownHandlers,
} = require("./src/http-lifecycle");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
const deliveries = createDeliveryStore();
const consumer = createNotificationConsumer({
  enabled: String(process.env.RABBITMQ_ENABLED || "false") === "true",
  url: process.env.RABBITMQ_URL || "amqp://rabbitmq:5672",
  exchange: process.env.RABBITMQ_EXCHANGE || "healthcare.events",
  queue: process.env.RABBITMQ_QUEUE || "appointment.notifications",
  maxAttempts: Number(process.env.NOTIFICATION_MAX_ATTEMPTS || 3),
});

function recordNotification(event, source = "http") {
  const result = deliveries.process(
    event.payload ? event : { id: `http-${Date.now()}`, payload: event },
    source,
    1,
  );
  // Identifiers only: the log line must stay correlatable without carrying event
  // content or patient detail.
  if (source === "amqp")
    console.log(
      JSON.stringify({
        event: "notification_delivery",
        correlationId: result.delivery.correlationId,
        eventId: result.delivery.eventId,
        appointmentId: result.delivery.appointmentId,
        duplicate: result.duplicate,
        attempt: result.delivery.attempt,
      }),
    );
  return result.delivery;
}

app.get("/health", (req, res) =>
  res.json({
    status: "OK",
    service: "notification-service",
    deliveries: deliveries.summary(),
    rabbitmq: consumer.status(),
  }),
);
app.get("/ready", (req, res) => {
  const rabbitmq = consumer.status();
  if (rabbitmq.enabled && !rabbitmq.connected)
    return res
      .status(503)
      .json({ status: "not_ready", rabbitmq: "unavailable" });
  return res.json({
    status: "ready",
    rabbitmq: rabbitmq.enabled ? "connected" : "disabled",
  });
});
app.get("/notifications", (req, res) =>
  res.json({ ...deliveries.summary(), notifications: deliveries.list() }),
);
app.get("/queue/status", (req, res) => res.json(consumer.status()));
app.post("/notifications", (req, res) =>
  res.status(201).json(recordNotification(req.body || {})),
);

function startServer(port = process.env.PORT || 4000) {
  const server = configureHttpServer(
    app.listen(port, () => {
      console.log("Notification service listening");
      consumer.start(recordNotification);
    }),
  );
  const shutdown = createGracefulShutdown({
    server,
    stop: () => consumer.stop(),
  });
  installShutdownHandlers(shutdown);
  return server;
}

if (require.main === module) startServer();
module.exports = { app, recordNotification, startServer };

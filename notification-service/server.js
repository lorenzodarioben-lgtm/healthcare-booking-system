const express = require("express");
const { createNotificationConsumer } = require("./src/amqp-consumer");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
const notifications = [];
const consumer = createNotificationConsumer({ enabled: String(process.env.RABBITMQ_ENABLED || "false") === "true", url: process.env.RABBITMQ_URL || "amqp://rabbitmq:5672", exchange: process.env.RABBITMQ_EXCHANGE || "healthcare.events", queue: process.env.RABBITMQ_QUEUE || "appointment.notifications" });

function recordNotification(event, source = "http") {
  const appointment = event.payload || event;
  const notification = { id: notifications.length + 1, eventId: event.id || null, appointmentId: appointment.id || appointment.appointmentId || null, patientName: appointment.patientName || "", specialist: appointment.specialist || "", status: appointment.status || "Booked", timestamp: new Date().toISOString(), source };
  notifications.push(notification);
  return notification;
}

app.get("/health", (req, res) => res.json({ status: "OK", service: "notification-service", notificationsStored: notifications.length, rabbitmq: consumer.status() }));
app.get("/notifications", (req, res) => res.json({ count: notifications.length, notifications: [...notifications].reverse() }));
app.post("/notifications", (req, res) => res.status(201).json(recordNotification(req.body || {})));

if (require.main === module) app.listen(process.env.PORT || 4000, () => { console.log("Notification service listening"); consumer.start(recordNotification); });
module.exports = { app, recordNotification };

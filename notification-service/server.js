const express = require("express");

const app = express();
const PORT = 4000;

app.use(express.json());

// In-memory store only for the local demo: notifications
// are ephemeral confirmation events, not durable records. Appointment data
// itself remains the responsibility of PostgreSQL in the appointment-service.
const notifications = [];

const POD_NAME = process.env.HOSTNAME || "unknown";
const RABBITMQ_ENABLED = String(process.env.RABBITMQ_ENABLED || "false").toLowerCase() === "true";
const RABBITMQ_URL = process.env.RABBITMQ_URL || "http://rabbitmq:15672";
const RABBITMQ_QUEUE = process.env.RABBITMQ_QUEUE || "appointment.notifications";
const APP_ENV = (process.env.ENV || process.env.NODE_ENV || "development").toLowerCase();
const IS_PRODUCTION_LIKE = APP_ENV === "production" || APP_ENV === "prod";
const KNOWN_WEAK_SECRET_VALUES = new Set([
  "pass" + "word",
  "admin" + "123",
  "gu" + "est",
  "change-me-for-" + "real-use",
  "healthcare-demo-" + "password"
]);

function requireEnv(name, options = {}) {
  const value = process.env[name];

  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();

  if (options.rejectWeak && KNOWN_WEAK_SECRET_VALUES.has(lower)) {
    throw new Error(`Refusing weak default value for environment variable: ${name}`);
  }

  if (options.secret && IS_PRODUCTION_LIKE && lower.startsWith("replace-with-")) {
    throw new Error(`Refusing placeholder secret in production-like environment: ${name}`);
  }

  return trimmed;
}

const RABBITMQ_USER = RABBITMQ_ENABLED ? requireEnv("RABBITMQ_USER", { rejectWeak: true }) : "";
const RABBITMQ_PASSWORD = RABBITMQ_ENABLED
  ? requireEnv("RABBITMQ_PASSWORD", { secret: true, rejectWeak: true })
  : "";
const RABBITMQ_POLL_INTERVAL_MS = parsePositiveInteger(process.env.RABBITMQ_POLL_INTERVAL_MS, 5000);
const RABBITMQ_TIMEOUT_MS = parsePositiveInteger(process.env.RABBITMQ_TIMEOUT_MS, 2000);

const rabbitmqStatus = {
  enabled: RABBITMQ_ENABLED,
  managementUrl: RABBITMQ_URL,
  queue: RABBITMQ_QUEUE,
  connected: false,
  lastPollAt: null,
  lastError: RABBITMQ_ENABLED ? null : "RabbitMQ disabled by RABBITMQ_ENABLED",
  consumedCount: 0,
  lastMessageAt: null
};

let rabbitmqPollInFlight = false;

function parsePositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function rabbitManagementUrl(path) {
  return `${RABBITMQ_URL.replace(/\/$/, "")}${path}`;
}

function rabbitAuthHeader() {
  return `Basic ${Buffer.from(`${RABBITMQ_USER}:${RABBITMQ_PASSWORD}`).toString("base64")}`;
}

async function rabbitManagementFetch(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), RABBITMQ_TIMEOUT_MS);

  try {
    return await fetch(rabbitManagementUrl(path), {
      ...options,
      headers: {
        Authorization: rabbitAuthHeader(),
        "Content-Type": "application/json",
        ...(options.headers || {})
      },
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function ensureRabbitQueue() {
  const response = await rabbitManagementFetch(`/api/queues/%2F/${encodeURIComponent(RABBITMQ_QUEUE)}`, {
    method: "PUT",
    body: JSON.stringify({
      durable: true,
      auto_delete: false,
      arguments: {}
    })
  });

  if (!response.ok) {
    throw new Error(`Queue declaration failed with HTTP ${response.status}`);
  }
}

function recordNotification(body, source) {
  const notification = {
    id: notifications.length + 1,
    appointmentId: body.appointmentId ?? null,
    patientName: typeof body.patientName === "string" ? body.patientName : "",
    specialist: typeof body.specialist === "string" ? body.specialist : "",
    date: typeof body.date === "string" ? body.date : "",
    status: typeof body.status === "string" ? body.status : "Booked",
    message:
      typeof body.message === "string" && body.message.trim()
        ? body.message.trim()
        : `Appointment confirmation for ${body.patientName || "patient"}`,
    timestamp: new Date().toISOString(),
    podName: POD_NAME,
    source
  };

  notifications.push(notification);

  console.log(
    `Notification received via ${source}: appointment ${notification.appointmentId} - ${notification.patientName} - ${notification.specialist} - ${notification.status} (pod ${POD_NAME})`
  );

  return notification;
}

function parseRabbitPayload(message) {
  if (!message || typeof message.payload === "undefined") {
    return {};
  }

  if (typeof message.payload === "object") {
    return message.payload;
  }

  try {
    return JSON.parse(message.payload);
  } catch (error) {
    return {
      message: String(message.payload)
    };
  }
}

async function pollRabbitMQ() {
  if (!RABBITMQ_ENABLED || rabbitmqPollInFlight) {
    return;
  }

  rabbitmqPollInFlight = true;
  rabbitmqStatus.lastPollAt = new Date().toISOString();

  try {
    await ensureRabbitQueue();

    const response = await rabbitManagementFetch(`/api/queues/%2F/${encodeURIComponent(RABBITMQ_QUEUE)}/get`, {
      method: "POST",
      body: JSON.stringify({
        count: 10,
        ackmode: "ack_requeue_false",
        encoding: "auto",
        truncate: 50000
      })
    });

    if (!response.ok) {
      throw new Error(`Queue get failed with HTTP ${response.status}`);
    }

    const messages = await response.json();
    rabbitmqStatus.connected = true;
    rabbitmqStatus.lastError = null;

    for (const message of messages) {
      recordNotification(parseRabbitPayload(message), "rabbitmq");
      rabbitmqStatus.consumedCount += 1;
      rabbitmqStatus.lastMessageAt = new Date().toISOString();
    }
  } catch (error) {
    rabbitmqStatus.connected = false;
    rabbitmqStatus.lastError = error.message;
    console.warn(`RabbitMQ poll failed (non-fatal): ${error.message}`);
  } finally {
    rabbitmqPollInFlight = false;
  }
}

function startRabbitConsumer() {
  if (!RABBITMQ_ENABLED) {
    console.log("RabbitMQ consumer disabled by RABBITMQ_ENABLED=false");
    return;
  }

  console.log(`RabbitMQ consumer polling ${RABBITMQ_URL} queue ${RABBITMQ_QUEUE}`);
  pollRabbitMQ();
  setInterval(pollRabbitMQ, RABBITMQ_POLL_INTERVAL_MS);
}

// Health endpoint used by Kubernetes liveness/readiness probes.
app.get("/health", (req, res) => {
  res.json({
    status: "OK",
    service: "notification-service",
    notificationsStored: notifications.length,
    podName: POD_NAME,
    uptimeSeconds: process.uptime(),
    rabbitmq: {
      enabled: rabbitmqStatus.enabled,
      connected: rabbitmqStatus.connected,
      queue: rabbitmqStatus.queue,
      consumedCount: rabbitmqStatus.consumedCount,
      lastPollAt: rabbitmqStatus.lastPollAt,
      lastError: rabbitmqStatus.lastError
    }
  });
});

// Record an appointment confirmation notification.
app.post("/notifications", (req, res) => {
  const notification = recordNotification(req.body || {}, "direct-http");
  res.status(201).json(notification);
});

// Return all recorded notifications (most recent first).
app.get("/notifications", (req, res) => {
  res.json({
    count: notifications.length,
    podName: POD_NAME,
    notifications: [...notifications].reverse()
  });
});

// Report RabbitMQ consumer status for runtime diagnostics.
app.get("/queue/status", (req, res) => {
  res.json({
    enabled: rabbitmqStatus.enabled,
    connected: rabbitmqStatus.connected,
    managementUrl: rabbitmqStatus.managementUrl,
    queue: rabbitmqStatus.queue,
    pollIntervalMs: RABBITMQ_POLL_INTERVAL_MS,
    consumedCount: rabbitmqStatus.consumedCount,
    lastMessageAt: rabbitmqStatus.lastMessageAt,
    lastPollAt: rabbitmqStatus.lastPollAt,
    lastError: rabbitmqStatus.lastError
  });
});

function resetNotificationsForTest() {
  notifications.length = 0;
  rabbitmqStatus.connected = false;
  rabbitmqStatus.lastPollAt = null;
  rabbitmqStatus.lastError = RABBITMQ_ENABLED ? null : "RabbitMQ disabled by RABBITMQ_ENABLED";
  rabbitmqStatus.consumedCount = 0;
  rabbitmqStatus.lastMessageAt = null;
}

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Notification service running on http://localhost:${PORT} (pod ${POD_NAME})`);
    startRabbitConsumer();
  });
}

module.exports = {
  app,
  parseRabbitPayload,
  recordNotification,
  resetNotificationsForTest
};

const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const net = require("net");
const crypto = require("crypto");

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());

const APP_ENV = (process.env.ENV || process.env.NODE_ENV || "development").toLowerCase();
const IS_PRODUCTION_LIKE = APP_ENV === "production" || APP_ENV === "prod";
const KNOWN_WEAK_SECRET_VALUES = new Set([
  "pass" + "word",
  "admin" + "123",
  "gu" + "est",
  "change-me-for-" + "real-use",
  "healthcare-demo-" + "password",
  "healthcare-" + "demo-jwt-secret-change-for-" + "production"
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

// PostgreSQL connection pool.
// Credentials must be supplied by the runtime environment.
const pool = new Pool({
  host: process.env.DB_HOST || "localhost",
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || "healthcare",
  user: requireEnv("DB_USER", { rejectWeak: true }),
  password: requireEnv("DB_PASSWORD", { secret: true, rejectWeak: true })
});

const VALID_APPOINTMENT_STATUSES = ["Booked", "Completed", "Cancelled"];

// Notification service is reached through the Kubernetes ClusterIP Service name.
const NOTIFICATION_URL = process.env.NOTIFICATION_URL || "http://notification-service:4000";

// RabbitMQ is optional asynchronous messaging infrastructure for appointment
// confirmations. It is deliberately fail-open: if RabbitMQ is unavailable, the
// backend falls back to the existing direct notification-service HTTP call.
const RABBITMQ_ENABLED = String(process.env.RABBITMQ_ENABLED || "false").toLowerCase() === "true";
const RABBITMQ_URL = process.env.RABBITMQ_URL || "http://rabbitmq:15672";
const RABBITMQ_QUEUE = process.env.RABBITMQ_QUEUE || "appointment.notifications";
const RABBITMQ_USER = RABBITMQ_ENABLED ? requireEnv("RABBITMQ_USER", { rejectWeak: true }) : "";
const RABBITMQ_PASSWORD = RABBITMQ_ENABLED
  ? requireEnv("RABBITMQ_PASSWORD", { secret: true, rejectWeak: true })
  : "";
const RABBITMQ_TIMEOUT_MS = parsePositiveInteger(process.env.RABBITMQ_TIMEOUT_MS, 2000);

// Redis is optional. It caches static specialist data only, so Redis outages never break
// appointment CRUD, PostgreSQL access, health checks, metrics, or notification dispatch.
const REDIS_ENABLED = String(process.env.REDIS_ENABLED || "false").toLowerCase() === "true";
const REDIS_HOST = process.env.REDIS_HOST || "redis";
const REDIS_PORT = Number.parseInt(process.env.REDIS_PORT || "6379", 10);
const REDIS_TIMEOUT_MS = 800;
const SPECIALISTS_CACHE_KEY = "healthcare:specialists";
const SPECIALISTS_CACHE_TTL_SECONDS = 300;
const RATE_LIMIT_ENABLED = String(process.env.RATE_LIMIT_ENABLED || "false").toLowerCase() === "true";
const RATE_LIMIT_WINDOW_SECONDS = parsePositiveInteger(process.env.RATE_LIMIT_WINDOW_SECONDS, 60);
const RATE_LIMIT_MAX_REQUESTS = parsePositiveInteger(process.env.RATE_LIMIT_MAX_REQUESTS, 30);
const RATE_LIMIT_KEY_PREFIX = "healthcare:rate-limit";
const AUTH_ENABLED = String(process.env.AUTH_ENABLED || "true").toLowerCase() === "true";
const AUTH_REQUIRED_FOR_CRUD = String(process.env.AUTH_REQUIRED_FOR_CRUD || "false").toLowerCase() === "true";
const DEMO_ADMIN_USER = AUTH_ENABLED ? requireEnv("DEMO_ADMIN_USER", { rejectWeak: true }) : "";
const DEMO_ADMIN_PASSWORD = AUTH_ENABLED
  ? requireEnv("DEMO_ADMIN_PASSWORD", { secret: true, rejectWeak: true })
  : "";
const JWT_SECRET = AUTH_ENABLED ? requireEnv("JWT_SECRET", { secret: true, rejectWeak: true }) : "";
const TOKEN_TTL_SECONDS = parsePositiveInteger(process.env.TOKEN_TTL_SECONDS, 3600);
const SESSION_ENABLED = String(process.env.SESSION_ENABLED || "true").toLowerCase() === "true";
const SESSION_TTL_SECONDS = parsePositiveInteger(process.env.SESSION_TTL_SECONDS, 1800);
const SESSION_KEY_PREFIX = process.env.SESSION_KEY_PREFIX || "healthcare:session";

const redisStatus = {
  enabled: REDIS_ENABLED,
  host: REDIS_HOST,
  port: REDIS_PORT,
  connected: false,
  lastCheckAt: null,
  lastError: REDIS_ENABLED ? null : "Redis disabled by REDIS_ENABLED",
  lastSpecialistsCache: "not_checked"
};

const rateLimitStatus = {
  enabled: RATE_LIMIT_ENABLED,
  failOpen: true,
  windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
  maxRequests: RATE_LIMIT_MAX_REQUESTS,
  keyPrefix: RATE_LIMIT_KEY_PREFIX,
  lastCheckAt: null,
  lastDecision: RATE_LIMIT_ENABLED ? "not_checked" : "disabled",
  lastError: RATE_LIMIT_ENABLED ? null : "Rate limiting disabled by RATE_LIMIT_ENABLED"
};

const sessionStatus = {
  enabled: SESSION_ENABLED,
  redisBacked: true,
  failOpen: false,
  ttlSeconds: SESSION_TTL_SECONDS,
  keyPrefix: SESSION_KEY_PREFIX,
  lastCheckAt: null,
  lastDecision: SESSION_ENABLED ? "not_checked" : "disabled",
  lastError: SESSION_ENABLED ? null : "Session endpoints disabled by SESSION_ENABLED"
};

const rabbitmqStatus = {
  enabled: RABBITMQ_ENABLED,
  failOpen: true,
  managementUrl: RABBITMQ_URL,
  queue: RABBITMQ_QUEUE,
  connected: false,
  lastCheckAt: null,
  lastPublish: RABBITMQ_ENABLED ? "not_checked" : "disabled",
  lastError: RABBITMQ_ENABLED ? null : "RabbitMQ disabled by RABBITMQ_ENABLED",
  fallbackUrl: NOTIFICATION_URL
};

function parsePositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function base64UrlEncode(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
  return buffer
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(value) {
  const padded = `${value}${"=".repeat((4 - (value.length % 4)) % 4)}`;
  return Buffer.from(padded.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function signToken(payload) {
  const header = {
    alg: "HS256",
    typ: "JWT"
  };
  const now = Math.floor(Date.now() / 1000);
  const body = {
    ...payload,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedBody = base64UrlEncode(JSON.stringify(body));
  const signingInput = `${encodedHeader}.${encodedBody}`;
  const signature = crypto
    .createHmac("sha256", JWT_SECRET)
    .update(signingInput)
    .digest();

  return `${signingInput}.${base64UrlEncode(signature)}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string") {
    return { ok: false, error: "Missing token" };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, error: "Invalid token format" };
  }

  const [encodedHeader, encodedBody, providedSignature] = parts;
  const signingInput = `${encodedHeader}.${encodedBody}`;
  const expectedSignature = base64UrlEncode(
    crypto.createHmac("sha256", JWT_SECRET).update(signingInput).digest()
  );
  const expected = Buffer.from(expectedSignature);
  const provided = Buffer.from(providedSignature);

  if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
    return { ok: false, error: "Invalid token signature" };
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encodedBody));
    const now = Math.floor(Date.now() / 1000);

    if (!payload.exp || payload.exp < now) {
      return { ok: false, error: "Token expired" };
    }

    return { ok: true, payload };
  } catch (error) {
    return { ok: false, error: `Invalid token payload: ${error.message}` };
  }
}

function getBearerToken(req) {
  const header = req.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

function requireAuth(req, res, next) {
  if (!AUTH_ENABLED) {
    return res.status(503).json({
      error: "Authentication disabled",
      message: "Auth endpoints are disabled by AUTH_ENABLED=false"
    });
  }

  const verification = verifyToken(getBearerToken(req));

  if (!verification.ok) {
    return res.status(401).json({
      error: "Unauthorized",
      details: verification.error
    });
  }

  req.auth = verification.payload;
  return next();
}

function buildSessionKey(sessionId) {
  return `${SESSION_KEY_PREFIX}:${sessionId}`;
}

function getSessionIdFromRequest(req) {
  const explicitHeader = req.get("x-session-id");

  if (explicitHeader && explicitHeader.trim()) {
    return explicitHeader.trim();
  }

  const authorization = req.get("authorization") || "";
  const authorizationMatch = authorization.match(/^Session\s+(.+)$/i);

  if (authorizationMatch) {
    return authorizationMatch[1].trim();
  }

  if (req.body && typeof req.body.sessionId === "string" && req.body.sessionId.trim()) {
    return req.body.sessionId.trim();
  }

  return null;
}

function safeSessionRecord(record) {
  return {
    username: record.username,
    role: record.role,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    podName: record.podName
  };
}

async function createRedisSession(username, role = "admin") {
  sessionStatus.lastCheckAt = new Date().toISOString();

  if (!SESSION_ENABLED) {
    sessionStatus.lastDecision = "disabled";
    sessionStatus.lastError = "Session endpoints disabled by SESSION_ENABLED";
    return { ok: false, status: 503, error: sessionStatus.lastError };
  }

  if (!REDIS_ENABLED) {
    sessionStatus.lastDecision = "redis_disabled";
    sessionStatus.lastError = "Redis sessions require REDIS_ENABLED=true";
    return { ok: false, status: 503, error: sessionStatus.lastError };
  }

  const redis = await refreshRedisStatus();

  if (!redis.connected) {
    sessionStatus.lastDecision = "redis_unavailable";
    sessionStatus.lastError = redis.lastError || "Redis unavailable";
    return { ok: false, status: 503, error: sessionStatus.lastError };
  }

  const sessionId = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();
  const record = {
    username,
    role,
    createdAt: now.toISOString(),
    expiresAt,
    podName: process.env.HOSTNAME || "unknown"
  };
  const set = await redisCommand(["SETEX", buildSessionKey(sessionId), SESSION_TTL_SECONDS, JSON.stringify(record)]);

  if (!set.ok || set.value !== "OK") {
    sessionStatus.lastDecision = "create_failed";
    sessionStatus.lastError = set.error || `Unexpected Redis SETEX response: ${set.value}`;
    return { ok: false, status: 503, error: sessionStatus.lastError };
  }

  sessionStatus.lastDecision = "created";
  sessionStatus.lastError = null;
  return {
    ok: true,
    sessionId,
    session: safeSessionRecord(record),
    expiresInSeconds: SESSION_TTL_SECONDS
  };
}

async function readRedisSession(sessionId) {
  sessionStatus.lastCheckAt = new Date().toISOString();

  if (!SESSION_ENABLED) {
    sessionStatus.lastDecision = "disabled";
    sessionStatus.lastError = "Session endpoints disabled by SESSION_ENABLED";
    return { ok: false, status: 503, error: sessionStatus.lastError };
  }

  if (!sessionId) {
    sessionStatus.lastDecision = "missing_session";
    sessionStatus.lastError = null;
    return { ok: false, status: 200, missing: true, error: "No session id supplied" };
  }

  const value = await redisCommand(["GET", buildSessionKey(sessionId)]);

  if (!value.ok) {
    sessionStatus.lastDecision = "read_failed";
    sessionStatus.lastError = value.error || "Redis session read failed";
    return { ok: false, status: 503, error: sessionStatus.lastError };
  }

  if (!value.value) {
    sessionStatus.lastDecision = "not_found";
    sessionStatus.lastError = null;
    return { ok: false, status: 200, missing: true, error: "Session not found or expired" };
  }

  try {
    const record = JSON.parse(value.value);
    const ttl = await redisCommand(["TTL", buildSessionKey(sessionId)]);
    sessionStatus.lastDecision = "valid";
    sessionStatus.lastError = null;
    return {
      ok: true,
      session: safeSessionRecord(record),
      ttlSeconds: ttl.ok && Number.isFinite(ttl.value) ? ttl.value : null
    };
  } catch (error) {
    sessionStatus.lastDecision = "parse_failed";
    sessionStatus.lastError = `Session JSON parse failed: ${error.message}`;
    return { ok: false, status: 500, error: sessionStatus.lastError };
  }
}

async function deleteRedisSession(sessionId) {
  sessionStatus.lastCheckAt = new Date().toISOString();

  if (!SESSION_ENABLED) {
    sessionStatus.lastDecision = "disabled";
    sessionStatus.lastError = "Session endpoints disabled by SESSION_ENABLED";
    return { ok: false, status: 503, error: sessionStatus.lastError };
  }

  if (!sessionId) {
    sessionStatus.lastDecision = "missing_session";
    sessionStatus.lastError = null;
    return { ok: false, status: 400, error: "No session id supplied" };
  }

  const deleted = await redisCommand(["DEL", buildSessionKey(sessionId)]);

  if (!deleted.ok) {
    sessionStatus.lastDecision = "delete_failed";
    sessionStatus.lastError = deleted.error || "Redis session delete failed";
    return { ok: false, status: 503, error: sessionStatus.lastError };
  }

  sessionStatus.lastDecision = deleted.value > 0 ? "deleted" : "not_found";
  sessionStatus.lastError = null;
  return { ok: true, deleted: deleted.value > 0 };
}

function buildNotificationPayload(appointment) {
  return {
    appointmentId: appointment.id,
    patientName: appointment.patientName,
    specialist: appointment.specialist,
    date: appointment.date,
    status: appointment.status,
    message: `Appointment ${appointment.status} for ${appointment.patientName} with ${appointment.specialist} on ${appointment.date}`
  };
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

async function publishNotificationToRabbitMQ(payload) {
  rabbitmqStatus.lastCheckAt = new Date().toISOString();

  if (!RABBITMQ_ENABLED) {
    rabbitmqStatus.connected = false;
    rabbitmqStatus.lastPublish = "disabled";
    rabbitmqStatus.lastError = "RabbitMQ disabled by RABBITMQ_ENABLED";
    return { ok: false, skipped: true, error: rabbitmqStatus.lastError };
  }

  try {
    await ensureRabbitQueue();

    const response = await rabbitManagementFetch("/api/exchanges/%2F/amq.default/publish", {
      method: "POST",
      body: JSON.stringify({
        properties: {
          content_type: "application/json",
          delivery_mode: 2
        },
        routing_key: RABBITMQ_QUEUE,
        payload: JSON.stringify(payload),
        payload_encoding: "string"
      })
    });

    if (!response.ok) {
      throw new Error(`Publish failed with HTTP ${response.status}`);
    }

    const result = await response.json();

    if (!result.routed) {
      throw new Error("Publish succeeded but message was not routed to the queue");
    }

    rabbitmqStatus.connected = true;
    rabbitmqStatus.lastPublish = "queued";
    rabbitmqStatus.lastError = null;
    return { ok: true };
  } catch (error) {
    rabbitmqStatus.connected = false;
    rabbitmqStatus.lastPublish = "fallback_http";
    rabbitmqStatus.lastError = error.message;
    return { ok: false, skipped: false, error: error.message };
  }
}

async function refreshRabbitMQStatus() {
  rabbitmqStatus.lastCheckAt = new Date().toISOString();

  if (!RABBITMQ_ENABLED) {
    rabbitmqStatus.connected = false;
    rabbitmqStatus.lastError = "RabbitMQ disabled by RABBITMQ_ENABLED";
    return rabbitmqStatus;
  }

  try {
    const response = await rabbitManagementFetch(`/api/queues/%2F/${encodeURIComponent(RABBITMQ_QUEUE)}`);

    if (!response.ok) {
      throw new Error(`Queue status failed with HTTP ${response.status}`);
    }

    const queue = await response.json();
    rabbitmqStatus.connected = true;
    rabbitmqStatus.messagesReady = queue.messages_ready;
    rabbitmqStatus.messagesUnacknowledged = queue.messages_unacknowledged;
    rabbitmqStatus.consumers = queue.consumers;
    rabbitmqStatus.lastError = null;
  } catch (error) {
    rabbitmqStatus.connected = false;
    rabbitmqStatus.lastError = error.message;
  }

  return rabbitmqStatus;
}

async function sendNotificationDirect(payload) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);

  try {
    const response = await fetch(`${NOTIFICATION_URL}/notifications`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (response.ok) {
      console.log(`Notification dispatched directly for appointment ${payload.appointmentId}`);
    } else {
      console.warn(`Notification service responded with status ${response.status} for appointment ${payload.appointmentId}`);
    }
  } catch (error) {
    console.warn(`Direct notification dispatch failed (non-fatal) for appointment ${payload.appointmentId}: ${error.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

// Fire-and-forget appointment confirmation. Notification problems can never
// make appointment creation fail. RabbitMQ is used first when enabled; the
// direct HTTP notification-service call remains as a fallback.
async function sendNotification(appointment) {
  const payload = buildNotificationPayload(appointment);
  const queued = await publishNotificationToRabbitMQ(payload);

  if (queued.ok) {
    console.log(`Notification queued in RabbitMQ for appointment ${appointment.id}`);
    return;
  }

  if (!queued.skipped) {
    console.warn(`RabbitMQ notification publish failed (non-fatal) for appointment ${appointment.id}: ${queued.error}`);
  }

  await sendNotificationDirect(payload);
}

const specialists = [
  {
    id: 1,
    name: "Dr Emily Carter",
    specialty: "Cardiologist",
    location: "Melbourne Clinic",
    availableDays: ["Monday", "Wednesday", "Friday"]
  },
  {
    id: 2,
    name: "Dr James Wilson",
    specialty: "Dermatologist",
    location: "Skin Health Centre",
    availableDays: ["Tuesday", "Thursday"]
  },
  {
    id: 3,
    name: "Dr Aisha Khan",
    specialty: "Neurologist",
    location: "Central Neurology",
    availableDays: ["Monday", "Thursday"]
  },
  {
    id: 4,
    name: "Dr Daniel Lee",
    specialty: "General Practitioner",
    location: "City Medical Centre",
    availableDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
  }
];

function encodeRedisCommand(parts) {
  return `*${parts.length}\r\n${parts
    .map((part) => {
      const value = String(part);
      return `$${Buffer.byteLength(value)}\r\n${value}\r\n`;
    })
    .join("")}`;
}

function parseRedisResponse(buffer) {
  const response = buffer.toString("utf8");
  const prefix = response[0];
  const lineEnd = response.indexOf("\r\n");
  const firstLine = lineEnd >= 0 ? response.slice(0, lineEnd) : response;

  if (prefix === "+") {
    return firstLine.slice(1);
  }

  if (prefix === ":") {
    return Number.parseInt(firstLine.slice(1), 10);
  }

  if (prefix === "$") {
    const length = Number.parseInt(firstLine.slice(1), 10);

    if (length === -1) {
      return null;
    }

    const valueStart = lineEnd + 2;
    return response.slice(valueStart, valueStart + length);
  }

  if (prefix === "-") {
    throw new Error(firstLine.slice(1) || "Redis error");
  }

  throw new Error("Unexpected Redis response");
}

function redisCommand(parts) {
  if (!REDIS_ENABLED) {
    return Promise.resolve({ ok: false, skipped: true, error: "Redis disabled" });
  }

  return new Promise((resolve) => {
    const chunks = [];
    let settled = false;
    let socket;

    const finish = (result) => {
      if (settled) {
        return;
      }

      settled = true;

      if (socket && !socket.destroyed) {
        socket.destroy();
      }

      resolve(result);
    };

    const fail = (error) => {
      finish({ ok: false, error: error.message });
    };

    socket = net.createConnection({ host: REDIS_HOST, port: REDIS_PORT }, () => {
      socket.write(encodeRedisCommand(parts));
    });

    socket.setTimeout(REDIS_TIMEOUT_MS, () => {
      fail(new Error(`Redis command timed out after ${REDIS_TIMEOUT_MS}ms`));
    });

    socket.on("data", (chunk) => {
      chunks.push(chunk);

      setTimeout(() => {
        if (settled) {
          return;
        }

        try {
          finish({ ok: true, value: parseRedisResponse(Buffer.concat(chunks)) });
        } catch (error) {
          fail(error);
        }
      }, 5);
    });

    socket.on("error", fail);

    socket.on("close", () => {
      if (settled) {
        return;
      }

      if (chunks.length > 0) {
        try {
          finish({ ok: true, value: parseRedisResponse(Buffer.concat(chunks)) });
        } catch (error) {
          fail(error);
        }
      } else {
        fail(new Error("Redis connection closed without a response"));
      }
    });
  });
}

async function refreshRedisStatus() {
  redisStatus.lastCheckAt = new Date().toISOString();

  if (!REDIS_ENABLED) {
    redisStatus.connected = false;
    redisStatus.lastError = "Redis disabled by REDIS_ENABLED";
    return redisStatus;
  }

  const result = await redisCommand(["PING"]);

  if (result.ok && result.value === "PONG") {
    redisStatus.connected = true;
    redisStatus.lastError = null;
  } else {
    redisStatus.connected = false;
    redisStatus.lastError = result.error || `Unexpected PING response: ${result.value}`;
  }

  return redisStatus;
}

function getRateLimitClientId(req) {
  const rawClient = req.ip || req.socket?.remoteAddress || "unknown";
  return encodeURIComponent(String(rawClient));
}

function buildRateLimitKey(routeName, clientId) {
  return `${RATE_LIMIT_KEY_PREFIX}:${routeName}:${clientId}`;
}

function applyRateLimit(routeName) {
  return async (req, res, next) => {
    rateLimitStatus.lastCheckAt = new Date().toISOString();

    if (!RATE_LIMIT_ENABLED) {
      rateLimitStatus.lastDecision = "disabled";
      rateLimitStatus.lastError = "Rate limiting disabled by RATE_LIMIT_ENABLED";
      return next();
    }

    const clientId = getRateLimitClientId(req);
    const key = buildRateLimitKey(routeName, clientId);
    const increment = await redisCommand(["INCR", key]);

    if (!increment.ok || !Number.isFinite(increment.value)) {
      rateLimitStatus.lastDecision = "fail_open";
      rateLimitStatus.lastError = increment.error || `Unexpected Redis INCR response: ${increment.value}`;
      console.warn(`Rate limit check failed open for ${routeName}: ${rateLimitStatus.lastError}`);
      return next();
    }

    const currentCount = increment.value;

    if (currentCount === 1) {
      const expire = await redisCommand(["EXPIRE", key, RATE_LIMIT_WINDOW_SECONDS]);

      if (!expire.ok) {
        console.warn(`Rate limit EXPIRE failed for ${routeName} (non-fatal): ${expire.error}`);
      }
    }

    const remaining = Math.max(RATE_LIMIT_MAX_REQUESTS - currentCount, 0);
    res.set("X-RateLimit-Limit", String(RATE_LIMIT_MAX_REQUESTS));
    res.set("X-RateLimit-Remaining", String(remaining));
    res.set("X-RateLimit-Window-Seconds", String(RATE_LIMIT_WINDOW_SECONDS));

    if (currentCount > RATE_LIMIT_MAX_REQUESTS) {
      rateLimitStatus.lastDecision = "blocked";
      rateLimitStatus.lastError = null;
      res.set("Retry-After", String(RATE_LIMIT_WINDOW_SECONDS));
      return res.status(429).json({
        error: "Too many requests",
        message: "Rate limit exceeded for this endpoint. Please retry later.",
        route: routeName,
        limit: RATE_LIMIT_MAX_REQUESTS,
        windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
        failOpen: true
      });
    }

    rateLimitStatus.lastDecision = "allowed";
    rateLimitStatus.lastError = null;
    return next();
  };
}

async function getSpecialistsWithOptionalCache() {
  if (!REDIS_ENABLED) {
    redisStatus.lastSpecialistsCache = "bypass_disabled";
    return { specialists, cache: "BYPASS" };
  }

  const cached = await redisCommand(["GET", SPECIALISTS_CACHE_KEY]);

  if (cached.ok && cached.value) {
    try {
      redisStatus.connected = true;
      redisStatus.lastError = null;
      redisStatus.lastSpecialistsCache = "hit";
      return { specialists: JSON.parse(cached.value), cache: "HIT" };
    } catch (error) {
      redisStatus.lastError = `Cached specialists JSON parse failed: ${error.message}`;
      console.warn(redisStatus.lastError);
    }
  }

  if (!cached.ok && !cached.skipped) {
    redisStatus.connected = false;
    redisStatus.lastError = cached.error;
    redisStatus.lastSpecialistsCache = "fallback";
    console.warn(`Redis GET failed for specialists cache (non-fatal): ${cached.error}`);
    return { specialists, cache: "FALLBACK" };
  }

  const setResult = await redisCommand([
    "SETEX",
    SPECIALISTS_CACHE_KEY,
    SPECIALISTS_CACHE_TTL_SECONDS,
    JSON.stringify(specialists)
  ]);

  if (setResult.ok) {
    redisStatus.connected = true;
    redisStatus.lastError = null;
    redisStatus.lastSpecialistsCache = "miss";
    return { specialists, cache: "MISS" };
  }

  redisStatus.connected = false;
  redisStatus.lastError = setResult.error;
  redisStatus.lastSpecialistsCache = "fallback";
  console.warn(`Redis SETEX failed for specialists cache (non-fatal): ${setResult.error}`);
  return { specialists, cache: "FALLBACK" };
}

function parseAppointmentId(id) {
  const parsedId = Number.parseInt(id, 10);

  if (Number.isNaN(parsedId) || parsedId <= 0) {
    return null;
  }

  return parsedId;
}

function validateAppointmentPayload(body) {
  const patientName = typeof body.patientName === "string" ? body.patientName.trim() : "";
  const specialist = typeof body.specialist === "string" ? body.specialist.trim() : "";
  const date = typeof body.date === "string" ? body.date.trim() : "";
  const status = typeof body.status === "string" && body.status.trim()
    ? body.status.trim()
    : "Booked";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const validationErrors = [];

  if (!patientName) {
    validationErrors.push("patientName is required");
  } else if (patientName.length < 2) {
    validationErrors.push("patientName must be at least 2 characters");
  }

  if (!specialist) {
    validationErrors.push("specialist is required");
  }

  if (!date) {
    validationErrors.push("date is required");
  }

  if (!VALID_APPOINTMENT_STATUSES.includes(status)) {
    validationErrors.push(`status must be one of: ${VALID_APPOINTMENT_STATUSES.join(", ")}`);
  }

  return {
    values: {
      patientName,
      specialist,
      date,
      status,
      notes
    },
    validationErrors
  };
}

function validatePatientPayload(body) {
  const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const dateOfBirth = typeof body.dateOfBirth === "string" ? body.dateOfBirth.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const validationErrors = [];

  if (!fullName) {
    validationErrors.push("fullName is required");
  } else if (fullName.length < 2) {
    validationErrors.push("fullName must be at least 2 characters");
  }

  if (!email) {
    validationErrors.push("email is required");
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    validationErrors.push("email must be a valid email address");
  }

  return {
    values: {
      fullName,
      email,
      phone,
      dateOfBirth,
      notes
    },
    validationErrors
  };
}

function validateDoctorPayload(body) {
  const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
  const specialty = typeof body.specialty === "string" ? body.specialty.trim() : "";
  const location = typeof body.location === "string" ? body.location.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const availableDaysInput = Array.isArray(body.availableDays)
    ? body.availableDays
    : typeof body.availableDays === "string"
      ? body.availableDays.split(",")
      : [];
  const availableDays = availableDaysInput
    .map((day) => String(day).trim())
    .filter(Boolean);
  const validationErrors = [];

  if (!fullName) {
    validationErrors.push("fullName is required");
  } else if (fullName.length < 2) {
    validationErrors.push("fullName must be at least 2 characters");
  }

  if (!specialty) {
    validationErrors.push("specialty is required");
  }

  if (!location) {
    validationErrors.push("location is required");
  }

  return {
    values: {
      fullName,
      specialty,
      location,
      availableDays,
      notes
    },
    validationErrors
  };
}

function rowToDoctor(row) {
  return {
    ...row,
    availableDays: typeof row.availableDays === "string" && row.availableDays
      ? row.availableDays.split(",").map((day) => day.trim()).filter(Boolean)
      : []
  };
}

// Create appointments table if it does not already exist.
async function initialiseDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id SERIAL PRIMARY KEY,
      patient_name TEXT NOT NULL,
      specialist TEXT NOT NULL,
      date TEXT NOT NULL
    );
  `);

  await pool.query(`
    ALTER TABLE appointments
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Booked';
  `);

  await pool.query(`
    ALTER TABLE appointments
    ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS patients (
      id SERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      date_of_birth TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT ''
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS doctors (
      id SERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      specialty TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      available_days TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT ''
    );
  `);

  await pool.query(`
    INSERT INTO patients (full_name, email, phone, date_of_birth, notes)
    SELECT full_name, email, phone, date_of_birth, notes
    FROM (
      VALUES
        ('John Smith', 'john.smith@example.local', '0400 111 222', '1985-03-12', 'Seed patient from original appointment data'),
        ('Sarah Lee', 'sarah.lee@example.local', '0400 333 444', '1990-07-25', 'Seed patient from original appointment data'),
        ('Michael Brown', 'michael.brown@example.local', '0400 555 666', '1978-11-08', 'Seed patient from original appointment data')
    ) AS seed(full_name, email, phone, date_of_birth, notes)
    WHERE NOT EXISTS (SELECT 1 FROM patients);
  `);

  await pool.query(`
    INSERT INTO doctors (full_name, specialty, location, available_days, notes)
    SELECT full_name, specialty, location, available_days, notes
    FROM (
      VALUES
        ('Dr Emily Carter', 'Cardiologist', 'Melbourne Clinic', 'Monday,Wednesday,Friday', 'Seed doctor for demo specialist list'),
        ('Dr James Wilson', 'Dermatologist', 'Skin Health Centre', 'Tuesday,Thursday', 'Seed doctor for demo specialist list'),
        ('Dr Aisha Khan', 'Neurologist', 'Central Neurology', 'Monday,Thursday', 'Seed doctor for demo specialist list'),
        ('Dr Daniel Lee', 'General Practitioner', 'City Medical Centre', 'Monday,Tuesday,Wednesday,Thursday,Friday', 'Seed doctor for demo specialist list')
    ) AS seed(full_name, specialty, location, available_days, notes)
    WHERE NOT EXISTS (SELECT 1 FROM doctors);
  `);

  console.log("Database initialised successfully");
}

// Liveness probe endpoint. It proves the Node.js process is alive and does not query the database.
app.get("/live", (req, res) => {
  res.json({
    status: "alive",
    podName: process.env.HOSTNAME || "unknown",
    uptimeSeconds: process.uptime()
  });
});

// Readiness probe endpoint. It proves the pod can serve traffic and reach PostgreSQL.
app.get("/ready", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      status: "ready",
      database: "connected",
      dbHost: process.env.DB_HOST || "localhost",
      podName: process.env.HOSTNAME || "unknown"
    });
  } catch (error) {
    res.status(503).json({
      status: "not ready",
      database: "disconnected",
      dbHost: process.env.DB_HOST || "localhost",
      podName: process.env.HOSTNAME || "unknown",
      error: error.message
    });
  }
});

// Health endpoint shows Kubernetes ConfigMap values and database target.
app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      status: "OK",
      message: "Appointment service is running",
      appName: process.env.APP_NAME || "Default App",
      environment: process.env.ENV || "unknown",
      database: "connected",
      dbHost: process.env.DB_HOST || "localhost"
    });
  } catch (error) {
    res.status(500).json({
      status: "ERROR",
      message: "Appointment service is running, but database connection failed",
      appName: process.env.APP_NAME || "Default App",
      environment: process.env.ENV || "unknown",
      database: "disconnected",
      error: error.message
    });
  }
});

// Authentication scaffold for admin-only runtime endpoints.
// Existing frontend CRUD routes remain open unless AUTH_REQUIRED_FOR_CRUD is
// enabled later; the protected admin endpoint proves token verification safely.
app.get("/auth/status", (req, res) => {
  res.json({
    enabled: AUTH_ENABLED,
    authRequiredForCrud: AUTH_REQUIRED_FOR_CRUD,
    tokenType: "Bearer",
    algorithm: "HS256",
    tokenTtlSeconds: TOKEN_TTL_SECONDS,
    redisSessions: {
      enabled: SESSION_ENABLED,
      redisBacked: true,
      ttlSeconds: SESSION_TTL_SECONDS,
      keyPrefix: SESSION_KEY_PREFIX,
      lastDecision: sessionStatus.lastDecision,
      lastError: sessionStatus.lastError
    },
    demoUserConfigured: Boolean(DEMO_ADMIN_USER),
    protectedEndpoints: ["/auth/verify", "/admin/system-summary"],
    sessionEndpoints: [
      "POST /auth/session/login",
      "GET /auth/session/status",
      "POST /auth/session/logout"
    ]
  });
});

app.post("/auth/login", (req, res) => {
  if (!AUTH_ENABLED) {
    return res.status(503).json({
      error: "Authentication disabled",
      message: "Auth endpoints are disabled by AUTH_ENABLED=false"
    });
  }

  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (username !== DEMO_ADMIN_USER || password !== DEMO_ADMIN_PASSWORD) {
    return res.status(401).json({
      error: "Invalid credentials"
    });
  }

  const token = signToken({
    sub: username,
    role: "admin"
  });

  res.json({
    token,
    tokenType: "Bearer",
    expiresInSeconds: TOKEN_TTL_SECONDS
  });
});

app.get("/auth/verify", requireAuth, (req, res) => {
  res.json({
    valid: true,
    subject: req.auth.sub,
    role: req.auth.role,
    expiresAtUnix: req.auth.exp
  });
});

app.post("/auth/session/login", async (req, res) => {
  if (!AUTH_ENABLED) {
    return res.status(503).json({
      error: "Authentication disabled",
      message: "Auth endpoints are disabled by AUTH_ENABLED=false"
    });
  }

  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (username !== DEMO_ADMIN_USER || password !== DEMO_ADMIN_PASSWORD) {
    sessionStatus.lastCheckAt = new Date().toISOString();
    sessionStatus.lastDecision = "invalid_credentials";
    sessionStatus.lastError = null;
    return res.status(401).json({
      error: "Invalid credentials"
    });
  }

  const session = await createRedisSession(username, "admin");

  if (!session.ok) {
    return res.status(session.status || 503).json({
      error: "Session unavailable",
      details: session.error,
      redisBacked: true,
      failOpen: false
    });
  }

  return res.status(201).json({
    sessionId: session.sessionId,
    tokenType: "Session",
    expiresInSeconds: session.expiresInSeconds,
    session: session.session,
    storage: {
      type: "redis",
      host: REDIS_HOST,
      port: REDIS_PORT,
      keyPrefix: SESSION_KEY_PREFIX
    }
  });
});

app.get("/auth/session/status", async (req, res) => {
  const redis = await refreshRedisStatus();
  const sessionId = getSessionIdFromRequest(req);
  const result = await readRedisSession(sessionId);

  if (result.ok) {
    return res.json({
      enabled: SESSION_ENABLED,
      redisBacked: true,
      authenticated: true,
      ttlSeconds: result.ttlSeconds,
      session: result.session,
      redis: {
        enabled: REDIS_ENABLED,
        connected: redis.connected,
        host: REDIS_HOST,
        port: REDIS_PORT
      }
    });
  }

  if (result.status && result.status !== 200) {
    return res.status(result.status).json({
      enabled: SESSION_ENABLED,
      redisBacked: true,
      authenticated: false,
      error: result.error,
      redis: {
        enabled: REDIS_ENABLED,
        connected: redis.connected,
        host: REDIS_HOST,
        port: REDIS_PORT,
        lastError: redis.lastError
      }
    });
  }

  return res.json({
    enabled: SESSION_ENABLED,
    redisBacked: true,
    authenticated: false,
    reason: result.error,
    ttlSeconds: null,
    redis: {
      enabled: REDIS_ENABLED,
      connected: redis.connected,
      host: REDIS_HOST,
      port: REDIS_PORT,
      lastError: redis.lastError
    }
  });
});

app.post("/auth/session/logout", async (req, res) => {
  const result = await deleteRedisSession(getSessionIdFromRequest(req));

  if (!result.ok) {
    return res.status(result.status || 503).json({
      error: "Could not log out session",
      details: result.error
    });
  }

  return res.json({
    message: result.deleted ? "Session logged out" : "Session not found or already expired",
    deleted: result.deleted
  });
});

app.get("/admin/system-summary", requireAuth, (req, res) => {
  res.json({
    appName: process.env.APP_NAME || "Default App",
    environment: process.env.ENV || "unknown",
    podName: process.env.HOSTNAME || "unknown",
    auth: {
      enabled: AUTH_ENABLED,
      authRequiredForCrud: AUTH_REQUIRED_FOR_CRUD,
      currentRole: req.auth.role,
      redisSessions: {
        enabled: SESSION_ENABLED,
        ttlSeconds: SESSION_TTL_SECONDS,
        keyPrefix: SESSION_KEY_PREFIX
      }
    },
    redis: {
      enabled: REDIS_ENABLED,
      host: REDIS_HOST,
      port: REDIS_PORT,
      rateLimitEnabled: RATE_LIMIT_ENABLED,
      rateLimitWindowSeconds: RATE_LIMIT_WINDOW_SECONDS,
      rateLimitMaxRequests: RATE_LIMIT_MAX_REQUESTS
    },
    services: {
      databaseHost: process.env.DB_HOST || "localhost",
      notificationUrl: NOTIFICATION_URL,
      rabbitmqEnabled: RABBITMQ_ENABLED,
      rabbitmqManagementUrl: RABBITMQ_URL,
      rabbitmqQueue: RABBITMQ_QUEUE
    },
    protectedEndpoints: ["/auth/verify", "/admin/system-summary"]
  });
});

// This endpoint is for bounded local HPA demonstration only.
// It does not access or modify appointment data.
app.get("/load", applyRateLimit("load-demo"), (req, res) => {
  const parsedDurationMs = Number.parseInt(req.query.durationMs, 10);
  let requestedDurationMs = 3000;

  if (Number.isFinite(parsedDurationMs) && parsedDurationMs > 0) {
    requestedDurationMs = Math.min(parsedDurationMs, 5000);
  }

  const startTime = Date.now();
  const endTime = startTime + requestedDurationMs;
  let iterations = 0;
  let accumulator = 0;

  while (Date.now() < endTime) {
    accumulator += Math.sqrt(iterations % 1000);
    iterations += 1;
  }

  res.json({
    status: "completed",
    message: "CPU load generated for HPA demonstration",
    requestedDurationMs,
    actualDurationMs: Date.now() - startTime,
    iterations,
    podName: process.env.HOSTNAME || "unknown"
  });
});

// Return demo specialist data for the booking interface.
// Redis is an optional cache only; static specialist data is returned if Redis is unavailable.
app.get("/specialists", async (req, res) => {
  const result = await getSpecialistsWithOptionalCache();
  res.set("X-Cache", result.cache);
  res.json(result.specialists);
});

// Report optional Redis cache status for runtime diagnostics.
app.get("/cache/status", async (req, res) => {
  const status = await refreshRedisStatus();

  res.json({
    enabled: status.enabled,
    connected: status.connected,
    host: status.host,
    port: status.port,
    cacheKey: SPECIALISTS_CACHE_KEY,
    ttlSeconds: SPECIALISTS_CACHE_TTL_SECONDS,
    cachedEndpoint: "/specialists",
    lastSpecialistsCache: status.lastSpecialistsCache,
    lastCheckAt: status.lastCheckAt,
    lastError: status.lastError
  });
});

// Report RabbitMQ async queue status for runtime diagnostics. The backend uses
// RabbitMQ as the preferred notification path only when enabled; failures fall
// back to direct HTTP notification dispatch.
app.get("/queue/status", async (req, res) => {
  const status = await refreshRabbitMQStatus();

  res.json({
    enabled: status.enabled,
    connected: status.connected,
    failOpen: status.failOpen,
    managementUrl: status.managementUrl,
    queue: status.queue,
    messagesReady: status.messagesReady ?? null,
    messagesUnacknowledged: status.messagesUnacknowledged ?? null,
    consumers: status.consumers ?? null,
    lastPublish: status.lastPublish,
    lastCheckAt: status.lastCheckAt,
    lastError: status.lastError,
    fallbackUrl: status.fallbackUrl
  });
});

// Report Redis-backed rate limiting status. Rate limiting protects the HPA load
// demo and mutating appointment routes, and fails open if Redis is unavailable.
app.get("/rate-limit/status", async (req, res) => {
  const status = await refreshRedisStatus();

  res.json({
    enabled: RATE_LIMIT_ENABLED,
    failOpen: true,
    windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
    maxRequests: RATE_LIMIT_MAX_REQUESTS,
    keyPrefix: RATE_LIMIT_KEY_PREFIX,
    redisEnabled: REDIS_ENABLED,
    redisConnected: status.connected,
    redisHost: status.host,
    redisPort: status.port,
    protectedRoutes: [
      { method: "GET", path: "/load", route: "load-demo" },
      { method: "POST", path: "/appointments", route: "create-appointment" },
      { method: "PUT", path: "/appointments/:id", route: "update-appointment" },
      { method: "DELETE", path: "/appointments/:id", route: "delete-appointment" },
      { method: "POST", path: "/patients", route: "create-patient" },
      { method: "PUT", path: "/patients/:id", route: "update-patient" },
      { method: "DELETE", path: "/patients/:id", route: "delete-patient" },
      { method: "POST", path: "/doctors", route: "create-doctor" },
      { method: "PUT", path: "/doctors/:id", route: "update-doctor" },
      { method: "DELETE", path: "/doctors/:id", route: "delete-doctor" }
    ],
    lastCheckAt: rateLimitStatus.lastCheckAt,
    lastDecision: rateLimitStatus.lastDecision,
    lastError: rateLimitStatus.lastError
  });
});

// Patient registry endpoints. These are additive healthcare-domain APIs and do
// not alter the original appointment rows.
app.get("/patients", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        id,
        full_name AS "fullName",
        email,
        phone,
        date_of_birth AS "dateOfBirth",
        notes
      FROM patients
      ORDER BY id;
    `);

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch patients",
      details: error.message
    });
  }
});

app.get("/patients/:id", async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid patient id" });
  }

  try {
    const result = await pool.query(
      `
      SELECT
        id,
        full_name AS "fullName",
        email,
        phone,
        date_of_birth AS "dateOfBirth",
        notes
      FROM patients
      WHERE id = $1;
      `,
      [id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Patient not found" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch patient",
      details: error.message
    });
  }
});

app.post("/patients", applyRateLimit("create-patient"), async (req, res) => {
  const { values, validationErrors } = validatePatientPayload(req.body);

  if (validationErrors.length > 0) {
    return res.status(400).json({
      error: "Invalid patient request",
      details: validationErrors
    });
  }

  try {
    const result = await pool.query(
      `
      INSERT INTO patients (full_name, email, phone, date_of_birth, notes)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING
        id,
        full_name AS "fullName",
        email,
        phone,
        date_of_birth AS "dateOfBirth",
        notes;
      `,
      [values.fullName, values.email, values.phone, values.dateOfBirth, values.notes]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Patient email already exists" });
    }

    res.status(500).json({
      error: "Failed to create patient",
      details: error.message
    });
  }
});

app.put("/patients/:id", applyRateLimit("update-patient"), async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid patient id" });
  }

  const { values, validationErrors } = validatePatientPayload(req.body);

  if (validationErrors.length > 0) {
    return res.status(400).json({
      error: "Invalid patient request",
      details: validationErrors
    });
  }

  try {
    const result = await pool.query(
      `
      UPDATE patients
      SET
        full_name = $1,
        email = $2,
        phone = $3,
        date_of_birth = $4,
        notes = $5
      WHERE id = $6
      RETURNING
        id,
        full_name AS "fullName",
        email,
        phone,
        date_of_birth AS "dateOfBirth",
        notes;
      `,
      [values.fullName, values.email, values.phone, values.dateOfBirth, values.notes, id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Patient not found" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Patient email already exists" });
    }

    res.status(500).json({
      error: "Failed to update patient",
      details: error.message
    });
  }
});

app.delete("/patients/:id", applyRateLimit("delete-patient"), async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid patient id" });
  }

  try {
    const result = await pool.query(
      "DELETE FROM patients WHERE id = $1 RETURNING id;",
      [id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Patient not found" });
    }

    res.json({ message: "Patient deleted successfully" });
  } catch (error) {
    res.status(500).json({
      error: "Failed to delete patient",
      details: error.message
    });
  }
});

// Doctor registry endpoints. The frontend still uses /specialists for the main
// demo, while these APIs add a fuller healthcare domain model.
app.get("/doctors", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        id,
        full_name AS "fullName",
        specialty,
        location,
        available_days AS "availableDays",
        notes
      FROM doctors
      ORDER BY id;
    `);

    res.json(result.rows.map(rowToDoctor));
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch doctors",
      details: error.message
    });
  }
});

app.get("/doctors/:id", async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid doctor id" });
  }

  try {
    const result = await pool.query(
      `
      SELECT
        id,
        full_name AS "fullName",
        specialty,
        location,
        available_days AS "availableDays",
        notes
      FROM doctors
      WHERE id = $1;
      `,
      [id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Doctor not found" });
    }

    res.json(rowToDoctor(result.rows[0]));
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch doctor",
      details: error.message
    });
  }
});

app.post("/doctors", applyRateLimit("create-doctor"), async (req, res) => {
  const { values, validationErrors } = validateDoctorPayload(req.body);

  if (validationErrors.length > 0) {
    return res.status(400).json({
      error: "Invalid doctor request",
      details: validationErrors
    });
  }

  try {
    const result = await pool.query(
      `
      INSERT INTO doctors (full_name, specialty, location, available_days, notes)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING
        id,
        full_name AS "fullName",
        specialty,
        location,
        available_days AS "availableDays",
        notes;
      `,
      [values.fullName, values.specialty, values.location, values.availableDays.join(","), values.notes]
    );

    res.status(201).json(rowToDoctor(result.rows[0]));
  } catch (error) {
    res.status(500).json({
      error: "Failed to create doctor",
      details: error.message
    });
  }
});

app.put("/doctors/:id", applyRateLimit("update-doctor"), async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid doctor id" });
  }

  const { values, validationErrors } = validateDoctorPayload(req.body);

  if (validationErrors.length > 0) {
    return res.status(400).json({
      error: "Invalid doctor request",
      details: validationErrors
    });
  }

  try {
    const result = await pool.query(
      `
      UPDATE doctors
      SET
        full_name = $1,
        specialty = $2,
        location = $3,
        available_days = $4,
        notes = $5
      WHERE id = $6
      RETURNING
        id,
        full_name AS "fullName",
        specialty,
        location,
        available_days AS "availableDays",
        notes;
      `,
      [values.fullName, values.specialty, values.location, values.availableDays.join(","), values.notes, id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Doctor not found" });
    }

    res.json(rowToDoctor(result.rows[0]));
  } catch (error) {
    res.status(500).json({
      error: "Failed to update doctor",
      details: error.message
    });
  }
});

app.delete("/doctors/:id", applyRateLimit("delete-doctor"), async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid doctor id" });
  }

  try {
    const result = await pool.query(
      "DELETE FROM doctors WHERE id = $1 RETURNING id;",
      [id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Doctor not found" });
    }

    res.json({ message: "Doctor deleted successfully" });
  } catch (error) {
    res.status(500).json({
      error: "Failed to delete doctor",
      details: error.message
    });
  }
});

// Return dashboard stats backed by PostgreSQL.
app.get("/stats", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        COUNT(*)::int AS "totalAppointments",
        COUNT(DISTINCT specialist)::int AS "uniqueSpecialists",
        COUNT(*) FILTER (WHERE status = 'Booked')::int AS "bookedAppointments",
        COUNT(*) FILTER (WHERE status = 'Cancelled')::int AS "cancelledAppointments",
        COUNT(*) FILTER (WHERE status = 'Completed')::int AS "completedAppointments"
      FROM appointments;
    `);

    res.json({
      totalAppointments: result.rows[0].totalAppointments,
      uniqueSpecialists: result.rows[0].uniqueSpecialists,
      bookedAppointments: result.rows[0].bookedAppointments,
      cancelledAppointments: result.rows[0].cancelledAppointments,
      completedAppointments: result.rows[0].completedAppointments,
      databaseStatus: "connected",
      podName: process.env.HOSTNAME || "unknown",
      environment: process.env.ENV || "unknown",
      appName: process.env.APP_NAME || "Default App"
    });
  } catch (error) {
    res.status(500).json({
      error: "Failed to calculate dashboard stats",
      databaseStatus: "disconnected",
      details: error.message
    });
  }
});

// Prometheus-style plain-text metrics for the local observability stack.
// No external metrics library is used; the exposition format is generated by hand.
// A failed database query is non-fatal: it reports healthcare_database_connected 0.
app.get("/metrics", async (req, res) => {
  const appName = process.env.APP_NAME || "Default App";
  const environment = process.env.ENV || "unknown";
  const podName = process.env.HOSTNAME || "unknown";
  const uptimeSeconds = process.uptime();

  let databaseConnected = 0;
  let total = 0;
  let booked = 0;
  let completed = 0;
  let cancelled = 0;
  let uniqueSpecialists = 0;

  try {
    const result = await pool.query(`
      SELECT
        COUNT(*)::int AS "total",
        COUNT(DISTINCT specialist)::int AS "uniqueSpecialists",
        COUNT(*) FILTER (WHERE status = 'Booked')::int AS "booked",
        COUNT(*) FILTER (WHERE status = 'Completed')::int AS "completed",
        COUNT(*) FILTER (WHERE status = 'Cancelled')::int AS "cancelled"
      FROM appointments;
    `);

    const row = result.rows[0];
    total = row.total;
    uniqueSpecialists = row.uniqueSpecialists;
    booked = row.booked;
    completed = row.completed;
    cancelled = row.cancelled;
    databaseConnected = 1;
  } catch (error) {
    databaseConnected = 0;
    console.warn(`/metrics database query failed (non-fatal): ${error.message}`);
  }

  // Escape backslashes and double quotes in Prometheus label values.
  const esc = (value) => String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');

  const lines = [
    "# HELP healthcare_app_info Static information about the appointment service.",
    "# TYPE healthcare_app_info gauge",
    `healthcare_app_info{app_name="${esc(appName)}",environment="${esc(environment)}",pod_name="${esc(podName)}"} 1`,
    "# HELP healthcare_appointments_total Total number of appointments stored in PostgreSQL.",
    "# TYPE healthcare_appointments_total gauge",
    `healthcare_appointments_total ${total}`,
    "# HELP healthcare_appointments_booked Number of appointments with status Booked.",
    "# TYPE healthcare_appointments_booked gauge",
    `healthcare_appointments_booked ${booked}`,
    "# HELP healthcare_appointments_completed Number of appointments with status Completed.",
    "# TYPE healthcare_appointments_completed gauge",
    `healthcare_appointments_completed ${completed}`,
    "# HELP healthcare_appointments_cancelled Number of appointments with status Cancelled.",
    "# TYPE healthcare_appointments_cancelled gauge",
    `healthcare_appointments_cancelled ${cancelled}`,
    "# HELP healthcare_unique_specialists_total Number of distinct specialists across appointments.",
    "# TYPE healthcare_unique_specialists_total gauge",
    `healthcare_unique_specialists_total ${uniqueSpecialists}`,
    "# HELP healthcare_database_connected Whether the backend could reach PostgreSQL (1) or not (0).",
    "# TYPE healthcare_database_connected gauge",
    `healthcare_database_connected ${databaseConnected}`,
    "# HELP healthcare_process_uptime_seconds Node.js process uptime in seconds.",
    "# TYPE healthcare_process_uptime_seconds gauge",
    `healthcare_process_uptime_seconds ${uptimeSeconds}`,
    ""
  ];

  res.set("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
  res.status(200).send(lines.join("\n"));
});

// Get all appointments from PostgreSQL.
app.get("/appointments", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        id,
        patient_name AS "patientName",
        specialist,
        date,
        status,
        notes
      FROM appointments
      ORDER BY id;
    `);

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch appointments",
      details: error.message
    });
  }
});

// Get one appointment from PostgreSQL.
app.get("/appointments/:id", async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid appointment id" });
  }

  try {
    const result = await pool.query(
      `
      SELECT
        id,
        patient_name AS "patientName",
        specialist,
        date,
        status,
        notes
      FROM appointments
      WHERE id = $1;
      `,
      [id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch appointment",
      details: error.message
    });
  }
});

// Create a new appointment in PostgreSQL.
app.post("/appointments", applyRateLimit("create-appointment"), async (req, res) => {
  const { values, validationErrors } = validateAppointmentPayload(req.body);

  if (validationErrors.length > 0) {
    return res.status(400).json({
      error: "Invalid appointment request",
      details: validationErrors
    });
  }

  try {
    const result = await pool.query(
      `
      INSERT INTO appointments (patient_name, specialist, date, status, notes)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING
        id,
        patient_name AS "patientName",
        specialist,
        date,
        status,
        notes;
      `,
      [values.patientName, values.specialist, values.date, values.status, values.notes]
    );

    const created = result.rows[0];
    res.status(201).json(created);

    // Non-blocking: dispatched after the response and fully guarded internally.
    sendNotification(created);
  } catch (error) {
    res.status(500).json({
      error: "Failed to create appointment",
      details: error.message
    });
  }
});

// Update an appointment in PostgreSQL.
app.put("/appointments/:id", applyRateLimit("update-appointment"), async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid appointment id" });
  }

  const { values, validationErrors } = validateAppointmentPayload(req.body);

  if (validationErrors.length > 0) {
    return res.status(400).json({
      error: "Invalid appointment request",
      details: validationErrors
    });
  }

  try {
    const result = await pool.query(
      `
      UPDATE appointments
      SET
        patient_name = $1,
        specialist = $2,
        date = $3,
        status = $4,
        notes = $5
      WHERE id = $6
      RETURNING
        id,
        patient_name AS "patientName",
        specialist,
        date,
        status,
        notes;
      `,
      [values.patientName, values.specialist, values.date, values.status, values.notes, id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({
      error: "Failed to update appointment",
      details: error.message
    });
  }
});

// Delete an appointment from PostgreSQL.
app.delete("/appointments/:id", applyRateLimit("delete-appointment"), async (req, res) => {
  const id = parseAppointmentId(req.params.id);

  if (!id) {
    return res.status(400).json({ error: "Invalid appointment id" });
  }

  try {
    const result = await pool.query(
      "DELETE FROM appointments WHERE id = $1 RETURNING id;",
      [id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    res.json({ message: "Appointment deleted successfully" });
  } catch (error) {
    res.status(500).json({
      error: "Failed to delete appointment",
      details: error.message
    });
  }
});

// Start the server only after database initialisation.
function startServer() {
  return initialiseDatabase()
    .then(() => app.listen(PORT, () => {
      console.log(`Appointment service running on http://localhost:${PORT}`);
    }));
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error("Failed to initialise database:", error);
    process.exit(1);
  });
}

module.exports = {
  app,
  pool,
  signToken,
  initialiseDatabase,
  parseAppointmentId,
  startServer,
  verifyToken,
  validateAppointmentPayload,
  validateDoctorPayload,
  validatePatientPayload
};

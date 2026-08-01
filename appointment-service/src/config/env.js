const { z } = require("zod");

class ConfigurationError extends Error {
  constructor(issues) {
    super(
      `Invalid runtime configuration:\n${issues.map((issue) => `- ${issue.path.join(".")}: ${issue.message}`).join("\n")}`,
    );
    this.name = "ConfigurationError";
    this.issues = issues;
  }
}

const boolean = (fallback) =>
  z
    .enum(["true", "false"])
    .optional()
    .default(String(fallback))
    .transform((value) => value === "true");
const port = (fallback) =>
  z.coerce.number().int().min(1).max(65535).optional().default(fallback);

const rawEnvironmentSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .optional()
    .default("development"),
  ENV: z.enum(["development", "test", "production"]).optional(),
  APP_NAME: z
    .string()
    .trim()
    .min(3)
    .max(80)
    .optional()
    .default("Healthcare Booking API"),
  PORT: port(3000),
  DB_HOST: z.string().trim().min(1).optional().default("localhost"),
  DB_PORT: port(5432),
  DB_NAME: z.string().trim().min(1).optional().default("healthcare"),
  DB_USER: z.string().trim().min(1).optional().default("healthcare"),
  DB_PASSWORD: z.string().optional(),
  MIGRATE_ON_STARTUP: z.enum(["true", "false"]).optional(),
  CORS_ORIGIN: z.string().url().optional().default("http://localhost:30080"),
  TRUST_PROXY: boolean(false),
  JWT_SECRET: z.string().optional(),
  JWT_TTL: z
    .string()
    .regex(/^\d+[smhd]$/)
    .optional()
    .default("1h"),
  REDIS_ENABLED: boolean(false),
  REDIS_URL: z.string().url().optional().default("redis://redis:6379"),
  REDIS_SESSION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86400)
    .optional()
    .default(3600),
  RATE_LIMIT_ENABLED: boolean(false),
  RATE_LIMIT_MAX_REQUESTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .default(30),
  RATE_LIMIT_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3600)
    .optional()
    .default(60),
  IDEMPOTENCY_ENABLED: boolean(true),
  IDEMPOTENCY_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86400)
    .optional()
    .default(86400),
  RABBITMQ_ENABLED: boolean(false),
  RABBITMQ_URL: z.string().url().optional().default("amqp://rabbitmq:5672"),
  RABBITMQ_EXCHANGE: z
    .string()
    .trim()
    .min(3)
    .optional()
    .default("healthcare.events"),
  OUTBOX_BATCH_SIZE: z.coerce
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .default(20),
  OUTBOX_MAX_ATTEMPTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .default(5),
  OUTBOX_RETRY_BASE_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(600)
    .optional()
    .default(5),
  OUTBOX_RETRY_MAX_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3600)
    .optional()
    .default(300),
  OUTBOX_POLL_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(600)
    .optional()
    .default(15),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug"])
    .optional()
    .default("info"),
});

function readRuntimeConfig(environment) {
  const parsed = rawEnvironmentSchema.safeParse(environment);
  if (!parsed.success) throw new ConfigurationError(parsed.error.issues);
  const env = parsed.data;
  const mode = env.ENV || env.NODE_ENV;
  const migrateOnStartup =
    env.MIGRATE_ON_STARTUP === undefined
      ? mode !== "production"
      : env.MIGRATE_ON_STARTUP === "true";
  const issues = [];
  if (
    mode === "production" &&
    (!env.DB_PASSWORD || env.DB_PASSWORD.length < 16)
  ) {
    issues.push({
      path: ["DB_PASSWORD"],
      message:
        "must be set to a non-placeholder value of at least 16 characters in production",
    });
  }
  if (
    env.DB_PASSWORD &&
    /^(healthcare|password|change-me|replace-with)/i.test(env.DB_PASSWORD)
  ) {
    issues.push({
      path: ["DB_PASSWORD"],
      message: "must not use a known weak or placeholder value",
    });
  }
  const authEnabled = Boolean(env.JWT_SECRET);
  if (authEnabled && env.JWT_SECRET.length < 32)
    issues.push({
      path: ["JWT_SECRET"],
      message: "must be at least 32 characters",
    });
  if (mode === "production" && !authEnabled)
    issues.push({
      path: ["authentication"],
      message: "production requires configured authentication credentials",
    });
  if (mode === "production" && migrateOnStartup) {
    issues.push({
      path: ["MIGRATE_ON_STARTUP"],
      message:
        "must be false in production; run the explicit migration workload instead",
    });
  }
  if (issues.length) throw new ConfigurationError(issues);
  return {
    port: env.PORT,
    environment: mode,
    appName: env.APP_NAME,
    corsOrigin: env.CORS_ORIGIN,
    trustProxy: env.TRUST_PROXY,
    redis: {
      enabled: env.REDIS_ENABLED,
      url: env.REDIS_URL,
      sessionTtlSeconds: env.REDIS_SESSION_TTL_SECONDS,
    },
    rateLimit: {
      enabled: env.RATE_LIMIT_ENABLED,
      maxRequests: env.RATE_LIMIT_MAX_REQUESTS,
      windowSeconds: env.RATE_LIMIT_WINDOW_SECONDS,
    },
    idempotency: {
      enabled: env.IDEMPOTENCY_ENABLED,
      ttlSeconds: env.IDEMPOTENCY_TTL_SECONDS,
    },
    rabbitmq: {
      enabled: env.RABBITMQ_ENABLED,
      url: env.RABBITMQ_URL,
      exchange: env.RABBITMQ_EXCHANGE,
    },
    outbox: {
      batchSize: env.OUTBOX_BATCH_SIZE,
      maxAttempts: env.OUTBOX_MAX_ATTEMPTS,
      retryBaseSeconds: env.OUTBOX_RETRY_BASE_SECONDS,
      retryMaxSeconds: env.OUTBOX_RETRY_MAX_SECONDS,
      pollSeconds: env.OUTBOX_POLL_SECONDS,
    },
    logging: { enabled: true, level: env.LOG_LEVEL },
    migrations: { runOnStartup: migrateOnStartup },
    auth: authEnabled
      ? { enabled: true, jwtSecret: env.JWT_SECRET, jwtTtl: env.JWT_TTL }
      : { enabled: false },
    database: {
      host: env.DB_HOST,
      port: env.DB_PORT,
      database: env.DB_NAME,
      user: env.DB_USER,
      password: env.DB_PASSWORD || "healthcare-development-only",
    },
  };
}

module.exports = { ConfigurationError, readRuntimeConfig };

const { z } = require("zod");

class ConfigurationError extends Error {
  constructor(issues) {
    super(`Invalid runtime configuration:\n${issues.map((issue) => `- ${issue.path.join(".")}: ${issue.message}`).join("\n")}`);
    this.name = "ConfigurationError";
    this.issues = issues;
  }
}

const boolean = (fallback) => z.enum(["true", "false"]).optional().default(String(fallback)).transform((value) => value === "true");
const port = (fallback) => z.coerce.number().int().min(1).max(65535).optional().default(fallback);

const rawEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).optional().default("development"),
  ENV: z.enum(["development", "test", "production"]).optional(),
  APP_NAME: z.string().trim().min(3).max(80).optional().default("Healthcare Booking API"),
  PORT: port(3000),
  DB_HOST: z.string().trim().min(1).optional().default("localhost"),
  DB_PORT: port(5432),
  DB_NAME: z.string().trim().min(1).optional().default("healthcare"),
  DB_USER: z.string().trim().min(1).optional().default("healthcare"),
  DB_PASSWORD: z.string().optional(),
  CORS_ORIGIN: z.string().url().optional().default("http://localhost:30080"),
  TRUST_PROXY: boolean(false),
  JWT_SECRET: z.string().optional(),
  JWT_TTL: z.string().regex(/^\d+[smhd]$/).optional().default("1h"),
  DEMO_ADMIN_EMAIL: z.string().email().optional(),
  DEMO_ADMIN_PASSWORD_HASH: z.string().regex(/^\$2[aby]\$.{56}$/).optional()
});

function readRuntimeConfig(environment) {
  const parsed = rawEnvironmentSchema.safeParse(environment);
  if (!parsed.success) throw new ConfigurationError(parsed.error.issues);
  const env = parsed.data;
  const mode = env.ENV || env.NODE_ENV;
  const issues = [];
  if (mode === "production" && (!env.DB_PASSWORD || env.DB_PASSWORD.length < 16)) {
    issues.push({ path: ["DB_PASSWORD"], message: "must be set to a non-placeholder value of at least 16 characters in production" });
  }
  if (env.DB_PASSWORD && /^(healthcare|password|change-me|replace-with)/i.test(env.DB_PASSWORD)) {
    issues.push({ path: ["DB_PASSWORD"], message: "must not use a known weak or placeholder value" });
  }
  const authEnabled = Boolean(env.JWT_SECRET || env.DEMO_ADMIN_EMAIL || env.DEMO_ADMIN_PASSWORD_HASH);
  if (authEnabled && (!env.JWT_SECRET || env.JWT_SECRET.length < 32 || !env.DEMO_ADMIN_EMAIL || !env.DEMO_ADMIN_PASSWORD_HASH)) {
    issues.push({ path: ["authentication"], message: "JWT_SECRET (32+ chars), DEMO_ADMIN_EMAIL and DEMO_ADMIN_PASSWORD_HASH must be configured together" });
  }
  if (mode === "production" && !authEnabled) issues.push({ path: ["authentication"], message: "production requires configured authentication credentials" });
  if (issues.length) throw new ConfigurationError(issues);
  return {
    port: env.PORT,
    environment: mode,
    appName: env.APP_NAME,
    corsOrigin: env.CORS_ORIGIN,
    trustProxy: env.TRUST_PROXY,
    auth: authEnabled ? { enabled: true, jwtSecret: env.JWT_SECRET, jwtTtl: env.JWT_TTL, demoAdminEmail: env.DEMO_ADMIN_EMAIL, demoAdminPasswordHash: env.DEMO_ADMIN_PASSWORD_HASH } : { enabled: false },
    database: { host: env.DB_HOST, port: env.DB_PORT, database: env.DB_NAME, user: env.DB_USER, password: env.DB_PASSWORD || "healthcare-development-only" }
  };
}

module.exports = { ConfigurationError, readRuntimeConfig };

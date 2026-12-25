const cors = require("cors");
const express = require("express");
const { createAppointmentService } = require("./application/appointment-service");
const { createOpeningsService } = require("./application/openings-service");
const { createDirectoryService } = require("./application/directory-service");
const { createAuthService } = require("./application/auth-service");
const { createCache, createRateLimiter, createRedisGateway, createSessionStore } = require("./integrations/redis");
const { createEventPublisher } = require("./integrations/amqp");
const { createMemoryIdempotencyStore } = require("./data/idempotency-store");
const { createMemoryOutbox } = require("./data/outbox");
const { createOutboxDispatcher } = require("./application/outbox-dispatcher");
const { createAuditRecorder } = require("./application/audit");
const { createMemoryAuditStore } = require("./data/audit-store");
const { createObservability } = require("./observability");
const { createRoutes } = require("./http/routes");
const { errorHandler } = require("./http/errors");
const { correlationMiddleware } = require("./http/correlation");
const { securityHeaders } = require("./http/security-headers");

function createApp({ config, repositories, database = { query: async () => ({}) } }) {
  const app = express();
  app.locals.environment = config.environment;
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(securityHeaders());
  app.use(cors({
    origin: config.corsOrigin,
    allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key", "X-Request-Id"],
    exposedHeaders: ["Idempotency-Replayed", "X-Cache", "X-Pagination", "X-Request-Id"]
  }));
  app.use(express.json({ limit: "100kb" }));
  app.use(correlationMiddleware());
  const observability = createObservability(config.logging);
  app.locals.logger = observability.logger;
  app.use(observability.requestLogger);
  app.use(observability.metricMiddleware);
  const publisher = createEventPublisher(config.rabbitmq);
  const outbox = repositories.outbox || createMemoryOutbox();
  const dispatcher = createOutboxDispatcher({ outbox, publisher, metrics: observability, logger: observability.logger, config: config.outbox });
  app.locals.outboxDispatcher = dispatcher;
  const audit = createAuditRecorder(repositories.audit || createMemoryAuditStore(), observability.logger, observability.auditEvents);
  app.locals.audit = audit;
  const appointmentService = createAppointmentService({ ...repositories, dispatcher, audit, availability: repositories.availability || { listForDoctor: async () => [], replaceForDoctor: async () => [] } });
  const openingsService = createOpeningsService({ ...repositories, availability: repositories.availability || { listForDoctor: async () => [] } });
  const directoryService = createDirectoryService({ ...repositories, audit });
  const redis = createRedisGateway(config.redis);
  const cache = createCache(redis);
  const rateLimit = createRateLimiter(redis, config.rateLimit);
  const authService = createAuthService(config.auth, repositories, createSessionStore(redis, config.redis), audit);
  const idempotencyStore = repositories.idempotency || createMemoryIdempotencyStore();
  app.locals.warmRuntime = async () => {
    await Promise.allSettled([redis.ping(), publisher.probe()]);
  };
  app.locals.closeRuntime = async () => {
    dispatcher.stop();
    await Promise.allSettled([redis.close(), publisher.close()]);
  };
  app.use(createRoutes({ appointmentService, audit, cache, directoryService, openingsService, authService, idempotencyStore, observability, rateLimit, config: { ...config, runtime: { redis, dispatcher } }, database }));
  app.use((req, res, next) => next(Object.assign(new Error("Route not found"), { statusCode: 404, code: "NOT_FOUND" })));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };

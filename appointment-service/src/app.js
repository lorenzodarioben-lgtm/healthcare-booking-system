const crypto = require("crypto");
const cors = require("cors");
const express = require("express");
const { createAppointmentService } = require("./application/appointment-service");
const { createDirectoryService } = require("./application/directory-service");
const { createAuthService } = require("./application/auth-service");
const { createCache, createRateLimiter, createRedisGateway, createSessionStore } = require("./integrations/redis");
const { createEventPublisher } = require("./integrations/amqp");
const { createMemoryIdempotencyStore } = require("./data/idempotency-store");
const { createMemoryOutbox } = require("./data/outbox");
const { createOutboxDispatcher } = require("./application/outbox-dispatcher");
const { createObservability } = require("./observability");
const { createRoutes } = require("./http/routes");
const { errorHandler } = require("./http/errors");

function createApp({ config, repositories, database = { query: async () => ({}) } }) {
  const app = express();
  app.locals.environment = config.environment;
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: "100kb" }));
  app.use((req, res, next) => { const requestId = req.get("x-request-id") || crypto.randomUUID(); req.requestId = requestId; res.set("x-request-id", requestId); next(); });
  const observability = createObservability(config.logging);
  app.use(observability.requestLogger);
  app.use(observability.metricMiddleware);
  const publisher = createEventPublisher(config.rabbitmq);
  const outbox = repositories.outbox || createMemoryOutbox();
  const dispatcher = createOutboxDispatcher({ outbox, publisher, metrics: observability, logger: observability.logger, config: config.outbox });
  app.locals.outboxDispatcher = dispatcher;
  const appointmentService = createAppointmentService({ ...repositories, dispatcher, availability: repositories.availability || { listForDoctor: async () => [], replaceForDoctor: async () => [] } });
  const directoryService = createDirectoryService(repositories);
  const redis = createRedisGateway(config.redis);
  const cache = createCache(redis);
  const rateLimit = createRateLimiter(redis, config.rateLimit);
  const authService = createAuthService(config.auth, repositories, createSessionStore(redis, config.redis));
  const idempotencyStore = repositories.idempotency || createMemoryIdempotencyStore();
  app.use(createRoutes({ appointmentService, cache, directoryService, authService, idempotencyStore, observability, rateLimit, config, database }));
  app.use((req, res, next) => next(Object.assign(new Error("Route not found"), { statusCode: 404, code: "NOT_FOUND" })));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };

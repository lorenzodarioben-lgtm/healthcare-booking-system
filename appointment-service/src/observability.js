const pino = require("pino");
const pinoHttp = require("pino-http");
const { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } = require("prom-client");

function createObservability(config = { enabled: false, level: "info" }) {
  const logger = pino({ enabled: Boolean(config.enabled), level: config.level || "info", redact: ["req.headers.authorization", "req.headers.cookie", "password", "passwordHash"] });
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: "healthcare_process_" });
  const requests = new Counter({ name: "healthcare_http_requests_total", help: "HTTP responses by request route.", labelNames: ["method", "route", "status_code"], registers: [registry] });
  const latency = new Histogram({ name: "healthcare_http_request_duration_seconds", help: "HTTP request duration in seconds.", labelNames: ["method", "route", "status_code"], buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5], registers: [registry] });
  const databaseConnected = new Gauge({ name: "healthcare_database_connected", help: "Whether the database was available during the latest health check.", registers: [registry] });
  // Label values are drawn from fixed vocabularies, never from event or request data.
  const outboxEvents = new Counter({ name: "healthcare_outbox_events_total", help: "Notification outbox delivery attempts by outcome.", labelNames: ["outcome"], registers: [registry] });
  const outboxPending = new Gauge({ name: "healthcare_outbox_events", help: "Notification outbox events awaiting delivery or permanently failed.", labelNames: ["status"], registers: [registry] });
  const requestLogger = pinoHttp({ logger, genReqId: (req) => req.requestId, customProps: (req) => ({ correlationId: req.requestId }), autoLogging: Boolean(config.enabled) });
  function metricMiddleware(req, res, next) { const startedAt = process.hrtime.bigint(); res.on("finish", () => { const route = req.route?.path || req.path || "unknown"; const labels = { method: req.method, route, status_code: String(res.statusCode) }; requests.inc(labels); latency.observe(labels, Number(process.hrtime.bigint() - startedAt) / 1e9); }); next(); }
  return { logger, requestLogger, metricMiddleware, databaseConnected, outboxEvents, outboxPending, metrics: async () => registry.metrics(), contentType: registry.contentType };
}

module.exports = { createObservability };

const crypto = require("crypto");

const HEADER = "x-request-id";

// Deliberately excludes dots, slashes, whitespace, and control characters. A
// correlation id is only ever a log field, a response header, and AMQP metadata --
// never a file path, a database identifier, an authorization input, or a shell or
// SQL fragment -- and this alphabet makes each of those misuses impossible by
// construction rather than by convention.
const CORRELATION_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

// Malformed or oversized values are replaced rather than rejected: a diagnostic
// header should never fail an otherwise valid request, and nothing unvalidated is
// echoed back to the caller.
function normalizeCorrelationId(value) {
  if (typeof value !== "string") return crypto.randomUUID();
  const trimmed = value.trim();
  return CORRELATION_PATTERN.test(trimmed) ? trimmed : crypto.randomUUID();
}

function correlationMiddleware() {
  return (req, res, next) => {
    const correlationId = normalizeCorrelationId(req.get(HEADER));
    req.correlationId = correlationId;
    req.requestId = correlationId;
    res.set(HEADER, correlationId);
    next();
  };
}

module.exports = { CORRELATION_PATTERN, correlationMiddleware, normalizeCorrelationId };

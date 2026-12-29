class AppError extends Error {
  constructor({ code, message, status = 500, fields, expose = status < 500, cause }) {
    super(message, { cause });
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.fields = fields;
    this.expose = expose;
  }
}

function notFound(resource) {
  return new AppError({ code: "NOT_FOUND", message: `${resource} was not found`, status: 404 });
}

// The database is unreachable, shutting down, or out of connections. Callers may retry;
// a booking retried with the same Idempotency-Key cannot be made twice.
const DATABASE_UNAVAILABLE_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EPIPE", "53300", "57P01", "57P02", "57P03", "08000", "08003", "08006"]);
const DATABASE_UNAVAILABLE_MESSAGE = /timeout exceeded when trying to connect|connection terminated|client has encountered a connection error/i;

function isDatabaseUnavailable(error) {
  return DATABASE_UNAVAILABLE_CODES.has(error.code) || DATABASE_UNAVAILABLE_MESSAGE.test(error.message || "");
}

function mapError(error) {
  if (error instanceof AppError) return error;
  if (error.type === "entity.parse.failed") return new AppError({ code: "BAD_JSON", message: "Request body must be valid JSON", status: 400 });
  if (error.code === "23505") return new AppError({ code: "CONFLICT", message: "A record with that value already exists", status: 409 });
  if (error.code === "23503") return new AppError({ code: "REFERENCE_CONSTRAINT", message: "The referenced resource does not exist", status: 409 });
  if (error.code === "23514" && error.constraint === "appointments_scheduled_range_consistent") return new AppError({ code: "SCHEDULING_INPUT_INVALID", message: "A scheduled appointment must include a valid time range", status: 400 });
  // 23P01 is the appointment overlap exclusion constraint. It is reported with the
  // same contract as the application-level check so racing clients cannot tell the
  // two apart, and no constraint or table detail reaches the response.
  if (error.code === "23P01") return new AppError({ code: "APPOINTMENT_CONFLICT", message: "The doctor already has an appointment in that time range", status: 409 });
  if (error.statusCode && error.code) return new AppError({ code: error.code, message: error.message, status: error.statusCode, fields: error.fields, expose: error.statusCode < 500 });
  if (isDatabaseUnavailable(error)) return new AppError({ code: "DATABASE_UNAVAILABLE", message: "Database connectivity is temporarily unavailable", status: 503, expose: true, cause: error });
  return new AppError({ code: "INTERNAL_ERROR", message: "An unexpected error occurred", status: 500, cause: error });
}

function errorLogFields(mapped, req) {
  return {
    event: "http_request_failed",
    requestId: req.requestId || null,
    correlationId: req.correlationId || null,
    method: req.method,
    route: req.route?.path || "unmatched",
    statusCode: mapped.status,
    errorCode: mapped.code
  };
}

function writeErrorLog(logger, mapped, req) {
  if (!logger) return;
  const fields = errorLogFields(mapped, req);
  const message = "HTTP request failed";
  if (mapped.status >= 500) logger.error(fields, message);
  else logger.warn(fields, message);
}

function errorHandler(error, req, res, next) {
  const mapped = mapError(error);
  const isProduction = req.app.locals.environment === "production";
  // Every route that refuses an authenticated caller reaches this handler, so
  // recording denials here covers them all rather than relying on each route.
  const audit = req.app.locals.audit;
  if (audit && mapped.status === 403) {
    audit.record({ action: audit.actions.authorizationDenied, result: "denied", actor: req.auth?.sub || null, actorRole: req.auth?.role, targetType: "route", targetId: req.route?.path || null, correlationId: req.correlationId }).catch(() => {});
  }
  // Never pass the original error, request, body, headers, or validation fields to
  // the logger: any of those can carry credentials or patient information.
  writeErrorLog(req.app.locals.logger, mapped, req);
  const contract = { error: { code: mapped.code, message: mapped.expose ? mapped.message : "An unexpected error occurred", requestId: req.requestId } };
  if (mapped.fields) contract.error.fields = mapped.fields;
  if (!isProduction && !mapped.expose) contract.error.detail = error.message;
  return res.status(mapped.status).json(contract);
}

module.exports = { AppError, errorHandler, errorLogFields, notFound, writeErrorLog };

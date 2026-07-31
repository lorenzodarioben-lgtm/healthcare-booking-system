const assert = require("node:assert/strict");
const test = require("node:test");
const { AppError, errorLogFields, writeErrorLog } = require("../src/http/errors");

test("handled errors emit bounded structured fields without request or error detail", () => {
  const entries = [];
  const logger = { warn: (fields, message) => entries.push({ level: "warn", fields, message }), error: (fields, message) => entries.push({ level: "error", fields, message }) };
  const request = {
    requestId: "request-1234",
    correlationId: "request-1234",
    method: "POST",
    route: { path: "/appointments/:id" },
    headers: { authorization: "Bearer should-not-reach-logs" },
    body: { notes: "Clinical note should-not-reach-logs" }
  };
  const mapped = new AppError({ code: "INTERNAL_ERROR", message: "postgres://user:secret@example.test/healthcare", status: 500, expose: false });

  writeErrorLog(logger, mapped, request);

  assert.deepEqual(entries, [{
    level: "error",
    message: "HTTP request failed",
    fields: {
      event: "http_request_failed",
      requestId: "request-1234",
      correlationId: "request-1234",
      method: "POST",
      route: "/appointments/:id",
      statusCode: 500,
      errorCode: "INTERNAL_ERROR"
    }
  }]);
  assert.equal(JSON.stringify(entries).includes("secret"), false);
  assert.equal(JSON.stringify(entries).includes("Clinical note"), false);
});

test("client errors log at warning level with an unmatched-route sentinel", () => {
  const entries = [];
  const logger = { warn: (fields, message) => entries.push({ fields, message }) };

  writeErrorLog(logger, new AppError({ code: "VALIDATION_ERROR", message: "ignored", status: 400 }), { method: "GET" });

  assert.deepEqual(entries, [{
    message: "HTTP request failed",
    fields: { ...errorLogFields(new AppError({ code: "VALIDATION_ERROR", message: "ignored", status: 400 }), { method: "GET" }), route: "unmatched" }
  }]);
});

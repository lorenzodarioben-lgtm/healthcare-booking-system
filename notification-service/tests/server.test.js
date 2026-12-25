const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { app, processNotification } = require("../server");

let server; let baseUrl;
before(async () => new Promise((resolve) => { server = app.listen(0, "127.0.0.1", () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); }));
after(async () => new Promise((resolve) => server.close(resolve)));

test("notification readiness is explicit when the optional broker is disabled", async () => {
  const response = await fetch(`${baseUrl}/ready`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ready", rabbitmq: "disabled" });
});

test("processNotification preserves attempt count and surfaces duplicate flags for AMQP accounting", () => {
  const first = processNotification({ id: "dup-check-event-1", correlationId: "trace-notif-0001", payload: { appointmentId: 42 } }, "amqp", 2);
  const second = processNotification({ id: "dup-check-event-1", correlationId: "trace-notif-0001", payload: { appointmentId: 42 } }, "amqp", 3);
  assert.equal(first.duplicate, false);
  assert.equal(first.delivery.attempt, 2);
  assert.equal(second.duplicate, true);
});

test("HTTP notification endpoint returns clean JSON 400 errors and strips hostile correlation ids", async () => {
  const invalid = await fetch(`${baseUrl}/notifications`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "", payload: {} }) });
  assert.equal(invalid.status, 400);
  const body = await invalid.json();
  assert.equal(body.error.code, "VALIDATION_ERROR");

  const valid = await fetch(`${baseUrl}/notifications`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ appointmentId: 7, correlationId: "../../bad" }) });
  assert.equal(valid.status, 201);
  const created = await valid.json();
  assert.equal(created.correlationId, null);
});

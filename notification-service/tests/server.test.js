process.env.ENV = "test";
process.env.RABBITMQ_ENABLED = "false";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

const {
  app,
  parseRabbitPayload,
  resetNotificationsForTest
} = require("../server");

let server;
let baseUrl;

async function requestJson(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const body = await response.json();
  return { response, body };
}

before(async () => {
  server = await new Promise((resolve) => {
    const instance = app.listen(0, () => resolve(instance));
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

beforeEach(() => {
  resetNotificationsForTest();
});

describe("notification-service", () => {
  it("reports health without requiring RabbitMQ", async () => {
    const { response, body } = await requestJson("/health");

    assert.equal(response.status, 200);
    assert.equal(body.status, "OK");
    assert.equal(body.service, "notification-service");
    assert.equal(body.notificationsStored, 0);
    assert.equal(typeof body.uptimeSeconds, "number");
    assert.equal(body.rabbitmq.enabled, false);
  });

  it("records a direct HTTP notification", async () => {
    const payload = {
      appointmentId: 101,
      patientName: "Test Patient",
      specialist: "Cardiologist",
      date: "2026-06-01 09:00 AM",
      status: "Booked"
    };

    const { response, body } = await requestJson("/notifications", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    assert.equal(response.status, 201);
    assert.equal(body.id, 1);
    assert.equal(body.appointmentId, payload.appointmentId);
    assert.equal(body.patientName, payload.patientName);
    assert.equal(body.specialist, payload.specialist);
    assert.equal(body.source, "direct-http");
    assert.match(body.message, /Appointment confirmation/);
  });

  it("returns notifications most recent first", async () => {
    await requestJson("/notifications", {
      method: "POST",
      body: JSON.stringify({ appointmentId: 1, patientName: "First Patient" })
    });
    await requestJson("/notifications", {
      method: "POST",
      body: JSON.stringify({ appointmentId: 2, patientName: "Second Patient" })
    });

    const { response, body } = await requestJson("/notifications");

    assert.equal(response.status, 200);
    assert.equal(body.count, 2);
    assert.equal(body.notifications[0].patientName, "Second Patient");
    assert.equal(body.notifications[1].patientName, "First Patient");
  });

  it("reports RabbitMQ consumer status", async () => {
    const { response, body } = await requestJson("/queue/status");

    assert.equal(response.status, 200);
    assert.equal(body.enabled, false);
    assert.equal(body.queue, "appointment.notifications");
    assert.equal(body.consumedCount, 0);
    assert.equal(body.lastError, "RabbitMQ disabled by RABBITMQ_ENABLED");
  });

  it("parses RabbitMQ JSON and plain text payloads", () => {
    assert.deepEqual(
      parseRabbitPayload({ payload: "{\"patientName\":\"Queue Patient\"}" }),
      { patientName: "Queue Patient" }
    );
    assert.deepEqual(
      parseRabbitPayload({ payload: "plain payload" }),
      { message: "plain payload" }
    );
    assert.deepEqual(parseRabbitPayload({ payload: { patientName: "Object Patient" } }), {
      patientName: "Object Patient"
    });
  });
});

// Stops and restarts the pieces around the API, one at a time, in the disposable stack.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import {
  clinicDay,
  interval,
  newKey,
  openClient,
  visitBody,
} from "../lib/client.mjs";
import { until } from "../lib/process.mjs";

const client = openClient();
const { urls, call, expect, one, stack } = client;
after(() => client.close());

const day = clinicDay(35);
const staff = await client.staff();
const patient = await client.register(urls.raceA, "Reliability Patient");
const doctorId = await client.clinician(staff);
let quarter = 32;
const nextInterval = () => {
  const clock = (value) =>
    `${String(Math.floor(value / 4)).padStart(2, "0")}:${String((value % 4) * 15).padStart(2, "0")}`;
  quarter += 1;
  return interval(day, clock(quarter - 1), clock(quarter));
};
const book = (options = {}) =>
  call(options.base ?? urls.api, "POST", "/appointments", {
    as: patient,
    key: options.key ?? newKey(),
    requestId: options.requestId,
    body: visitBody({ doctorId, ...(options.times ?? nextInterval()) }),
  });
const event = (visitId) =>
  one(
    "SELECT event_id, status, attempts, last_error, correlation_id FROM appointment_events WHERE (payload->>'appointmentId')::int = $1",
    [visitId],
  );
const delivered = (visitId, timeoutMs = 60000) =>
  until(
    async () => {
      const found = await event(visitId);
      return found?.status === "delivered" && found;
    },
    `the event for the visit is delivered`,
    timeoutMs,
  );
const deliveries = async (base, eventId) =>
  (await expect(200, base, "GET", "/notifications")).body.notifications.filter(
    (item) => item.eventId === eventId,
  );
const received = (base, eventId) =>
  until(
    async () => (await deliveries(base, eventId)).length === 1,
    "the worker has the event",
    30000,
  );
const publish = async (payload) => {
  const { user, password } = stack.broker;
  const result = await call(
    urls.broker,
    "POST",
    "/api/exchanges/%2F/healthcare.events/publish",
    {
      headers: {
        Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
      },
      body: {
        properties: { delivery_mode: 2, content_type: "application/json" },
        routing_key: "appointment.created",
        payload: JSON.stringify(payload),
        payload_encoding: "string",
      },
    },
  );
  assert.deepEqual([result.status, result.body.routed], [200, true]);
};
const queue = async (base = urls.worker) =>
  (await expect(200, base, "GET", "/queue/status")).body;
const healthy = (...services) =>
  stack.must(
    ["up", "--detach", "--no-build", "--no-recreate", "--wait", ...services],
    { timeoutMs: 120000 },
  );

test("G7 a booking's event reaches the worker with matching ids, and a refused booking sends none", async (t) => {
  const times = nextInterval();
  const requestId = randomUUID();
  const booked = await book({ times, requestId });
  assert.equal(booked.status, 201);
  const sent = await delivered(booked.body.id);
  assert.equal(sent.correlation_id, requestId);
  await received(urls.worker, sent.event_id);
  const [delivery] = await deliveries(urls.worker, sent.event_id);
  assert.deepEqual(
    [delivery.appointmentId, delivery.correlationId, delivery.source],
    [booked.body.id, requestId, "amqp"],
  );
  assert.ok(!JSON.stringify(delivery).includes("Reliability Patient"));
  const before = await client.stored(doctorId);
  assert.equal((await book({ times })).status, 409);
  assert.deepEqual(await client.stored(doctorId), before);
  t.diagnostic(
    `1 booking, 1 stored event, 1 delivery with the same event, visit and request ids; the refused booking stored no event`,
  );
});

test("G7 the worker ignores a repeated event, but only while it remembers the first", async (t) => {
  const booked = await book();
  const { event_id: id } = await delivered(booked.body.id);
  await received(urls.worker, id);
  const repeat = {
    id,
    type: "appointment.created",
    payload: { appointmentId: booked.body.id },
  };
  const before = await queue();
  await publish(repeat);
  await until(
    async () => (await queue()).duplicateCount === before.duplicateCount + 1,
    "the duplicate is counted",
  );
  assert.equal((await deliveries(urls.worker, id)).length, 1);

  await stack.must(["restart", "--timeout", "10", "notification-service"]);
  await healthy("notification-service");
  assert.equal((await deliveries(urls.worker, id)).length, 0);
  await publish(repeat);
  await received(urls.worker, id);
  assert.equal((await queue()).duplicateCount, 0);
  t.diagnostic(
    "1 duplicate ignored; after a worker restart its memory is empty and the same event was accepted again, so delivery is at least once",
  );
});

test("G7 a second worker takes over when the first stops", async (t) => {
  await stack.must(
    [
      "--profile",
      "second-worker",
      "up",
      "--detach",
      "--no-build",
      "--no-recreate",
      "--wait",
      "second-worker",
    ],
    { timeoutMs: 120000 },
  );
  await stack.must(["stop", "--timeout", "10", "notification-service"]);
  const booked = await book();
  const sent = await delivered(booked.body.id);
  await received(urls.secondWorker, sent.event_id);
  await healthy("notification-service");
  await stack.must([
    "--profile",
    "second-worker",
    "stop",
    "--timeout",
    "10",
    "second-worker",
  ]);
  t.diagnostic("1 event consumed by the second worker while the first was off");
});

test("G7 with the broker down bookings still succeed, wait durably, and are delivered when it returns", async (t) => {
  await stack.must(["stop", "--timeout", "10", "rabbitmq"]);
  const started = Date.now();
  const booked = await book();
  const took = Date.now() - started;
  assert.equal(booked.status, 201);
  assert.ok(took < 5000, `booking took ${took} ms`);
  const waiting = await until(
    async () => {
      const found = await event(booked.body.id);
      return found.attempts >= 2 && found;
    },
    "delivery has been retried",
    40000,
  );
  assert.deepEqual(
    [waiting.status, waiting.last_error],
    ["pending", "unavailable"],
  );
  assert.equal((await call(urls.worker, "GET", "/ready")).status, 503);
  assert.equal((await call(urls.worker, "GET", "/health")).status, 200);
  assert.equal((await call(urls.api, "GET", "/ready")).status, 200);
  // The pending event is in PostgreSQL, so losing the API process loses nothing.
  await stack.must(["restart", "--timeout", "10", "appointment-service"]);
  assert.equal((await event(booked.body.id)).status, "pending");
  await healthy("rabbitmq");
  const done = await delivered(booked.body.id, 90000);
  assert.ok(done.attempts > waiting.attempts - 1 && done.attempts <= 20);
  await received(urls.worker, done.event_id);
  await healthy("appointment-service", "notification-service");
  t.diagnostic(
    `booked in ${took} ms with the broker off; pending through an API restart; delivered on attempt ${done.attempts}, then consumed once`,
  );
});

test("G7 with Redis down public reads continue and sign-in is refused, never waved through", async (t) => {
  await stack.must(["stop", "--timeout", "10", "redis"]);
  const timed = async (...request) => {
    const started = Date.now();
    const result = await call(...request);
    return { ...result, ms: Date.now() - started };
  };
  const list = await timed(urls.api, "GET", "/doctors");
  assert.deepEqual([list.status, list.headers.get("x-cache")], [200, "BYPASS"]);
  const login = await timed(urls.api, "POST", "/auth/login", {
    body: { email: staff.email, password: staff.password },
  });
  assert.deepEqual([login.status, login.code], [503, "SESSION_UNAVAILABLE"]);
  const guarded = [];
  for (const [method, path, body] of [
    ["GET", "/auth/me"],
    ["GET", "/patients"],
    ["GET", "/audit-events"],
    ["PUT", `/doctors/${doctorId}/availability`, []],
  ])
    guarded.push(await timed(urls.api, method, path, { as: staff, body }));
  for (const result of guarded)
    assert.deepEqual(
      [result.status, result.code],
      [503, "SESSION_UNAVAILABLE"],
    );
  assert.equal((await call(urls.api, "GET", "/patients")).status, 401);
  assert.equal((await call(urls.api, "GET", "/ready")).status, 200);
  const slowest = Math.max(
    list.ms,
    login.ms,
    ...guarded.map((item) => item.ms),
  );
  assert.ok(slowest < 5000, `slowest answer took ${slowest} ms`);
  await healthy("redis");
  await until(
    async () =>
      (await call(urls.api, "GET", "/auth/me", { as: staff })).status === 200,
    "sessions work again",
  );
  await until(async () => {
    await call(urls.api, "GET", "/doctors?pageSize=3");
    const again = await call(urls.api, "GET", "/doctors?pageSize=3");
    return again.headers.get("x-cache") === "HIT";
  }, "the cache works again");
  t.diagnostic(
    `clinicians 200 from the database; sign-in and ${guarded.length} signed-in routes 503; slowest answer ${slowest} ms; earlier session valid again after recovery`,
  );
});

test("G7 with PostgreSQL down the API stays alive, reports not ready, and recovers by itself", async (t) => {
  const before = (await stack.container("appointment-service")).State;
  const { RestartCount: restarts } = await stack.container(
    "appointment-service",
  );
  const times = nextInterval();
  const key = newKey();
  await stack.must(["stop", "--timeout", "15", "postgres"]);
  assert.equal((await call(urls.api, "GET", "/live")).status, 200);
  const ready = await call(urls.api, "GET", "/ready");
  assert.deepEqual([ready.status, ready.code], [503, "DATABASE_UNAVAILABLE"]);
  const refused = await book({ times, key });
  assert.deepEqual(
    [refused.status, refused.code],
    [503, "DATABASE_UNAVAILABLE"],
  );
  assert.ok(!/postgres|ECONN|5432/i.test(refused.body.error.message));
  await healthy("postgres");
  await until(
    async () => (await call(urls.api, "GET", "/ready")).status === 200,
    "the API is ready again",
  );
  // The same key is safe to send again, and books once.
  const retried = await book({ times, key });
  assert.equal(retried.status, 201);
  const container = await stack.container("appointment-service");
  assert.equal(container.State.StartedAt, before.StartedAt);
  assert.equal(container.RestartCount, restarts);
  t.diagnostic(
    "/live 200 and /ready 503 during the outage; the same process recovered, and a retried booking succeeded once",
  );
});

const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const { createApp } = require("../../src/app");
const { createPostgresRepositories } = require("../../src/data/postgres-repositories");
const { addPatient } = require("./support");

const jwtSecret = crypto.randomBytes(32).toString("hex");

const token = (claims) => jwt.sign({ sid: crypto.randomUUID(), ...claims }, jwtSecret, { algorithm: "HS256", expiresIn: "10m", issuer: "healthcare-booking-api", audience: "healthcare-booking-web" });
const staff = () => token({ sub: "staff@example.test", role: "admin" });

async function patient(pool, name) {
  const id = await addPatient(pool, name);
  return { id, token: token({ sub: `patient-${id}@example.test`, role: "patient", patientId: id }) };
}

// The real application on a real port with its own connection pool, so two of these are
// two independent API instances sharing one database. The broker address is closed on
// purpose: events stay in the outbox, where the tests can count them.
async function startApi(context, database, { wrap = (repositories) => repositories, now } = {}) {
  const pool = database.connect();
  const app = createApp({
    config: { environment: "test", corsOrigin: "http://localhost", trustProxy: false, logging: { enabled: false }, auth: { enabled: true, jwtSecret, jwtTtl: "10m" }, redis: { enabled: false }, rateLimit: { enabled: false }, rabbitmq: { enabled: true, url: "amqp://127.0.0.1:1", exchange: "healthcare.events" }, idempotency: { enabled: true, ttlSeconds: 3600 }, outbox: {} },
    repositories: wrap(createPostgresRepositories(pool)),
    database: pool,
    ...(now ? { now } : {})
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const stop = async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await app.locals.closeRuntime(); };
  context.after(stop);
  return async function call(method, path, { as, body, key, signal } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, signal,
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(key ? { "Idempotency-Key": key } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers, code: text ? JSON.parse(text)?.error?.code : undefined };
  };
}

const visitBody = ({ doctorId, startAt, endAt, ...rest }) => ({ patientName: "Pat Example", specialist: "General Practice", date: startAt, doctorId, startAt, endAt, ...rest });

module.exports = { patient, staff, startApi, visitBody };

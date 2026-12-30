// Three attempts to break the booking system, run against the real Compose stack with three
// API replicas. Nothing here is simulated: the answers written to results.json are what the
// stack said. See ./README.md for how to start it.
//
//   node scripts/readme/drills/run.mjs <env-file>
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const envFile = process.argv[2];
if (!envFile) throw new Error("Usage: node scripts/readme/drills/run.mjs <env-file>");
const root = fileURLToPath(new URL("../../../", import.meta.url));
const compose = (...args) =>
  execFileSync("docker", ["compose", "-p", "harbour-drills", "--env-file", envFile, "-f", "docker-compose.yaml", "-f", "scripts/readme/drills/compose.yaml", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const env = Object.fromEntries(readFileSync(envFile, "utf8").split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const sql = (query) => compose("exec", "-T", "postgres", "psql", "-U", env.POSTGRES_USER, "-d", "healthcare", "-At", "-c", query).trim();

const PORTS = [31007, 31008, 31009];
const agent = new http.Agent({ keepAlive: true, maxSockets: Infinity });
let token = "";
function call(method, path, body, { port = PORTS[0], headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const started = performance.now();
    const request = http.request({ host: "127.0.0.1", port, method, path, agent, headers: { ...(data && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) }), ...(token && { Authorization: `Bearer ${token}` }), ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: text ? JSON.parse(text) : null, started, ended: performance.now() }));
    });
    // The service closes a connection nobody has used for five seconds. One that shut just as it
    // was picked up never carried the request, so it is sent again on a new one.
    request.on("error", (error) => (request.reusedSocket && error.code === "ECONNRESET" ? call(method, path, body, { port, headers }).then(resolve, reject) : reject(error)));
    request.end(data);
  });
}
const tally = (list) => Object.fromEntries([...new Set(list)].sort().map((v) => [v, list.filter((x) => x === v).length]));
const visit = (patient, doctor, slot) => ({ patientName: patient.fullName, specialist: doctor.specialty, date: slot.startAt, patientId: patient.id, doctorId: doctor.id, startAt: slot.startAt, endAt: slot.endAt });
const melbourne = (iso, options) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", ...options }).format(new Date(iso));

// An administrator exists only inside this throwaway stack, with a password nobody sees.
const account = { email: "drill@example.test", password: randomBytes(24).toString("base64url") };
compose("exec", "-T", "-e", `ADMIN_EMAIL=${account.email}`, "-e", `ADMIN_PASSWORD=${account.password}`, "appointment-service", "node", "src/cli/create-admin.js");
token = (await call("POST", "/auth/login", account)).body.token;

const CROWD = 1000;
const patients = [];
for (let i = 0; i < CROWD; i += 25)
  patients.push(...(await Promise.all(Array.from({ length: 25 }, (_, k) => call("POST", "/patients", { fullName: `Drill Patient ${i + k + 1}`, email: `drill-${i + k + 1}@example.test` }, { port: PORTS[k % 3] })))).map((r) => r.body));
const doctors = (await call("GET", "/doctors?pageSize=100")).body;
const chen = doctors.find((d) => d.fullName === "Dr Mei Chen");
const today = melbourne(Date.now(), { year: "numeric", month: "2-digit", day: "2-digit" }).split("/").reverse().join("-");
const later = new Date(Date.parse(today) + 41 * 86400000).toISOString().slice(0, 10);
const slots = async (doctor, duration = 30) => (await call("GET", `/doctors/${doctor.id}/openings?from=${today}&to=${later}&duration=${duration}`)).body.days.flatMap((d) => d.slots);
const halfPastFour = (await slots(chen)).filter((s) => melbourne(s.startAt, { hour: "numeric", minute: "2-digit" }).startsWith("4:30") && melbourne(s.startAt, { weekday: "long" }) === "Thursday");
const results = { ranAt: new Date().toISOString(), replicas: PORTS.length };

// 1. A thousand different patients ask for the same half hour at once.
{
  const slot = halfPastFour[0];
  await Promise.all(patients.map((_, i) => call("GET", "/live", null, { port: PORTS[i % 3] }))); // open every connection first
  const answers = await Promise.all(patients.map((p, i) => call("POST", "/appointments", visit(p, chen, slot), { port: PORTS[i % 3], headers: { "Idempotency-Key": randomUUID() } })));
  const first = Math.min(...answers.map((a) => a.started));
  results.stampede = {
    requests: CROWD,
    slot: `${melbourne(slot.startAt, { weekday: "long", day: "numeric", month: "long" })}, 4:30 pm`,
    allSentWithinMs: Math.round(Math.max(...answers.map((a) => a.started)) - first),
    firstAnswerMs: Math.round(Math.min(...answers.map((a) => a.ended)) - first),
    lastAnswerMs: Math.round(Math.max(...answers.map((a) => a.ended)) - first),
    statuses: tally(answers.map((a) => a.status)),
    codes: tally(answers.map((a) => a.body?.error?.code ?? a.body?.code ?? "BOOKED")),
    winner: answers.findIndex((a) => a.status === 201) + 1,
    rowsInPostgres: Number(sql(`SELECT count(*) FROM appointments WHERE doctor_id=${chen.id} AND status='Booked' AND start_at='${slot.startAt}'`)),
    timeline: answers.map((a, i) => [i + 1, Math.round(a.ended - first), a.status]).sort((a, b) => a[1] - b[1]),
  };
}

// 2. One patient on a bad connection: the same request, with the same key, five hundred times.
{
  const slot = halfPastFour[1];
  const key = `drill-${randomUUID()}`;
  let sent = 0;
  const statuses = [];
  const ids = new Set();
  let replayed = 0;
  await Promise.all(Array.from({ length: 500 }, async (_, i) => {
    for (;;) {
      sent += 1;
      const a = await call("POST", "/appointments", visit(patients[0], chen, slot), { port: PORTS[i % 3], headers: { "Idempotency-Key": key } });
      statuses.push(a.status === 201 ? "201" : (a.body?.error?.code ?? String(a.status)));
      if (a.status === 201) {
        ids.add(a.body.id);
        replayed += a.headers["idempotency-replayed"] === "true" ? 1 : 0;
        return;
      }
      await wait(250);
    }
  }));
  results.echo = { copies: 500, requestsIncludingRetries: sent, answers: tally(statuses), replayed, distinctVisitIds: ids.size, rowsInPostgres: Number(sql(`SELECT count(*) FROM appointments WHERE doctor_id=${chen.id} AND status='Booked' AND start_at='${slot.startAt}'`)) };
}

// 3. The message broker is switched off while patients keep booking.
{
  const pool = [];
  for (const doctor of doctors) for (const slot of (await slots(doctor, 15)).slice(40)) if (!pool.some((x) => x.doctor.id === doctor.id && x.slot.startAt < slot.endAt && x.slot.endAt > slot.startAt)) pool.push({ doctor, slot });
  const before = Number(sql("SELECT count(*) FROM appointment_events WHERE status='delivered'"));
  const idsBefore = Number(sql("SELECT coalesce(max(id),0) FROM appointment_events"));
  const heard = async () => (await (await fetch("http://127.0.0.1:31400/health")).json()).deliveries;
  const OFF = 12, ON = 42, STOP = 60, END = 100;
  const start = performance.now();
  const at = () => (performance.now() - start) / 1000;
  const timeline = [];
  const booked = [];
  let marks = {};
  const docker = (args) => new Promise((resolve) => import("node:child_process").then(({ execFile }) => execFile("docker", ["compose", "-p", "harbour-drills", "--env-file", envFile, "-f", "docker-compose.yaml", "-f", "scripts/readme/drills/compose.yaml", ...args], { cwd: root }, resolve)));
  const outage = (async () => {
    await wait(OFF * 1000);
    marks.stopping = at();
    await docker(["stop", "-t", "1", "rabbitmq"]);
    marks.off = at();
    await wait(Math.max(0, ON - at()) * 1000);
    marks.starting = at();
    await docker(["start", "rabbitmq"]);
    marks.started = at();
  })();
  const watch = (async () => {
    while (at() < END) {
      const [health] = await Promise.all([call("GET", "/health", null, { port: PORTS[1] })]);
      const deliveries = await heard().catch(() => null);
      timeline.push({ t: +at().toFixed(2), booked: booked.filter((b) => b.status === 201).length, pending: health.body?.outbox?.pending, failed: health.body?.outbox?.failed, messaging: health.body?.messaging, deliveries });
      if (at() > STOP + 2 && health.body?.outbox?.pending === 0 && booked.length) break;
      await wait(400);
    }
  })();
  const book = (async () => {
    const running = [];
    for (let i = 0; at() < STOP; i += 1) {
      const { doctor, slot } = pool[(i * 37) % pool.length];
      running.push(call("POST", "/appointments", visit(patients[i % CROWD], doctor, slot), { port: PORTS[i % 3], headers: { "Idempotency-Key": randomUUID() } }).then((a) => booked.push({ t: +((a.ended - start) / 1000).toFixed(2), ms: Math.round(a.ended - a.started), status: a.status, code: a.body?.error?.code })));
      await wait(400);
    }
    await Promise.all(running);
  })();
  await Promise.all([outage, watch, book]);
  await wait(3000);
  const accepted = booked.filter((b) => b.status === 201).length;
  results.blackout = {
    marks, attempts: booked.length, accepted, statuses: tally(booked.map((b) => b.status)),
    acceptedWhileOff: booked.filter((b) => b.status === 201 && b.t > marks.off && b.t < marks.starting).length,
    events: Object.fromEntries(sql(`SELECT status, count(*) FROM appointment_events WHERE id>${idsBefore} GROUP BY 1`).split("\n").map((l) => l.split("|")).map(([k, v]) => [k, Number(v)])),
    deliveredAt: sql(`SELECT extract(epoch FROM delivered_at)*1000 FROM appointment_events WHERE id>${idsBefore} AND status='delivered' ORDER BY delivered_at`).split("\n").map((ms) => +((Number(ms) - (performance.timeOrigin + start)) / 1000).toFixed(2)),
    bookedAt: booked.filter((b) => b.status === 201).map((b) => [b.t, b.ms]).sort((a, b) => a[0] - b[0]),
    deliveredBefore: before, timeline,
  };
}
writeFileSync(new URL("./results.json", import.meta.url), `${JSON.stringify(results)}\n`);
const { timeline: a, ...stampede } = results.stampede;
const { timeline: b, bookedAt, deliveredAt, ...blackout } = results.blackout;
console.log(JSON.stringify({ stampede, echo: results.echo, blackout, lastDelivered: deliveredAt.at(-1), samples: a.length + b.length + bookedAt.length }, null, 1));
agent.destroy();

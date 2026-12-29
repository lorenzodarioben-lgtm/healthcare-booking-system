// What the live suites use to talk to the running stack: plain HTTP, a direct database
// connection for checking stored state, and small helpers for synthetic people.
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { openStack, root } from "./stack.mjs";
import { registerSecret } from "./redact.mjs";
import { until } from "./process.mjs";

const service = createRequire(`${root}/appointment-service/package.json`);
const { Pool } = service("pg");
export const time = service("./src/domain/clinic-time.js");
export const ZONE = "Australia/Melbourne";

export const newKey = () => `phase1-${randomUUID()}`;

export function openClient() {
  const stack = openStack();
  const db = new Pool({
    connectionString: stack.databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5000,
  });
  db.on("error", () => {});

  // base is one of the stack's addresses, so every call names the instance it uses.
  async function call(
    base,
    method,
    path,
    { as, body, key, requestId, headers = {}, timeoutMs = 15000 } = {},
  ) {
    const response = await fetch(`${base}${path}`, {
      method,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(as ? { Authorization: `Bearer ${as.token ?? as}` } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
        ...(requestId ? { "X-Request-Id": requestId } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return {
      status: response.status,
      body: parsed,
      text,
      code: parsed?.error?.code,
      headers: response.headers,
      replayed: response.headers.get("idempotency-replayed") === "true",
    };
  }

  async function expect(status, ...request) {
    const result = await call(...request);
    if (result.status !== status)
      throw new Error(
        `${request[1]} ${request[2]} answered ${result.status} ${result.code ?? ""}, expected ${status}`,
      );
    return result;
  }

  async function signIn(base, email, password) {
    const { body } = await expect(200, base, "POST", "/auth/login", {
      body: { email, password },
    });
    registerSecret(body.token);
    return { email, password, token: body.token };
  }

  async function register(base, fullName) {
    const email = `${fullName.toLowerCase().replace(/\W+/g, ".")}.${randomUUID().slice(0, 8)}@example.test`;
    const password = `Harbour-${randomUUID()}`;
    registerSecret(password);
    const { body } = await expect(201, base, "POST", "/auth/register", {
      body: { fullName, email, password, phone: "", dateOfBirth: "1990-05-17" },
    });
    registerSecret(body.token);
    const me = await expect(200, base, "GET", "/auth/me", { as: body.token });
    return {
      fullName,
      email,
      password,
      token: body.token,
      patientId: me.body.patientId,
    };
  }

  const staff = (base = stack.urls.raceA) =>
    signIn(base, stack.staff.email, stack.staff.password);

  // A new clinician with the same hours every day, made through the staff API.
  async function clinician(
    as,
    windows = [["08:00", "20:00"]],
    base = stack.urls.raceA,
  ) {
    const { body } = await expect(201, base, "POST", "/doctors", {
      as,
      body: {
        fullName: `Dr Test ${randomUUID().slice(0, 8)}`,
        specialty: "General Practice",
        location: "Test Clinic",
      },
    });
    const slots = [0, 1, 2, 3, 4, 5, 6].flatMap((dayOfWeek) =>
      windows.map(([startTime, endTime]) => ({
        dayOfWeek,
        startTime,
        endTime,
      })),
    );
    await expect(200, base, "PUT", `/doctors/${body.id}/availability`, {
      as,
      body: slots,
    });
    return body.id;
  }

  const one = async (sql, parameters) =>
    (await db.query(sql, parameters)).rows[0];

  return {
    stack,
    urls: stack.urls,
    db,
    call,
    expect,
    signIn,
    register,
    staff,
    clinician,
    one,
    // What PostgreSQL holds for one clinician: the final word on any race.
    stored: (doctorId) =>
      one(
        `SELECT COUNT(*) FILTER (WHERE status <> 'Cancelled')::int AS active,
            COUNT(*) FILTER (WHERE status = 'Cancelled')::int AS cancelled,
            (SELECT COUNT(*)::int FROM appointment_events
              WHERE event_type = 'appointment.created'
                AND (payload->>'doctorId')::int = $1) AS "creationEvents"
          FROM appointments WHERE doctor_id = $1`,
        [doctorId],
      ),
    // Holds the clinician's schedule lock from outside the service until both writers
    // are provably waiting on it. The production API has no switch for this.
    async holdClinician(doctorId) {
      const client = await db.connect();
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(8471, $1)", [doctorId]);
      return {
        waiting: (count) =>
          until(
            async () =>
              (
                await one(
                  "SELECT COUNT(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = 8471 AND objid = $1 AND NOT granted",
                  [doctorId],
                )
              ).n >= count,
            `${count} requests wait for the clinician's schedule`,
            15000,
            10,
          ),
        async release() {
          await client.query("COMMIT");
          client.release();
        },
      };
    },
    close: () => db.end(),
  };
}

export const today = () => time.wallClock(Date.now(), ZONE).date;
export const clinicDay = (ahead) => time.addDays(today(), ahead);

export function clinicTime(date, clock) {
  const [instant] = time.instantsFor(
    date,
    Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)),
    ZONE,
  );
  return new Date(instant).toISOString();
}

export const interval = (date, from, to) => ({
  startAt: clinicTime(date, from),
  endAt: clinicTime(date, to),
});

export function localTime(instant) {
  const { minutes } = time.wallClock(instant, ZONE);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

// patientName and specialist are part of the August contract. For a scheduled visit
// the service replaces both with the stored names.
export const visitBody = ({ doctorId, startAt, endAt, ...rest }) => ({
  patientName: "Synthetic Patient",
  specialist: "General Practice",
  date: startAt,
  doctorId,
  startAt,
  endAt,
  ...rest,
});

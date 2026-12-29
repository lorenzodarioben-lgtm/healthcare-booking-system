// One visit seen by its patient, by another patient, and by staff, through the running
// containers. Patient A goes through nginx; staff call the API directly.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import {
  ZONE,
  clinicDay,
  clinicTime,
  interval,
  localTime,
  newKey,
  openClient,
  time,
  visitBody,
} from "../lib/client.mjs";
import { root } from "../lib/stack.mjs";
import { until } from "../lib/process.mjs";

const client = openClient();
const { urls, call, expect, db, one } = client;
const jwt = createRequire(`${root}/appointment-service/package.json`)(
  "jsonwebtoken",
);
after(() => client.close());

const api = urls.api;
const gateway = `${urls.gateway}/api`;
const row = (id) =>
  one(
    "SELECT id, patient_id, doctor_id, start_at, end_at, date, status, notes, version FROM appointments WHERE id = $1",
    [id],
  );
const openStarts = async (doctorId, day, query = "") => {
  const { body } = await expect(
    200,
    gateway,
    "GET",
    `/doctors/${doctorId}/openings?from=${day}&to=${day}&duration=30${query}`,
  );
  return body.days[0].slots.map((slot) => slot.startAt);
};

let staff;
let alex;
let blair;
let doctor;
let visit;
let chosen;

test("G5 the gateway answers its plain health check and passes API calls through", async (t) => {
  const health = await call(urls.gateway, "GET", "/healthz");
  assert.equal(health.status, 200);
  assert.equal(health.text, "ok\n");
  assert.match(health.headers.get("content-type"), /^text\/plain/);
  // The site's own rewrites must never answer for the API.
  const page = await call(urls.gateway, "GET", "/book");
  assert.match(page.headers.get("content-type"), /^text\/html/);
  const missing = await call(gateway, "GET", "/no-such-route");
  assert.deepEqual(
    [missing.status, missing.body.error.code],
    [404, "NOT_FOUND"],
  );
  const ready = await call(gateway, "GET", "/ready");
  assert.deepEqual(
    [ready.status, ready.body.checks.database],
    [200, "connected"],
  );
  t.diagnostic(
    "gateway /healthz is plain 'ok', /api/ready is 200 through nginx",
  );
});

test("G5 a person registers, signs in and finds a clinician's real future opening", async (t) => {
  alex = await client.register(gateway, "Alex Journey");
  blair = await client.register(api, "Blair Journey");
  staff = await client.staff(api);
  alex = {
    ...alex,
    ...(await client.signIn(gateway, alex.email, alex.password)),
  };
  const me = await expect(200, gateway, "GET", "/auth/me", { as: alex });
  assert.deepEqual(
    [me.body.role, me.body.fullName, me.body.patientId],
    ["patient", "Alex Journey", alex.patientId],
  );

  const clinicians = await expect(200, gateway, "GET", "/doctors?pageSize=100");
  doctor = clinicians.body.find((item) => item.fullName === "Dr Mei Chen");
  assert.equal(doctor.timeZone, ZONE);
  assert.ok(!("notes" in doctor), "staff notes are not public");
  const ids = clinicians.body.slice(0, 30).map((item) => item.id);
  const next = await expect(
    200,
    gateway,
    "GET",
    `/openings?doctorIds=${ids}&duration=30`,
  );
  const chen = next.body.find((item) => item.doctorId === doctor.id);
  assert.ok(
    chen.next.length > 0 && Date.parse(chen.next[0].startAt) > Date.now(),
  );

  // The anchor visit: a free 16:30 to 17:00 on one of her coming working days.
  const from = clinicDay(1);
  const { body } = await expect(
    200,
    gateway,
    "GET",
    `/doctors/${doctor.id}/openings?from=${from}&to=${time.addDays(from, 13)}&duration=30`,
  );
  chosen = body.days
    .flatMap((day) => day.slots.map((slot) => ({ ...slot, date: day.date })))
    .find((slot) => localTime(slot.startAt) === "16:30");
  assert.ok(chosen, "a 16:30 opening is published in the next two weeks");
  assert.equal(Date.parse(chosen.endAt) - Date.parse(chosen.startAt), 1800000);
  t.diagnostic(
    `found 16:30 with Dr Mei Chen on ${chosen.date}, ${chosen.startAt}`,
  );
});

test("G5 the patient books it, and the database, the patient and staff all show the same visit", async (t) => {
  const requestId = randomUUID();
  const booked = await expect(201, gateway, "POST", "/appointments", {
    as: alex,
    key: newKey(),
    requestId,
    // The signed-in account decides whose visit this is, whatever the body claims.
    body: visitBody({
      doctorId: doctor.id,
      startAt: chosen.startAt,
      endAt: chosen.endAt,
      patientId: blair.patientId,
      patientName: "Somebody Else",
    }),
  });
  visit = booked.body;
  assert.deepEqual(
    [visit.patientId, visit.patientName, visit.doctorId, visit.status],
    [alex.patientId, "Alex Journey", doctor.id, "Booked"],
  );
  const saved = await row(visit.id);
  assert.deepEqual(
    [
      saved.patient_id,
      saved.start_at.toISOString(),
      saved.end_at.toISOString(),
    ],
    [alex.patientId, chosen.startAt, chosen.endAt],
  );
  const own = await expect(200, gateway, "GET", "/appointments", { as: alex });
  assert.deepEqual(own.body, [visit]);
  const seenByStaff = await expect(
    200,
    api,
    "GET",
    `/appointments/${visit.id}`,
    {
      as: staff,
    },
  );
  assert.deepEqual(seenByStaff.body, visit);

  const starts = await openStarts(doctor.id, chosen.date);
  for (const clock of ["16:15", "16:30"])
    assert.ok(!starts.includes(clinicTime(chosen.date, clock)), clock);
  const overlapping = await call(gateway, "POST", "/appointments", {
    as: blair,
    body: visitBody({
      doctorId: doctor.id,
      ...interval(chosen.date, "16:15", "16:45"),
    }),
  });
  assert.deepEqual(
    [overlapping.status, overlapping.code],
    [409, "APPOINTMENT_CONFLICT"],
  );
  // nginx replaces the caller's request id with its own, and that one is recorded.
  const audit = await one(
    "SELECT actor, target_id, correlation_id FROM security_audit_events WHERE action = 'appointment.created' AND target_id = $1",
    [String(visit.id)],
  );
  assert.equal(audit.actor, alex.email);
  assert.equal(audit.correlation_id, booked.headers.get("x-request-id"));
  t.diagnostic(
    `visit stored once at ${chosen.startAt}; same record for patient and staff; 16:15 and 16:30 no longer offered`,
  );
});

test("G5 another patient cannot see, change, cancel, delete or learn about the visit", async (t) => {
  const before = await row(visit.id);
  const path = `/appointments/${visit.id}`;
  const attempts = [
    ["GET", path, undefined, 404],
    ["PUT", path, { notes: "Not mine" }, 404],
    ["PUT", path, { status: "Cancelled" }, 404],
    ["DELETE", path, undefined, 403],
    [
      "GET",
      `/doctors/${doctor.id}/openings?excludeAppointmentId=${visit.id}`,
      undefined,
      404,
    ],
  ];
  for (const [method, target, body, status] of attempts) {
    const result = await call(gateway, method, target, { as: blair, body });
    assert.equal(result.status, status, `${method} ${target}`);
    assert.ok(result.body.error.requestId);
    assert.ok(!result.text.includes("Alex"));
  }
  const list = await expect(200, gateway, "GET", "/appointments?q=Alex", {
    as: blair,
  });
  assert.deepEqual(list.body, []);
  assert.deepEqual(await row(visit.id), before);
  t.diagnostic(`${attempts.length} attempts refused and the row is unchanged`);
});

test("G5 signed-out, invalid, expired and signed-out-again sessions are refused, and staff routes need staff", async (t) => {
  const { exp, iat, ...claims } = jwt.decode(staff.token);
  assert.ok(exp > iat);
  const expired = jwt.sign(
    { ...claims, iat: iat - 7200, exp: iat - 3600 },
    client.stack.jwtSecret,
  );
  const forged = jwt.sign(
    { ...claims, iat, exp },
    "a-different-secret-that-is-long-enough-to-sign",
  );
  for (const as of [undefined, "not-a-token", expired, forged]) {
    const result = await call(gateway, "GET", "/appointments", { as });
    assert.deepEqual([result.status, result.code], [401, "UNAUTHORIZED"]);
  }
  const staffOnly = [
    ["GET", "/patients"],
    ["GET", `/patients/${alex.patientId}`],
    ["POST", "/patients", { fullName: "No One", email: "no@example.test" }],
    [
      "POST",
      "/doctors",
      { fullName: "Dr No", specialty: "None", location: "Nowhere" },
    ],
    ["PUT", `/doctors/${doctor.id}/availability`, []],
    ["GET", "/audit-events"],
  ];
  for (const [method, path, body] of staffOnly) {
    assert.equal((await call(api, method, path, { body })).status, 401, path);
    const refused = await call(api, method, path, { as: alex, body });
    assert.deepEqual([refused.status, refused.code], [403, "FORBIDDEN"], path);
  }
  // Signing out ends that session only. Another one of the same person continues.
  const second = await client.signIn(api, blair.email, blair.password);
  await expect(204, api, "POST", "/auth/logout", { as: second });
  assert.equal(
    (await call(api, "GET", "/auth/me", { as: second })).status,
    401,
  );
  await expect(200, api, "GET", "/auth/me", { as: blair });
  t.diagnostic(
    `4 unusable sessions and ${staffOnly.length} staff routes refused; logout revokes one session`,
  );
});

test("G5 a browser on the allowed origin can read the headers it needs, and no other origin is allowed", async (t) => {
  const { corsOrigin } = client.stack;
  const allowed = await call(api, "GET", "/doctors?pageSize=1", {
    headers: { Origin: corsOrigin },
  });
  assert.equal(allowed.headers.get("access-control-allow-origin"), corsOrigin);
  const exposed = allowed.headers.get("access-control-expose-headers");
  for (const name of [
    "X-Pagination",
    "Idempotency-Replayed",
    "Retry-After",
    "X-Request-Id",
  ])
    assert.ok(exposed.includes(name), name);
  const other = await call(api, "GET", "/doctors?pageSize=1", {
    headers: { Origin: "https://elsewhere.example.test" },
  });
  assert.equal(other.headers.get("access-control-allow-origin"), corsOrigin);
  const preflight = await call(api, "OPTIONS", "/appointments", {
    headers: {
      Origin: corsOrigin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,idempotency-key",
    },
  });
  assert.equal(preflight.status, 204);
  assert.match(
    preflight.headers.get("access-control-allow-headers"),
    /Idempotency-Key/,
  );
  t.diagnostic("one fixed origin; pagination and replay headers are readable");
});

test("G5 staff keep the directories and hours, and book on a patient's behalf", async (t) => {
  const patient = await expect(201, api, "POST", "/patients", {
    as: staff,
    body: {
      fullName: "Casey Walk-In",
      email: `casey.${randomUUID().slice(0, 8)}@example.test`,
      dateOfBirth: "1988-02-29",
    },
  });
  assert.equal(patient.body.dateOfBirth, "1988-02-29");
  const listed = await expect(200, api, "GET", "/patients?q=Casey%20Walk-In", {
    as: staff,
  });
  assert.equal(listed.body[0].dateOfBirth, "1988-02-29");
  const invalid = await call(api, "POST", "/patients", {
    as: staff,
    body: {
      fullName: "Bad Date",
      email: "bad.date@example.test",
      dateOfBirth: "2027-02-30",
    },
  });
  assert.equal(invalid.code, "VALIDATION_ERROR");
  const doctorId = await client.clinician(staff, [["09:00", "11:00"]], api);
  const directory = await expect(200, api, "GET", "/doctors?pageSize=100");
  assert.ok(
    directory.body.some((item) => item.id === doctorId),
    "a new clinician is listed at once, not after the cache expires",
  );
  const day = clinicDay(20);
  const booked = await expect(201, api, "POST", "/appointments", {
    as: staff,
    key: newKey(),
    body: visitBody({
      doctorId,
      patientId: patient.body.id,
      ...interval(day, "09:00", "09:30"),
    }),
  });
  assert.equal(booked.body.patientName, "Casey Walk-In");
  const missing = await call(api, "POST", "/appointments", {
    as: staff,
    body: visitBody({ doctorId, ...interval(day, "10:00", "10:30") }),
  });
  assert.equal(missing.code, "PATIENT_REQUIRED");
  t.diagnostic(
    "clinician, patient, hours and an on-behalf booking all created",
  );
});

test("G5 staff move the visit, a conflicting move changes nothing, and an old copy is refused", async (t) => {
  const day = chosen.date;
  const free = (await openStarts(doctor.id, day)).filter((start) =>
    ["09:00", "09:30", "10:00", "11:00"].includes(localTime(start)),
  );
  const target = interval(day, localTime(free[0]), localTime(free[0]));
  target.endAt = new Date(Date.parse(free[0]) + 1800000).toISOString();
  const blocker = await expect(201, api, "POST", "/appointments", {
    as: blair,
    body: visitBody({
      doctorId: doctor.id,
      startAt: free[1],
      endAt: new Date(Date.parse(free[1]) + 1800000).toISOString(),
    }),
  });
  const moved = await expect(200, api, "PUT", `/appointments/${visit.id}`, {
    as: staff,
    body: { version: visit.version, doctorId: doctor.id, ...target },
  });
  assert.deepEqual(
    [moved.body.id, moved.body.startAt, moved.body.version],
    [visit.id, target.startAt, visit.version + 1],
  );
  const seen = await expect(200, gateway, "GET", `/appointments/${visit.id}`, {
    as: alex,
  });
  assert.deepEqual(seen.body, moved.body);
  let starts = await openStarts(doctor.id, day);
  assert.ok(starts.includes(chosen.startAt), "the original time is free again");
  assert.ok(!starts.includes(target.startAt), "the new time is taken");
  // A patient choosing a new time can see their own as available to them.
  const withOwn = await expect(
    200,
    gateway,
    "GET",
    `/doctors/${doctor.id}/openings?from=${day}&to=${day}&duration=30&excludeAppointmentId=${visit.id}`,
    { as: alex },
  );
  assert.ok(
    withOwn.body.days[0].slots.some((slot) => slot.startAt === target.startAt),
  );

  const before = await row(visit.id);
  const conflict = await call(api, "PUT", `/appointments/${visit.id}`, {
    as: staff,
    body: {
      doctorId: doctor.id,
      startAt: blocker.body.startAt,
      endAt: blocker.body.endAt,
      notes: "Must not be saved",
    },
  });
  assert.deepEqual(
    [conflict.status, conflict.code],
    [409, "APPOINTMENT_CONFLICT"],
  );
  const stale = await call(api, "PUT", `/appointments/${visit.id}`, {
    as: staff,
    body: { version: visit.version, notes: "From an old copy" },
  });
  assert.deepEqual([stale.status, stale.code], [409, "APPOINTMENT_STALE"]);
  assert.deepEqual(await row(visit.id), before);
  visit = moved.body;
  starts = await openStarts(doctor.id, day);
  assert.ok(!starts.includes(target.startAt));
  t.diagnostic(
    `moved to ${localTime(target.startAt)}; conflict and stale edit both 409 with the row unchanged at version ${before.version}`,
  );
});

test("G5 cancelling frees the time, ended visits stay ended, and only staff complete or delete", async (t) => {
  const path = `/appointments/${visit.id}`;
  const complete = await call(gateway, "PUT", path, {
    as: alex,
    body: { status: "Completed" },
  });
  assert.equal(complete.code, "APPOINTMENT_LIFECYCLE_INVALID");
  // Other fields sent with a cancellation are not applied.
  const cancelled = await expect(200, gateway, "PUT", path, {
    as: alex,
    body: {
      status: "Cancelled",
      patientId: blair.patientId,
      doctorId: doctor.id,
      ...interval(chosen.date, "14:00", "14:30"),
    },
  });
  assert.deepEqual(cancelled.body, {
    ...visit,
    status: "Cancelled",
    version: visit.version + 1,
  });
  assert.ok((await openStarts(doctor.id, chosen.date)).includes(visit.startAt));
  for (const body of [{ status: "Booked" }, { notes: "Later" }])
    assert.equal(
      (await call(api, "PUT", path, { as: staff, body })).code,
      "APPOINTMENT_LIFECYCLE_INVALID",
    );
  assert.equal((await call(gateway, "DELETE", path, { as: alex })).status, 403);
  await expect(200, gateway, "GET", path, { as: alex });

  // A clinician whose hours are then withdrawn: the patient can still cancel.
  const doctorId = await client.clinician(staff, [["09:00", "11:00"]], api);
  const day = clinicDay(21);
  const book = async (from, to) =>
    (
      await expect(201, gateway, "POST", "/appointments", {
        as: alex,
        body: visitBody({ doctorId, ...interval(day, from, to) }),
      })
    ).body;
  const [toCancel, toComplete, toDelete] = [
    await book("09:00", "09:30"),
    await book("09:30", "10:00"),
    await book("10:00", "10:30"),
  ];
  await expect(200, api, "PUT", `/doctors/${doctorId}/availability`, {
    as: staff,
    body: [],
  });
  await expect(200, gateway, "PUT", `/appointments/${toCancel.id}`, {
    as: alex,
    body: { status: "Cancelled" },
  });
  const done = await expect(200, api, "PUT", `/appointments/${toComplete.id}`, {
    as: staff,
    body: { status: "Completed" },
  });
  assert.equal(done.body.status, "Completed");
  await expect(204, api, "DELETE", `/appointments/${toDelete.id}`, {
    as: staff,
  });
  assert.equal(await row(toDelete.id), undefined, "deleting erases the record");
  assert.equal(
    (await row(toCancel.id)).status,
    "Cancelled",
    "cancelling does not",
  );
  t.diagnostic(
    "cancelled by its patient, completed and deleted by staff only; late edits refused",
  );
});

test("G5 lists stay complete, ordered and private beyond the first page", async (t) => {
  const doctorId = await client.clinician(staff);
  const day = clinicDay(40);
  const starts = Array.from({ length: 28 }, (_, index) => ({
    date: time.addDays(day, (index * 5) % 7),
    clock: `${String(9 + Math.floor(index / 7)).padStart(2, "0")}:00`,
  }));
  // Created through an instance without a rate limit; this is data, not the subject.
  for (const [index, { date, clock }] of starts.entries()) {
    const startAt = clinicTime(date, clock);
    await expect(201, urls.raceA, "POST", "/appointments", {
      as: index % 4 ? alex : blair,
      body: visitBody({
        doctorId,
        startAt,
        endAt: new Date(Date.parse(startAt) + 1800000).toISOString(),
      }),
    });
  }
  const all = async (as, query) => {
    const items = [];
    let pages = 1;
    for (let page = 1; page <= pages; page += 1) {
      const result = await expect(
        200,
        gateway,
        "GET",
        `/appointments?doctorId=${doctorId}&pageSize=10&page=${page}${query}`,
        { as },
      );
      const info = JSON.parse(result.headers.get("x-pagination"));
      pages = info.totalPages;
      items.push(...result.body);
      assert.ok(result.body.length <= 10);
    }
    return items;
  };
  const everything = await all(staff, "");
  assert.equal(new Set(everything.map((item) => item.id)).size, 28);
  const instants = everything.map((item) => item.startAt);
  assert.deepEqual(instants, [...instants].sort());
  const reversed = await all(staff, "&sort=scheduledAtDesc");
  assert.deepEqual(reversed, [...everything].reverse());
  const own = await all(alex, "");
  assert.equal(own.length, 21);
  assert.ok(own.every((item) => item.patientId === alex.patientId));
  // One clinic day, by instants: the end of the range is not included.
  const from = clinicTime(day, "09:00");
  const oneDay = await all(
    staff,
    `&from=${from}&to=${clinicTime(day, "12:00")}`,
  );
  assert.deepEqual(
    oneDay.map((item) => localTime(item.startAt)),
    ["09:00", "10:00", "11:00"],
  );
  t.diagnostic("28 visits over 3 pages, no repeats or gaps, 21 of them Alex's");
});

test("G5 important actions are audited with who and which request, and without private text", async (t) => {
  // The denial is written after the 403 is sent, so wait for it.
  await until(
    async () =>
      (
        await one(
          "SELECT COUNT(*)::int AS n FROM security_audit_events WHERE actor = $1 AND result = 'denied'",
          [blair.email],
        )
      ).n > 0,
    "the refused delete is audited",
    5000,
  );
  const events = [];
  for (const actor of [alex.email, blair.email, client.stack.staff.email])
    events.push(
      ...(
        await expect(
          200,
          api,
          "GET",
          `/audit-events?pageSize=100&actor=${encodeURIComponent(actor)}`,
          { as: staff },
        )
      ).body,
    );
  const actions = new Set(events.map((event) => event.action));
  for (const action of [
    "auth.login.succeeded",
    "appointment.created",
    "appointment.updated",
    "appointment.cancelled",
    "appointment.deleted",
    "availability.replaced",
  ])
    assert.ok(actions.has(action), action);
  assert.ok(events.every((event) => event.correlationId));
  const written = JSON.stringify(
    (await db.query("SELECT * FROM security_audit_events")).rows,
  );
  for (const secret of [
    alex.password,
    alex.token,
    "Must not be saved",
    "Alex Journey",
  ])
    assert.ok(!written.includes(secret));
  t.diagnostic(
    `${actions.size} kinds of action recorded, each with a request id; no names, notes, passwords or tokens`,
  );
});

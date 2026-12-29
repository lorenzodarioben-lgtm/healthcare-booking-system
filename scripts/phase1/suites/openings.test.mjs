// The free-time oracle and the read/write agreement, against the running service.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  clinicDay,
  clinicTime,
  interval,
  localTime,
  openClient,
  time,
  visitBody,
} from "../lib/client.mjs";

const client = openClient();
const { urls, call, expect } = client;
after(() => client.close());
const base = urls.raceA;
const halfHour = (startAt) => ({
  startAt,
  endAt: new Date(Date.parse(startAt) + 1800000).toISOString(),
});

test("G4 a 9 to 11 window with a 9:45 to 10:15 visit offers exactly 9:00, 9:15, 10:15 and 10:30, each bookable", async (t) => {
  const staff = await client.staff();
  const patient = await client.register(base, "Oracle Patient");
  const day = clinicDay(30);
  // A new clinician for every attempt, so one booking cannot spoil the next.
  const fixture = async () => {
    const doctorId = await client.clinician(staff, [["09:00", "11:00"]]);
    await expect(201, base, "POST", "/appointments", {
      as: patient,
      body: visitBody({ doctorId, ...interval(day, "09:45", "10:15") }),
    });
    return doctorId;
  };
  const { body } = await expect(
    200,
    base,
    "GET",
    `/doctors/${await fixture()}/openings?from=${day}&to=${day}&duration=30`,
  );
  const offered = body.days[0].slots.map((slot) => localTime(slot.startAt));
  assert.deepEqual(offered, ["09:00", "09:15", "10:15", "10:30"]);
  const outcomes = {};
  for (const clock of [
    "08:45",
    "09:00",
    "09:15",
    "09:30",
    "09:45",
    "10:00",
    "10:15",
    "10:30",
    "10:45",
  ]) {
    const result = await call(base, "POST", "/appointments", {
      as: patient,
      body: visitBody({
        doctorId: await fixture(),
        ...halfHour(clinicTime(day, clock)),
      }),
    });
    outcomes[clock] = result.status;
    assert.equal(result.status, offered.includes(clock) ? 201 : 409, clock);
  }
  t.diagnostic(
    `offered ${offered.join(", ")}; booking attempts ${JSON.stringify(outcomes)}`,
  );
});

test("G4 every start offered across a daylight-saving change is a real clinic time inside published hours", async (t) => {
  const staff = await client.staff();
  const patient = await client.register(base, "Clock Change Patient");
  const offset = (date) =>
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(clinicTime(date, "00:00"))) /
    60000;
  const changes = [];
  for (let ahead = 2; ahead < 400 && changes.length < 2; ahead += 1) {
    const date = clinicDay(ahead);
    if (offset(date) !== offset(time.addDays(date, 1))) changes.push(date);
  }
  assert.equal(changes.length, 2);
  const seen = [];
  for (const date of changes) {
    const doctorId = await client.clinician(staff, [["01:00", "04:00"]]);
    const { body } = await expect(
      200,
      base,
      "GET",
      `/doctors/${doctorId}/openings?from=${date}&to=${time.addDays(date, 1)}&duration=30`,
    );
    const labels = body.days[0].slots.map((slot) => localTime(slot.startAt));
    assert.equal(new Set(labels).size, labels.length);
    const forward = offset(time.addDays(date, 1)) > offset(date);
    assert.equal(
      labels.some((label) => label.startsWith("02:")),
      !forward,
    );
    assert.equal(body.days[1].slots.length, 11, "the next day is ordinary");
    for (const slot of [body.days[0].slots[0], body.days[0].slots.at(-1)])
      await expect(201, base, "POST", "/appointments", {
        as: patient,
        body: visitBody({ doctorId, ...slot }),
      });
    seen.push(`${date} ${forward ? "skips" : "offers one"} 2 am hour`);
  }
  t.diagnostic(seen.join("; "));
});

test("G4 near misses, impossible dates and unbounded questions are refused with useful errors", async (t) => {
  const staff = await client.staff();
  const patient = await client.register(base, "Near Miss Patient");
  const doctorId = await client.clinician(staff, [
    ["09:00", "12:00"],
    ["12:15", "17:00"],
  ]);
  const day = clinicDay(30);
  const at = (clock, seconds = 0) =>
    new Date(Date.parse(clinicTime(day, clock)) + seconds * 1000).toISOString();
  const refused = [
    [at("09:07"), at("09:37"), "SCHEDULING_RULE_VIOLATION"],
    [at("09:00", 30), at("09:30", 30), "SCHEDULING_RULE_VIOLATION"],
    [at("09:00"), at("09:20"), "SCHEDULING_RULE_VIOLATION"],
    [at("09:00"), at("11:15"), "SCHEDULING_RULE_VIOLATION"],
    [at("09:30"), at("09:00"), "VALIDATION_ERROR"],
    [at("11:45"), at("12:30"), "DOCTOR_UNAVAILABLE"],
    [at("16:45"), at("17:15"), "DOCTOR_UNAVAILABLE"],
    [
      clinicTime(clinicDay(-1), "09:00"),
      clinicTime(clinicDay(-1), "09:30"),
      "SCHEDULING_RULE_VIOLATION",
    ],
    ["2027-02-30T00:00:00Z", "2027-02-30T00:30:00Z", "VALIDATION_ERROR"],
  ];
  for (const [startAt, endAt, code] of refused) {
    const result = await call(base, "POST", "/appointments", {
      as: patient,
      body: visitBody({ doctorId, startAt, endAt }),
    });
    assert.equal(result.code, code, `${startAt} to ${endAt}`);
  }
  assert.equal((await client.stored(doctorId)).active, 0);
  const questions = [
    `/doctors/${doctorId}/openings?from=${day}&to=${time.addDays(day, 60)}`,
    `/doctors/${doctorId}/openings?from=2027-02-29`,
    "/openings",
    `/openings?doctorIds=${Array.from({ length: 31 }, (_, index) => index + 1)}`,
  ];
  for (const path of questions)
    assert.equal(
      (await call(base, "GET", path)).code,
      "VALIDATION_ERROR",
      path,
    );
  t.diagnostic(
    `${refused.length} invalid visits and ${questions.length} invalid questions refused; nothing stored`,
  );
});

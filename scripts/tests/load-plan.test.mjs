import assert from "node:assert/strict";
import test from "node:test";
import {
  LIMITS,
  RUN_BAND_COUNT,
  bookingSlot,
  nextOccurrence,
  resolveLoad,
  resolveTarget,
  runBand,
  sequenceFor,
  toMinutes,
} from "../../load-tests/lib/plan.js";

const availability = {
  dayOfWeek: 1,
  startTime: "08:00:00",
  endTime: "17:00:00",
};
const NOW = Date.UTC(2030, 0, 1, 12, 0, 0);

test("a load test refuses to run without an explicit target", () => {
  assert.throws(() => resolveTarget({}), /BASE_URL is required/);
  assert.throws(() => resolveTarget({ BASE_URL: "" }), /BASE_URL is required/);
  assert.throws(
    () => resolveTarget({ BASE_URL: "localhost:30007" }),
    /absolute http/,
  );
  assert.throws(
    () => resolveTarget({ BASE_URL: "ftp://localhost/" }),
    /absolute http/,
  );
});

test("only loopback targets run by default", () => {
  for (const url of [
    "http://localhost:30007",
    "http://127.0.0.1:3000",
    "https://localhost",
    "http://[::1]:8080",
  ]) {
    assert.equal(
      resolveTarget({ BASE_URL: url }).local,
      true,
      `${url} should be treated as local`,
    );
  }
  for (const url of [
    "https://booking.example.com",
    "http://10.0.0.5:3000",
    "https://api.production.internal",
  ]) {
    assert.throws(
      () => resolveTarget({ BASE_URL: url }),
      /only loopback targets run by default/,
      `${url} must be refused`,
    );
  }
  const acknowledged = resolveTarget({
    BASE_URL: "https://staging.example.test",
    ALLOW_NON_LOCAL: "true",
  });
  assert.equal(acknowledged.local, false);
  assert.equal(acknowledged.baseUrl, "https://staging.example.test");
});

test("a trailing slash is normalised so request paths cannot double up", () => {
  assert.equal(
    resolveTarget({ BASE_URL: "http://localhost:30007///" }).baseUrl,
    "http://localhost:30007",
  );
  assert.equal(
    resolveTarget({ BASE_URL: "  http://localhost:30007  " }).baseUrl,
    "http://localhost:30007",
  );
});

test("load is conservative by default and capped at a safety limit", () => {
  assert.deepEqual(resolveLoad({}), {
    vus: LIMITS.defaultVus,
    durationSeconds: LIMITS.defaultDurationSeconds,
    booking: true,
  });
  assert.equal(resolveLoad({ VUS: "10", DURATION_SECONDS: "60" }).vus, 10);
  assert.equal(resolveLoad({ BOOKING: "false" }).booking, false);

  assert.throws(
    () => resolveLoad({ VUS: String(LIMITS.maxVus + 1) }),
    /VUS is capped at 50/,
  );
  assert.throws(
    () =>
      resolveLoad({ DURATION_SECONDS: String(LIMITS.maxDurationSeconds + 1) }),
    /DURATION_SECONDS is capped at 300/,
  );
  for (const bad of ["0", "-5", "abc", "2.5"]) {
    assert.throws(
      () => resolveLoad({ VUS: bad }),
      /positive whole number/,
      `VUS=${bad} must be rejected`,
    );
  }
});

test("booking slots are always in the future and inside published availability", () => {
  const slot = bookingSlot(0, availability, NOW);
  const start = new Date(slot.startAt);
  assert.equal(start.getUTCDay(), availability.dayOfWeek);
  assert.equal(
    start.getTime() > NOW + 6 * 86400000,
    true,
    "slots must be at least a week out",
  );
  assert.equal(
    start.toISOString().slice(11, 16) >= availability.startTime.slice(0, 5),
    true,
  );
  assert.equal(
    new Date(slot.endAt).toISOString().slice(11, 16) <=
      availability.endTime.slice(0, 5),
    true,
  );
  assert.equal((new Date(slot.endAt) - start) / 60000, 15);
});

test("every iteration across every virtual user receives a distinct slot", () => {
  const seen = new Set();
  for (let vu = 1; vu <= LIMITS.maxVus; vu += 1) {
    for (let iteration = 0; iteration < 20; iteration += 1) {
      const slot = bookingSlot(
        sequenceFor(vu, iteration, 0),
        availability,
        NOW,
      );
      assert.equal(
        seen.has(slot.startAt),
        false,
        `duplicate slot ${slot.startAt} for VU ${vu} iteration ${iteration}`,
      );
      seen.add(slot.startAt);
    }
  }
  assert.equal(seen.size, LIMITS.maxVus * 20);
});

test("consecutive runs book into separate bands so a rerun is not a conflict storm", () => {
  const minute = 60000;
  const first = runBand(Date.UTC(2030, 0, 1, 12, 0));
  const second = runBand(Date.UTC(2030, 0, 1, 12, 0) + minute);
  assert.notEqual(first, second);

  const slotsOf = (band) =>
    new Set(
      Array.from(
        { length: 200 },
        (_unused, index) =>
          bookingSlot(
            sequenceFor(
              1 + (index % LIMITS.maxVus),
              Math.floor(index / LIMITS.maxVus),
              band,
            ),
            availability,
            NOW,
          ).startAt,
      ),
    );
  const firstRun = slotsOf(first);
  const secondRun = slotsOf(second);
  for (const slot of firstRun)
    assert.equal(
      secondRun.has(slot),
      false,
      `run bands must not share slot ${slot}`,
    );
});

test("run bands wrap rather than growing without bound", () => {
  const bands = new Set(
    Array.from({ length: 500 }, (_unused, minute) => runBand(minute * 60000)),
  );
  assert.equal(bands.size, RUN_BAND_COUNT);
  assert.equal(Math.max(...bands), RUN_BAND_COUNT - 1);
  // The furthest slot a run can request must stay a sane calendar date, not a
  // thousand years out.
  const furthest = bookingSlot(
    sequenceFor(LIMITS.maxVus, 19, RUN_BAND_COUNT - 1),
    availability,
    NOW,
  );
  assert.equal(
    new Date(furthest.startAt).getUTCFullYear() < 2065,
    true,
    `furthest slot was ${furthest.startAt}`,
  );
});

test("a full day rolls forward a week rather than overflowing the closing time", () => {
  const perDay =
    (toMinutes(availability.endTime) - toMinutes(availability.startTime)) / 15;
  const last = bookingSlot(perDay - 1, availability, NOW);
  const rolled = bookingSlot(perDay, availability, NOW);
  assert.equal(new Date(last.endAt).toISOString().slice(11, 16), "17:00");
  assert.equal(new Date(rolled.startAt).toISOString().slice(11, 16), "08:00");
  assert.equal(new Date(rolled.startAt) > new Date(last.endAt), true);
  const calendarDays =
    (Date.parse(`${rolled.startAt.slice(0, 10)}T00:00:00Z`) -
      Date.parse(`${last.startAt.slice(0, 10)}T00:00:00Z`)) /
    86400000;
  assert.equal(
    calendarDays,
    7,
    "a full day must roll forward exactly one week",
  );
});

test("availability that cannot hold a booking yields no slot", () => {
  assert.equal(bookingSlot(0, null, NOW), null);
  assert.equal(
    bookingSlot(0, { dayOfWeek: 1, startTime: "09:00", endTime: "09:10" }, NOW),
    null,
  );
});

test("the next occurrence lands on the requested weekday", () => {
  for (let dayOfWeek = 0; dayOfWeek <= 6; dayOfWeek += 1) {
    const occurrence = nextOccurrence(NOW, dayOfWeek, 7);
    assert.equal(occurrence.getUTCDay(), dayOfWeek);
    assert.equal(occurrence.getTime() >= NOW, true);
  }
});

test("booking slots honour a clinician schedule time zone such as Australia/Melbourne", () => {
  const melb = bookingSlot(
    0,
    { dayOfWeek: 1, startTime: "08:30:00", endTime: "12:30:00" },
    Date.UTC(2027, 2, 1, 0, 0, 0),
    30,
    "Australia/Melbourne",
  );
  // 2027-03-08 08:30 AEDT (UTC+11) == 2027-03-07T21:30:00.000Z
  assert.equal(melb.startAt, "2027-03-07T21:30:00.000Z");
  assert.equal(melb.endAt, "2027-03-07T22:00:00.000Z");
});

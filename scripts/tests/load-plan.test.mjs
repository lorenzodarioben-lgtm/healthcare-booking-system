import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  LIMITS,
  VISIT_MINUTES,
  bookingSlot,
  openStarts,
  openingWindows,
  resolveLoad,
  resolveTarget,
  slotsNeeded,
} from "../../load-tests/lib/plan.js";

// The service's own rules decide what a valid question and a free time are.
const service = (file) =>
  createRequire(
    new URL("../../appointment-service/package.json", import.meta.url),
  )(`./src/${file}`);
const { doctorOpeningsQuerySchema } = service("http/schemas.js");
const { fitsPublishedHours, freeSlotsOn } = service("domain/clinic-time.js");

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

test("free times are asked for in windows the API accepts, a week out and without a shared day", () => {
  const windows = openingWindows("2030-01-01");
  assert.equal(windows[0].from, "2030-01-08");
  for (const [index, window] of windows.entries()) {
    assert.equal(
      doctorOpeningsQuerySchema.safeParse({
        ...window,
        duration: String(VISIT_MINUTES),
      }).success,
      true,
      `${window.from} to ${window.to} must be accepted`,
    );
    if (index) assert.equal(window.from > windows[index - 1].to, true);
  }
});

test("booked times fit hours kept in the clinician's own zone, and a rerun gets different ones", () => {
  const timeZone = "Australia/Melbourne";
  const windows = [1, 3].map((dayOfWeek) => ({
    dayOfWeek,
    startTime: "08:30",
    endTime: "12:30",
  }));
  const published = (busy) => ({
    days: Array.from({ length: 28 }, (_unused, index) =>
      freeSlotsOn(
        new Date(Date.UTC(2030, 0, 8 + index)).toISOString().slice(0, 10),
        {
          windows,
          busy,
          timeZone,
          durationMinutes: VISIT_MINUTES,
          now: Date.UTC(2030, 0, 1),
        },
      ),
    ),
  });
  const book = (busy) => {
    const starts = openStarts(published(busy));
    return Array.from({ length: 50 }, (_unused, iteration) =>
      bookingSlot(iteration, starts),
    );
  };
  const first = book([]);
  for (const slot of first)
    assert.equal(
      fitsPublishedHours(slot.startAt, slot.endAt, windows, timeZone),
      true,
      slot.startAt,
    );
  const taken = new Set(first.map((slot) => slot.startAt));
  assert.equal(taken.size, 50);
  for (const slot of book(first)) assert.equal(taken.has(slot.startAt), false);
});

test("every iteration books a different time, exactly as published, and none is invented at the end", () => {
  const starts = Array.from({ length: 1500 }, (_unused, index) =>
    new Date(
      Date.UTC(2030, 0, 8) + index * VISIT_MINUTES * 60000,
    ).toISOString(),
  );
  const openings = {
    days: [
      { slots: starts.slice(0, 700).map((startAt) => ({ startAt })) },
      { slots: [] },
      { slots: starts.slice(700).map((startAt) => ({ startAt })) },
    ],
  };
  const published = openStarts(openings);
  assert.deepEqual(published, starts);
  let previousEnd = 0;
  for (let iteration = 0; iteration < starts.length; iteration += 1) {
    const slot = bookingSlot(iteration, published);
    assert.equal(slot.startAt, starts[iteration]);
    assert.equal(Date.parse(slot.startAt) >= previousEnd, true);
    previousEnd = Date.parse(slot.endAt);
    assert.equal(previousEnd - Date.parse(slot.startAt), VISIT_MINUTES * 60000);
  }
  assert.equal(bookingSlot(starts.length, published), null);
});

test("a read-only run asks for no free times", () => {
  assert.equal(slotsNeeded(resolveLoad({})), 150);
  assert.equal(slotsNeeded(resolveLoad({ BOOKING: "false" })), 0);
});

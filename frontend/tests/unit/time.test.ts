import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays,
  clock,
  instantAt,
  interval,
  isDate,
  monthSpan,
  startOfWeek,
  wall,
} from "../../src/lib/time.ts";

test("an instant is read on the clinic’s clock, in summer and in winter", () => {
  assert.deepEqual(wall("2026-12-31T05:30:00Z"), {
    date: "2026-12-31",
    minutes: 990,
  });
  assert.deepEqual(wall("2026-07-01T06:30:00Z"), {
    date: "2026-07-01",
    minutes: 990,
  });
  assert.deepEqual(wall("2026-12-31T14:00:00Z"), {
    date: "2027-01-01",
    minutes: 60,
  });
});

test("a clinic time becomes the right instant on both sides of a clock change", () => {
  // Melbourne puts its clocks back on 4 April 2027 and forward on 3 October 2027.
  assert.equal(instantAt("2027-04-03", 990), "2027-04-03T05:30:00.000Z");
  assert.equal(instantAt("2027-04-04", 990), "2027-04-04T06:30:00.000Z");
  assert.equal(instantAt("2027-10-02", 990), "2027-10-02T06:30:00.000Z");
  assert.equal(instantAt("2027-10-03", 990), "2027-10-03T05:30:00.000Z");
  assert.equal(
    instantAt("2027-10-03", 150),
    null,
    "half past two never happens that morning",
  );
});

test("times and intervals use one form of words", () => {
  assert.equal(clock(0), "12:00 am");
  assert.equal(clock(720), "12:00 pm");
  assert.equal(
    interval("2026-12-31T05:30:00Z", "2026-12-31T06:00:00Z"),
    "4:30 – 5:00 pm",
  );
  assert.equal(
    interval("2026-12-31T00:45:00Z", "2026-12-31T01:15:00Z"),
    "11:45 am – 12:15 pm",
  );
});

test("calendar dates never drift", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(startOfWeek("2027-01-03"), "2026-12-28");
  assert.equal(monthSpan("2026-12-28", "2027-01-03"), "Dec 2026 – Jan 2027");
  assert.ok(isDate("2028-02-29"));
  assert.ok(!isDate("2027-02-29"));
  assert.ok(!isDate("tomorrow"));
});

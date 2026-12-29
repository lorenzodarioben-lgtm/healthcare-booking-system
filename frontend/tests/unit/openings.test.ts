import assert from "node:assert/strict";
import test from "node:test";
import type { Openings } from "../../src/lib/api.ts";
import {
  around,
  closestEver,
  earliest,
  firstAt,
  nearest,
  offerOf,
} from "../../src/lib/openings.ts";
import { instantAt } from "../../src/lib/time.ts";

const source = (doctorId: number, days: Record<string, number[]>): Openings =>
  ({
    doctorId,
    timeZone: "Australia/Melbourne",
    durationMinutes: 30,
    days: Object.entries(days).map(([date, times]) => ({
      date,
      status: times.length ? "open" : "full",
      slots: times.map((minutes) => ({
        startAt: instantAt(date, minutes)!,
        endAt: instantAt(date, minutes + 30)!,
      })),
    })),
  }) as Openings;

const offer = offerOf([
  source(1, { "2026-12-30": [540, 990], "2026-12-31": [] }),
  source(2, { "2026-12-30": [990], "2026-12-31": [600, 960] }),
]);

test("clinicians share one list, in the order they were given", () => {
  assert.deepEqual(
    offer[0].times.map((time) => [
      time.minutes,
      time.choices.map((choice) => choice.doctorId),
    ]),
    [
      [540, [1]],
      [990, [1, 2]],
    ],
  );
  assert.equal(
    offer[1].status,
    "open",
    "one clinician with room opens the day",
  );
});

test("the preferred time is found where it really is", () => {
  assert.equal(firstAt(offer, 990)?.doctorId, 1);
  assert.equal(firstAt(offer, 990, "2026-12-31"), null);
  assert.equal(earliest(offer, "2026-12-31")?.minutes, 600);
});

test("other times are the closest ones, read in order", () => {
  assert.deepEqual(
    nearest(offer[1], 780, 1).map((choice) => choice.minutes),
    [600],
    "earlier wins a tie",
  );
  assert.deepEqual(
    closestEver(offer, 990, 2).map((choice) => choice.minutes),
    [990, 960],
  );
  assert.deepEqual(nearest(undefined, 990), []);
});

test("beside a person: free near the hour, else the closest there is, else the first", () => {
  const days = offerOf([
    source(1, { "2026-12-30": [540], "2026-12-31": [600, 975] }),
  ]);
  assert.equal(around(days, null)?.minutes, 540);
  assert.equal(around(days, 990)?.minutes, 975);
  assert.equal(around(days, 1200)?.minutes, 975);
  assert.equal(around(offerOf([]), 990), null);
});

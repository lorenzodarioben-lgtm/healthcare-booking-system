import assert from "node:assert/strict";
import test from "node:test";
import type { HoursWindow, Visit } from "../../src/lib/api.ts";
import {
  fitOf,
  gaps,
  hoursProblem,
  lanes,
  readDate,
  runs,
  snap,
  step,
  tideOf,
  type Target,
} from "../../src/staff/desk.ts";

const target = (from: number, doctorId = 1, date = "2026-12-31"): Target => ({
  from,
  to: from + 30,
  doctorId,
  date,
  startAt: "",
  endAt: "",
});

test("overlapping visits share the width and touching ones don’t", () => {
  const item = (id: number, from: number, to: number) => ({
    visit: { id } as Visit,
    span: { from, to },
  });
  const placed = lanes([
    item(1, 540, 570),
    item(2, 555, 585),
    item(3, 585, 615),
  ]);
  assert.deepEqual(
    placed.map(({ visit, lane, lanes: of }) => [visit.id, lane, of]),
    [
      [1, 0, 2],
      [2, 1, 2],
      [3, 0, 1],
    ],
  );
});

test("open paper is what is left between visits", () => {
  assert.deepEqual(gaps([{ from: 540, to: 720 }], [{ from: 570, to: 600 }]), [
    { from: 540, to: 570 },
    { from: 600, to: 720 },
  ]);
  assert.deepEqual(runs([target(540), target(555), target(660)]), [
    { from: 540, to: 585 },
    { from: 660, to: 690 },
  ]);
});

test("a visit only settles on a place the service offered", () => {
  const offered = [target(540), target(600), target(540, 2)];
  assert.equal(snap(offered, 1, "2026-12-31", 547)?.from, 540);
  assert.equal(snap(offered, 1, "2026-12-31", 570), null);
  assert.equal(snap(offered, 3, "2026-12-31", 540), null);
});

test("arrow keys go to the next offered place", () => {
  const offered = [target(540), target(600), target(615, 2)];
  const order = [
    { doctorId: 1, date: "2026-12-31" },
    { doctorId: 2, date: "2026-12-31" },
  ];
  assert.equal(step(offered, offered[0], "ArrowDown", order)?.from, 600);
  assert.equal(step(offered, offered[1], "ArrowRight", order)?.doctorId, 2);
  assert.equal(step(offered, offered[1], "ArrowDown", order), null);
});

test("hours that overlap or run backwards are caught before saving", () => {
  const window = (startTime: string, endTime: string) =>
    ({ dayOfWeek: 1, startTime, endTime }) as HoursWindow;
  assert.equal(
    hoursProblem([window("08:30", "12:30"), window("13:00", "17:00")]),
    null,
  );
  assert.match(
    hoursProblem([window("08:30", "13:15"), window("13:00", "17:00")])!,
    /Monday.*overlap/,
  );
  assert.match(
    hoursProblem([window("12:00", "09:00")])!,
    /finish before they start/,
  );
});

test("dates can be typed the way people say them", () => {
  assert.equal(readDate("tomorrow", "2026-12-31"), "2027-01-01");
  assert.equal(readDate("2027-02-30", "2026-12-31"), null);
  assert.equal(readDate("4 jan", "2026-12-31"), "2027-01-04");
});

test("the glass says what a place runs into, or who it sits beside", () => {
  const open = [{ from: 540, to: 720 }];
  const taken = [
    { name: "Ana Lee", from: 540, to: 570 },
    { name: "Bo Tran", from: 600, to: 630 },
  ];
  const fit = (from: number, to: number) => fitOf({ from, to }, open, taken);
  assert.equal(fit(570, 600).beside, "Fits exactly between Ana and Bo");
  assert.equal(fit(570, 600).problem, null);
  assert.equal(fit(630, 660).beside, "Straight after Bo Tran");
  const hit = fit(585, 615);
  assert.deepEqual(hit.clash, { from: 600, to: 615 });
  assert.match(hit.problem!, /^Overlaps Bo Tran by 15/);
  assert.deepEqual(fit(705, 735), {
    clash: { from: 720, to: 735 },
    problem: "Outside open hours",
    beside: "",
  });
  assert.deepEqual(fit(800, 830).clash, { from: 800, to: 830 });
});

test("the skyline counts everyone once, as busy or as free", () => {
  assert.deepEqual(tideOf([]), []);
  const tide = tideOf([
    {
      name: "A",
      open: [{ from: 540, to: 600 }],
      taken: [{ from: 555, to: 570 }],
    },
    { name: "B", open: [{ from: 570, to: 600 }], taken: [] },
  ]);
  assert.deepEqual(
    tide.map(({ from, busy, free }) => [from, busy.join(), free.join()]),
    [
      [540, "", "A"],
      [555, "A", ""],
      [570, "", "A,B"],
      [585, "", "A,B"],
    ],
  );
});

import assert from "node:assert/strict";
import test from "node:test";
import type { Doctor, Visit } from "../../src/lib/api.ts";
import { instantAt } from "../../src/lib/time.ts";
import type { Target } from "../../src/staff/desk.ts";
import {
  lanesOf,
  nearestPlaces,
  roomIn,
  sentence,
  type Phrase,
} from "../../src/staff/facts.ts";

const DATE = "2026-12-31";
const doctor = (id: number, fullName: string) =>
  ({ id, fullName, specialty: "General Practice", location: "Harbour Clinic" }) as Doctor;
const mei = doctor(1, "Dr Mei Chen");
const sam = doctor(2, "Dr Sam Ellis");
let count = 0;
const visit = (
  doctorId: number,
  patientName: string,
  from: number,
  length = 30,
  status = "Booked",
) => {
  const startAt = instantAt(DATE, from)!;
  return {
    id: (count += 1),
    doctorId,
    patientName,
    status,
    startAt,
    endAt: new Date(Date.parse(startAt) + length * 60_000).toISOString(),
  } as Visit;
};
const open = [{ from: 540, to: 720 }];
const columns = [mei, sam].map((one) => ({ key: String(one.id), doctor: one, date: DATE, open }));
const words = (phrases: Phrase[]) =>
  phrases.map((phrase) => (typeof phrase === "string" ? phrase : phrase.text)).join("");
const spots = (phrases: Phrase[]) =>
  phrases.flatMap((phrase) => (typeof phrase === "string" ? [] : [phrase.spot]));

test("a day ahead: who is first, when it is busiest and where the room is", () => {
  const lanes = lanesOf(columns, [
    visit(1, "Emma Reid", 540),
    visit(2, "Jordan Miles", 555),
    visit(2, "Not Coming", 660, 30, "Cancelled"),
  ]);
  const said = sentence(lanes, "ahead", 0);
  assert.equal(
    words(said),
    "Two visits, starting with Emma Reid at 9:00 am. Busiest at 9:15 am, with two at once. The longest clear stretch is Mei Chen, 9:30 am to 12:00 pm.",
  );
  // Every underlined phrase knows the very minutes it is about.
  assert.deepEqual(
    spots(said).map(({ from, to, doctorId }) => [from, to, doctorId]),
    [
      [540, 570, 1],
      [555, 570, undefined],
      [570, 720, 1],
    ],
  );
  assert.equal(spots(said)[2].free, true);
});

test("today: what is on, what is next, and only room that has not passed", () => {
  const lanes = lanesOf(columns, [
    visit(1, "Emma Reid", 540),
    visit(1, "Tom Whitlock", 600),
    visit(2, "Alex Morgan", 660),
  ]);
  const said = sentence(lanes, "today", 550);
  assert.match(words(said), /^One visit is on now\. Next is Tom Whitlock at 10:00 am, for Mei Chen, with 1 more after\./);
  assert.match(words(said), /longest clear stretch left is Sam Ellis, 9:15 am to 11:00 am\.$/);
  assert.match(words(sentence(lanes, "today", 715)), /Nobody else is due today\. There is no room left\.$/);
});

test("days with nothing in them say so, and a day that has passed offers no room", () => {
  const nobody = lanesOf(columns.map((column) => ({ ...column, open: [] })), []);
  assert.equal(words(sentence(nobody, "ahead", 0)), "Nobody is in, and nothing is booked.");
  const empty = lanesOf(columns, []);
  assert.match(words(sentence(empty, "ahead", 0)), /^Nothing is booked yet\. The longest clear stretch/);
  const past = sentence(lanesOf(columns, [visit(1, "Emma Reid", 540)]), "past", 0);
  assert.equal(words(past), "One visit was in the book. This day has passed.");
  assert.deepEqual(spots(past), []);
});

test("room is what is left of the open hours, long enough and not yet gone", () => {
  const [lane] = lanesOf(columns, [visit(1, "Emma Reid", 600), visit(1, "Away", 660, 60, "Cancelled")]);
  assert.deepEqual(roomIn(lane, 45), [{ from: 540, to: 600 }, { from: 630, to: 720 }]);
  assert.deepEqual(roomIn(lane, 45, 570), [{ from: 630, to: 720 }]);
  assert.deepEqual(roomIn(lane, 120), []);
});

test("the nearest places are near in time, first with the same person, and not all alike", () => {
  const target = (from: number, doctorId = 1, date = DATE): Target => ({
    from, to: from + 30, doctorId, date, startAt: "", endAt: "",
  });
  const near = nearestPlaces(
    [target(540), target(555), target(570), target(645), target(600, 2), target(600, 1, "2027-01-01")],
    { doctorId: 1, date: DATE, from: 600 },
    3,
  );
  assert.deepEqual(near.map(({ from, doctorId }) => [from, doctorId]), [[570, 1], [645, 1], [600, 2]]);
});

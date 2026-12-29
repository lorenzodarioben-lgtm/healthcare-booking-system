const assert = require("node:assert/strict");
const test = require("node:test");
const { addDays, fitsPublishedHours, freeSlotsOn, instantsFor, isSupportedDate, parseLocalDate, visitProblem, wallClock, weekdayOf } = require("../src/domain/clinic-time");
const { seedDoctors, demoVisitsOn } = require("../src/data/seed");

const zone = "Australia/Melbourne";
const labels = (day) => day.slots.map((slot) => { const { minutes } = wallClock(slot.startAt, zone); return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`; });
const thursday = [{ dayOfWeek: 4, startTime: "13:00", endTime: "17:00" }];
const at = (date, time) => new Date(instantsFor(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), zone)[0]).toISOString();
const base = { windows: thursday, timeZone: zone, durationMinutes: 30, now: Date.parse("2027-01-01T00:00:00Z") };

test("a 1 to 5 pm window offers fifteen half-hour starts, the last at 4:30 pm", () => {
  const day = freeSlotsOn("2027-03-18", base);
  assert.equal(day.slots.length, 15);
  assert.equal(labels(day)[0], "13:00");
  assert.equal(labels(day).at(-1), "16:30");
  assert.equal(day.slots.at(-1).startAt, "2027-03-18T05:30:00.000Z");
  assert.equal(day.slots.at(-1).endAt, "2027-03-18T06:00:00.000Z");
});

test("an occupied half hour removes only the starts that would overlap it", () => {
  const day = freeSlotsOn("2027-03-18", { ...base, busy: [{ startAt: at("2027-03-18", "14:00"), endAt: at("2027-03-18", "14:30") }] });
  const found = labels(day);
  for (const gone of ["13:45", "14:00", "14:15"]) assert.ok(!found.includes(gone), gone);
  for (const kept of ["13:30", "14:30"]) assert.ok(found.includes(kept), kept);
  assert.equal(found.length, 12);
});

test("a day without hours is unpublished, and past starts are never offered", () => {
  assert.deepEqual(freeSlotsOn("2027-03-19", base), { date: "2027-03-19", status: "closed", slots: [] });
  const midway = freeSlotsOn("2027-03-18", { ...base, now: Date.parse(at("2027-03-18", "15:00")) });
  assert.equal(labels(midway)[0], "15:15");
});

test("longer visits must finish inside the window and split windows stay separate", () => {
  assert.equal(labels(freeSlotsOn("2027-03-18", { ...base, durationMinutes: 120 })).at(-1), "15:00");
  const split = [{ dayOfWeek: 4, startTime: "09:00", endTime: "10:00" }, { dayOfWeek: 4, startTime: "10:15", endTime: "11:00" }];
  assert.deepEqual(labels(freeSlotsOn("2027-03-18", { ...base, windows: split, durationMinutes: 60 })), ["9:00"]);
});

test("the same wall time maps to a different instant on each side of daylight saving", () => {
  assert.equal(at("2027-04-03", "09:00"), "2027-04-02T22:00:00.000Z");
  assert.equal(at("2027-04-05", "09:00"), "2027-04-04T23:00:00.000Z");
  assert.equal(at("2027-10-04", "09:00"), "2027-10-03T22:00:00.000Z");
});

test("a repeated hour is offered once and a missing hour is not offered at all", () => {
  // Clocks go back at 3 am on Sunday 4 April 2027, and forward at 2 am on 3 October.
  assert.equal(instantsFor("2027-04-04", 150, zone).length, 2);
  assert.equal(instantsFor("2027-10-03", 150, zone).length, 0);
  const windows = [{ dayOfWeek: 0, startTime: "01:00", endTime: "05:00" }];
  const autumn = labels(freeSlotsOn("2027-04-04", { ...base, windows }));
  assert.equal(new Set(autumn).size, autumn.length);
  assert.equal(autumn.filter((label) => label === "2:30").length, 1);
  const spring = labels(freeSlotsOn("2027-10-03", { ...base, windows }));
  assert.ok(!spring.some((label) => label.startsWith("2:")));
  assert.ok(spring.includes("3:00"));
});

test("a clinic day that begins on the previous UTC day is matched by its local weekday", () => {
  const monday = [{ dayOfWeek: 1, startTime: "08:30", endTime: "09:30" }];
  const start = at("2027-03-22", "08:30");
  assert.equal(new Date(start).getUTCDay(), 0);
  assert.ok(fitsPublishedHours(start, at("2027-03-22", "09:00"), monday, zone));
  assert.ok(!fitsPublishedHours(start, at("2027-03-22", "09:00"), monday, "UTC"));
});

test("every offered start passes the write rule, and near misses do not", () => {
  for (const date of ["2027-03-18", "2027-04-01", "2027-10-07"]) {
    for (const slot of freeSlotsOn(date, base).slots) assert.ok(fitsPublishedHours(slot.startAt, slot.endAt, thursday, zone));
  }
  assert.ok(!fitsPublishedHours(at("2027-03-18", "16:45"), at("2027-03-18", "17:15"), thursday, zone));
  assert.ok(!fitsPublishedHours("2027-03-18T05:07:00Z", "2027-03-18T05:37:00Z", thursday, zone));
});

test("local dates reject impossible days and step across years", () => {
  assert.equal(parseLocalDate("2027-02-29"), null);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(weekdayOf("2027-03-24"), 3);
  assert.equal(weekdayOf("2027-04-10"), 6);
});

test("demo visits never take Dr Chen's 4:30 pm and are stable between runs", () => {
  assert.ok(seedDoctors.some((doctor) => doctor.key === "mei-chen"));
  for (let index = 0; index < 60; index += 1) {
    const date = addDays("2027-03-01", index);
    const visits = demoVisitsOn(date, "mei-chen");
    assert.deepEqual(visits, demoVisitsOn(date, "mei-chen"));
    for (const { time, minutes } of visits) assert.ok(Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + minutes <= 990);
  }
});

test("one 9 to 11 window with a 9:45 visit leaves exactly four half-hour starts", () => {
  const windows = [{ dayOfWeek: 4, startTime: "09:00", endTime: "11:00" }];
  const busy = [{ startAt: at("2027-03-18", "09:45"), endAt: at("2027-03-18", "10:15") }];
  assert.deepEqual(labels(freeSlotsOn("2027-03-18", { ...base, windows, busy })), ["9:00", "9:15", "10:15", "10:30"]);
});

test("a visit is judged on exact instants, whole durations and a single window", () => {
  const windows = [{ dayOfWeek: 4, startTime: "09:00", endTime: "12:00" }, { dayOfWeek: 4, startTime: "12:15", endTime: "17:00" }];
  const problem = (start, end, now = base.now) => visitProblem({ startAt: start, endAt: end, windows, timeZone: zone, now });
  const start = at("2027-03-18", "09:00");
  const plus = (minutes, extra = 0) => new Date(Date.parse(start) + minutes * 60000 + extra).toISOString();
  assert.equal(problem(start, plus(15)), null);
  assert.equal(problem(start, plus(120)), null);
  for (const end of [plus(0), plus(-15), plus(20), plus(135), plus(15, 1000)]) assert.equal(problem(start, end), "duration", end);
  assert.equal(problem(plus(0, 30000), plus(15, 30000)), "cadence");
  assert.equal(problem(plus(0, 1), plus(15, 1)), "cadence");
  assert.equal(problem(plus(7), plus(22)), "cadence");
  assert.equal(problem(start, plus(15), Date.parse(start)), "not_future");
  // Crosses the 12:00 to 12:15 break, then midnight.
  assert.equal(problem(plus(165), plus(195)), "outside_hours");
  assert.equal(problem(at("2027-03-18", "23:45"), at("2027-03-19", "00:15")), "outside_hours");
});

test("a leap day is a real clinic day and a year without one rejects it", () => {
  assert.equal(isSupportedDate("2028-02-29"), true);
  assert.equal(isSupportedDate("2027-02-29"), false);
  const day = freeSlotsOn("2028-02-29", { ...base, windows: [{ dayOfWeek: 2, startTime: "09:00", endTime: "10:00" }] });
  assert.deepEqual(labels(day), ["9:00", "9:15", "9:30"]);
});

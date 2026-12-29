// The one conversion path between a clinic's wall clock and stored instants.
//
//   local date  "2027-03-18"  a calendar day at the clinic, never a Date
//   wall time   990           minutes after midnight on the clinic's clock
//   instant     a Date or ISO string with an offset, unambiguous everywhere
//
// Weekly windows are wall times in the clinician's schedule zone. Appointments are
// instants. Nothing here subtracts a fixed offset: every offset is looked up for the
// day in question, so daylight saving is handled by the IANA database.
//
// Daylight-saving policy:
//   - a wall time that does not exist (clocks go forward) is never offered; a window
//     that begins inside the gap begins at the first instant after it
//   - a wall time that happens twice (clocks go back) is offered once, at its first
//     occurrence, so two different visits can never share one printed time

const MINUTE = 60000;
const LEGACY_TIME_ZONE = "UTC";
const CLINIC_TIME_ZONE = "Australia/Melbourne";
const SLOT_CADENCE_MINUTES = 15;
const MIN_VISIT_MINUTES = 15;
const MAX_VISIT_MINUTES = 120;
// Outside this range a date is a mistake, and arithmetic near year 9999 stops being
// representable as a four-digit ISO date.
const EARLIEST_YEAR = 1900;
const LATEST_YEAR = 2199;

const formatters = new Map();
function formatterFor(timeZone) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

function isTimeZone(value) {
  // Runtimes also accept bare offsets such as "+10:00", which have no daylight saving.
  if (typeof value !== "string" || !/^[A-Za-z]/.test(value)) return false;
  try { formatterFor(value); return true; } catch { return false; }
}

function wallClock(instant, timeZone) {
  const parts = Object.fromEntries(formatterFor(timeZone).formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function parseLocalDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(utc).toISOString().slice(0, 10) === date ? utc : null;
}

function isSupportedDate(date) {
  const year = Number(String(date).slice(0, 4));
  return parseLocalDate(date) !== null && year >= EARLIEST_YEAR && year <= LATEST_YEAR;
}

function isSupportedInstant(value) {
  const year = new Date(value).getUTCFullYear();
  return year >= EARLIEST_YEAR && year <= LATEST_YEAR;
}

function addDays(date, days) {
  return new Date(parseLocalDate(date) + days * 86400000).toISOString().slice(0, 10);
}

function weekdayOf(date) {
  return new Date(parseLocalDate(date)).getUTCDay();
}

function daysBetween(from, to) {
  return Math.round((parseLocalDate(to) - parseLocalDate(from)) / 86400000);
}

function offsetAt(instant, timeZone) {
  const wall = wallClock(instant, timeZone);
  return Math.round((parseLocalDate(wall.date) + wall.minutes * MINUTE - Math.floor(instant / MINUTE) * MINUTE) / MINUTE);
}

// Every instant at which the clinic's clock shows this date and time: none in a
// forward gap, two in a repeated hour, otherwise exactly one.
function instantsFor(date, minutes, timeZone) {
  const local = parseLocalDate(date) + minutes * MINUTE;
  const offsets = new Set([offsetAt(local - 86400000, timeZone), offsetAt(local + 86400000, timeZone)]);
  return [...offsets]
    .map((offset) => local - offset * MINUTE)
    .filter((instant) => { const wall = wallClock(instant, timeZone); return parseLocalDate(wall.date) + wall.minutes * MINUTE === local; })
    .sort((left, right) => left - right);
}

function boundaryInstant(date, minutes, timeZone) {
  for (let probe = minutes; probe <= minutes + 180; probe += SLOT_CADENCE_MINUTES) {
    const [first] = instantsFor(date, probe, timeZone);
    if (first !== undefined) return first;
  }
  return null;
}

function minutesOf(time) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

// Published windows for one clinic day, as instants.
function windowsOn(date, windows, timeZone) {
  const weekday = weekdayOf(date);
  return windows
    .filter((window) => window.dayOfWeek === weekday)
    .map((window) => ({ start: boundaryInstant(date, minutesOf(window.startTime), timeZone), end: boundaryInstant(date, minutesOf(window.endTime), timeZone) }))
    .filter((window) => window.start !== null && window.end !== null && window.start < window.end)
    .sort((left, right) => left.start - right.start);
}

function isFirstOccurrence(instant, timeZone) {
  const wall = wallClock(instant, timeZone);
  return instantsFor(wall.date, wall.minutes, timeZone)[0] === instant;
}

// The rule both the free-slot query and the booking write apply. A visit fits when it
// starts on a quarter hour of the clinic's clock and lies wholly inside one window.
function startsOnCadence(instant, timeZone) {
  return instant % MINUTE === 0 && wallClock(instant, timeZone).minutes % SLOT_CADENCE_MINUTES === 0;
}

function fitsPublishedHours(startAt, endAt, windows, timeZone) {
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  if (!startsOnCadence(start, timeZone) || !isFirstOccurrence(start, timeZone)) return false;
  return windowsOn(wallClock(start, timeZone).date, windows, timeZone).some((window) => window.start <= start && end <= window.end);
}

// Why a proposed visit breaks the rules, or null when it does not. Both the friendly
// check and the one made under the clinician's lock use this, with the same clock.
function visitProblem({ startAt, endAt, windows, timeZone, now }) {
  const start = new Date(startAt).getTime();
  const minutes = (new Date(endAt).getTime() - start) / MINUTE;
  if (!(start > now)) return "not_future";
  if (!(minutes >= MIN_VISIT_MINUTES && minutes <= MAX_VISIT_MINUTES && minutes % SLOT_CADENCE_MINUTES === 0)) return "duration";
  if (windows === undefined) return null;
  if (!startsOnCadence(start, timeZone)) return "cadence";
  return fitsPublishedHours(startAt, endAt, windows, timeZone) ? null : "outside_hours";
}

// Free starts for one clinic day. busy holds half-open [startAt, endAt) intervals, so
// a visit may begin the moment another ends.
function freeSlotsOn(date, { windows, busy = [], timeZone, durationMinutes, now = Date.now() }) {
  const length = durationMinutes * MINUTE;
  const taken = busy.map((interval) => ({ start: new Date(interval.startAt).getTime(), end: new Date(interval.endAt).getTime() }));
  const starts = new Set();
  let upcoming = 0;
  let elapsed = 0;
  const open = windowsOn(date, windows, timeZone);
  for (const window of open) {
    for (let start = window.start; start + length <= window.end; start += SLOT_CADENCE_MINUTES * MINUTE) {
      if (!isFirstOccurrence(start, timeZone)) continue;
      if (start <= now) { elapsed += 1; continue; }
      upcoming += 1;
      if (taken.some((interval) => interval.start < start + length && interval.end > start)) continue;
      starts.add(start);
    }
  }
  const slots = [...starts].sort((left, right) => left - right).map((start) => ({ startAt: new Date(start).toISOString(), endAt: new Date(start + length).toISOString() }));
  // "past" means every start that day has gone by; "full" means none is free, including
  // when no window that day is long enough for a visit of this length.
  const status = slots.length ? "open" : !open.length ? "closed" : elapsed && !upcoming ? "past" : "full";
  return { date, status, slots };
}

module.exports = { CLINIC_TIME_ZONE, LEGACY_TIME_ZONE, MAX_VISIT_MINUTES, MIN_VISIT_MINUTES, SLOT_CADENCE_MINUTES, addDays, daysBetween, fitsPublishedHours, freeSlotsOn, instantsFor, isSupportedDate, isSupportedInstant, isTimeZone, parseLocalDate, startsOnCadence, visitProblem, wallClock, weekdayOf, windowsOn };

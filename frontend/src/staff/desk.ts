// The geometry of a day on paper: where things sit, what is free, what a drag means.
// Pure rules, in clinic minutes. No requests and no DOM.
import type { Doctor, HoursWindow, Openings, Visit } from "../lib/api.ts";
import {
  addDays,
  CLINIC_ZONE,
  daysBetween,
  isDate,
  wall,
  weekday,
} from "../lib/time.ts";

export const SCALE = 1.6; // pixels per minute, so a quarter hour is a 24 px target
export interface Span {
  from: number;
  to: number;
}
export interface Placed {
  visit: Visit;
  span: Span;
  lane: number;
  lanes: number;
}
/** One heading and the day of paper under it. */
export interface Column {
  key: string;
  doctor: Doctor;
  date: string;
  open: Span[];
}

export const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const timeText = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export const zoneOf = (doctor: Doctor | null | undefined) =>
  doctor?.timeZone ?? CLINIC_ZONE;

export function spanOf(
  visit: { startAt?: string | null; endAt?: string | null; date: string },
  zone = CLINIC_ZONE,
): Span & { date: string } {
  const start = wall(visit.startAt ?? visit.date, zone);
  const length =
    visit.startAt && visit.endAt
      ? (Date.parse(visit.endAt) - Date.parse(visit.startAt)) / 60_000
      : 30;
  return { date: start.date, from: start.minutes, to: start.minutes + length };
}

export const openOn = (
  hours: HoursWindow[] | undefined,
  date: string,
): Span[] =>
  (hours ?? [])
    .filter((item) => item.dayOfWeek === weekday(date))
    .map((item) => ({
      from: minutesOf(item.startTime),
      to: minutesOf(item.endTime),
    }))
    .sort((a, b) => a.from - b.from);

/** Visits that overlap stand side by side. Everyone else keeps the full width. */
export function lanes(items: { visit: Visit; span: Span }[]): Placed[] {
  const sorted = items.toSorted(
    (a, b) =>
      a.span.from - b.span.from ||
      b.span.to - a.span.to ||
      a.visit.id - b.visit.id,
  );
  const out: Placed[] = [];
  let group: Placed[] = [];
  let ends: number[] = [];
  let reach = -1;
  const close = () => {
    group.forEach((item) => (item.lanes = ends.length));
    out.push(...group);
    group = [];
    ends = [];
  };
  for (const { visit, span } of sorted) {
    if (group.length && span.from >= reach) close();
    let lane = ends.findIndex((end) => end <= span.from);
    if (lane < 0) lane = ends.push(span.to) - 1;
    else ends[lane] = span.to;
    group.push({ visit, span, lane, lanes: 1 });
    reach = group.length === 1 ? span.to : Math.max(reach, span.to);
  }
  close();
  return out;
}

/** What is left of the open hours once the active visits are taken out. */
export function gaps(open: Span[], taken: Span[], least = 15): Span[] {
  const busy = taken.toSorted((a, b) => a.from - b.from);
  const out: Span[] = [];
  for (const window of open) {
    let at = window.from;
    for (const item of busy) {
      if (item.to <= at || item.from >= window.to) continue;
      if (item.from - at >= least) out.push({ from: at, to: item.from });
      at = Math.max(at, item.to);
    }
    if (window.to - at >= least) out.push({ from: at, to: window.to });
  }
  return out;
}

export function rangeOf(columns: Column[], spans: Span[]): Span {
  const all = [...columns.flatMap((column) => column.open), ...spans];
  const from = Math.min(8 * 60, ...all.map((span) => span.from));
  const to = Math.max(18 * 60, ...all.map((span) => span.to));
  return { from: Math.floor(from / 60) * 60, to: Math.ceil(to / 60) * 60 };
}

export interface Target extends Span {
  startAt: string;
  endAt: string;
  doctorId: number;
  date: string;
}
/** Every place the service says this visit could go. */
export function targetsOf(openings: Openings[]): Target[] {
  return openings.flatMap((item) =>
    item.days.flatMap((day) =>
      day.slots.map((slot) => {
        const { date, minutes } = wall(slot.startAt, item.timeZone);
        return {
          ...slot,
          doctorId: item.doctorId,
          date,
          from: minutes,
          to: minutes + item.durationMinutes,
        };
      }),
    ),
  );
}
/** Overlapping destinations read as one dashed stretch of paper. */
export function runs(targets: Span[]): Span[] {
  const out: Span[] = [];
  for (const { from, to } of targets.toSorted((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else out.push({ from, to });
  }
  return out;
}
/** The destination under a dragged visit: the closest start, and only if it is close. */
export function snap(
  targets: Target[],
  doctorId: number,
  date: string,
  start: number,
  reach = 12,
): Target | null {
  let best: Target | null = null;
  for (const target of targets)
    if (
      target.date === date &&
      target.doctorId === doctorId &&
      Math.abs(target.from - start) <= reach &&
      (!best || Math.abs(target.from - start) < Math.abs(best.from - start))
    )
      best = target;
  return best;
}
/** The next destination for an arrow key. Left and right look across at the same height. */
export function step(
  targets: Target[],
  from: Target | { doctorId: number; date: string; from: number },
  key: string,
  order: { doctorId: number; date: string }[],
): Target | null {
  const here = order.findIndex(
    (column) => column.date === from.date && column.doctorId === from.doctorId,
  );
  const inside = (index: number) => {
    const column = order[index];
    return column
      ? targets
          .filter(
            (target) =>
              target.date === column.date &&
              target.doctorId === column.doctorId,
          )
          .sort((a, b) => a.from - b.from)
      : [];
  };
  if (key === "ArrowDown")
    return inside(here).find((target) => target.from > from.from) ?? null;
  if (key === "ArrowUp")
    return inside(here).findLast((target) => target.from < from.from) ?? null;
  const by = key === "ArrowRight" ? 1 : -1;
  for (let index = here + by; index >= 0 && index < order.length; index += by) {
    const found = inside(index).sort(
      (a, b) => Math.abs(a.from - from.from) - Math.abs(b.from - from.from),
    )[0];
    if (found) return found;
  }
  return null;
}

/** How a place meets what is around it: what it runs into, or who it sits beside. */
export function fitOf(
  place: Span,
  open: Span[],
  taken: (Span & { name: string })[],
): { clash: Span | null; problem: string | null; beside: string } {
  const hit = taken
    .filter((item) => item.from < place.to && item.to > place.from)
    .sort((a, b) => a.from - b.from)[0];
  if (hit) {
    const clash = {
      from: Math.max(hit.from, place.from),
      to: Math.min(hit.to, place.to),
    };
    return {
      clash,
      problem: `Overlaps ${hit.name} by ${lengthText(Math.max(1, Math.round(clash.to - clash.from)))}`,
      beside: "",
    };
  }
  if (!open.some((item) => item.from <= place.from && item.to >= place.to)) {
    const inside = open.find(
      (item) => item.from < place.to && item.to > place.from,
    );
    const clash = !inside
      ? place
      : inside.from > place.from
        ? { from: place.from, to: inside.from }
        : { from: inside.to, to: place.to };
    return { clash, problem: "Outside open hours", beside: "" };
  }
  const before = taken
    .filter((item) => item.to <= place.from)
    .sort((a, b) => b.to - a.to)[0];
  const after = taken
    .filter((item) => item.from >= place.to)
    .sort((a, b) => a.from - b.from)[0];
  const gapBefore = before ? place.from - before.to : Infinity;
  const gapAfter = after ? after.from - place.to : Infinity;
  const beside =
    !gapBefore && !gapAfter
      ? `Fits exactly between ${before.name.split(" ")[0]} and ${after.name.split(" ")[0]}`
      : !gapBefore
        ? `Straight after ${before.name}`
        : !gapAfter
          ? `Straight before ${after.name}`
          : gapAfter <= 60
            ? `${lengthText(gapAfter)} before ${after.name}`
            : gapBefore <= 60
              ? `${lengthText(gapBefore)} after ${before.name}`
              : "Clear on both sides";
  return { clash: null, problem: null, beside };
}

export interface Tide {
  from: number;
  busy: string[];
  free: string[];
}
/** Quarter hour by quarter hour: who is with someone, and who is in and free. */
export function tideOf(
  people: { name: string; open: Span[]; taken: Span[] }[],
): Tide[] {
  const all = people.flatMap((person) => [...person.open, ...person.taken]);
  if (!all.length) return [];
  const from = Math.floor(Math.min(...all.map((span) => span.from)) / 60) * 60;
  const to = Math.ceil(Math.max(...all.map((span) => span.to)) / 60) * 60;
  const out: Tide[] = [];
  for (let at = from; at < to; at += 15) {
    const over = (span: Span) => span.from < at + 15 && span.to > at;
    const busy = people.filter((person) => person.taken.some(over));
    out.push({
      from: at,
      busy: busy.map((person) => person.name),
      free: people
        .filter(
          (person) =>
            !busy.includes(person) &&
            person.open.some((span) => span.from <= at && span.to >= at + 15),
        )
        .map((person) => person.name),
    });
  }
  return out;
}

export const lengthText = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} h`, rest && `${rest} min`]
    .filter(Boolean)
    .join(" ");
};

/** The differences a person needs to see before deciding again. */
export function changesBetween(
  before: Visit,
  after: Visit,
  doctors: Doctor[],
): string[] {
  const zone = zoneOf(doctors.find((doctor) => doctor.id === after.doctorId));
  const out: string[] = [];
  const a = spanOf(before, zone);
  const b = spanOf(after, zone);
  if (before.startAt !== after.startAt || before.endAt !== after.endAt)
    out.push(a.date === b.date ? "time" : "day and time");
  if (before.doctorId !== after.doctorId) out.push("clinician");
  if (before.status !== after.status) out.push("status");
  if (before.notes !== after.notes) out.push("note");
  return out;
}
/** Hours that cannot be saved, in words, or null. The service applies the same rules. */
export function hoursProblem(windows: HoursWindow[]): string | null {
  const days = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ];
  for (let day = 0; day < 7; day += 1) {
    const mine = windows
      .filter((item) => item.dayOfWeek === day)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (const [index, item] of mine.entries()) {
      if (minutesOf(item.endTime) <= minutesOf(item.startTime))
        return `${days[day]} has hours that finish before they start.`;
      if (
        index &&
        minutesOf(item.startTime) < minutesOf(mine[index - 1].endTime)
      )
        return `${days[day]} has hours that overlap.`;
    }
  }
  return null;
}

/** "tomorrow", "fri", "31 dec", "5/1" or a full date, read from where today is. */
export function readDate(text: string, today: string): string | null {
  const said = text.trim().toLowerCase().replace(/[,.]/g, "");
  if (said.length < 2) return null;
  const near: Record<string, number> = { today: 0, tomorrow: 1, yesterday: -1 };
  for (const [word, days] of Object.entries(near))
    if (said.length > 2 && word.startsWith(said)) return addDays(today, days);
  if (/^\d{4}-/.test(said)) return isDate(said) ? said : null;
  const names = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
  ];
  const day =
    said.length > 2 ? names.findIndex((name) => name.startsWith(said)) : -1;
  if (day >= 0) return addDays(today, (day - weekday(today) + 7) % 7);
  const months = [
    "jan",
    "feb",
    "mar",
    "apr",
    "may",
    "jun",
    "jul",
    "aug",
    "sep",
    "oct",
    "nov",
    "dec",
  ];
  const match =
    /^(?:[a-z]+ )?(\d{1,2})(?:st|nd|rd|th)?(?: ([a-z]{3,})|\/(\d{1,2}))(?:[ /](\d{4}))?$/.exec(
      said,
    );
  if (!match) return null;
  const month = match[2]
    ? months.indexOf(match[2].slice(0, 3)) + 1
    : Number(match[3]);
  const make = (year: number) =>
    `${year}-${String(month).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  if (match[4])
    return isDate(make(Number(match[4]))) ? make(Number(match[4])) : null;
  // Without a year it means the closest one, looking mostly ahead.
  const guess = make(Number(today.slice(0, 4)));
  if (!isDate(guess)) return null;
  return daysBetween(guess, today) > 60
    ? make(Number(today.slice(0, 4)) + 1)
    : guess;
}

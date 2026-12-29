// Pure rules for choosing a time. No requests, no clock, no DOM.
import type { DayStatus, Openings, Slot } from "./api.ts";
import { addDays, wall } from "./time.ts";

export interface Choice extends Slot {
  doctorId: number;
  minutes: number; // clinic-local start, minutes after midnight
}
export interface DayOffer {
  date: string;
  status: DayStatus;
  times: { minutes: number; choices: Choice[] }[];
}

const RANK: Record<DayStatus, number> = {
  open: 3,
  full: 2,
  past: 1,
  closed: 0,
};

/** One day by day view over one or several clinicians, in the order they were given. */
export function offerOf(sources: Openings[]): DayOffer[] {
  const days = new Map<string, DayOffer>();
  for (const source of sources)
    for (const day of source.days) {
      const found: DayOffer = days.get(day.date) ?? {
        date: day.date,
        status: day.status,
        times: [],
      };
      if (RANK[day.status] > RANK[found.status]) found.status = day.status;
      for (const slot of day.slots) {
        const { minutes } = wall(slot.startAt, source.timeZone);
        const choice = { ...slot, doctorId: source.doctorId, minutes };
        const time = found.times.find((item) => item.minutes === minutes);
        if (time) time.choices.push(choice);
        else found.times.push({ minutes, choices: [choice] });
      }
      days.set(day.date, found);
    }
  const list = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const day of list) day.times.sort((a, b) => a.minutes - b.minutes);
  return list;
}

export const earliest = (days: DayOffer[], from = ""): Choice | null =>
  days.find((day) => day.date >= from && day.times.length)?.times[0]
    .choices[0] ?? null;

/** The first day on or after `from` on which the preferred time itself can be booked. */
export function firstAt(
  days: DayOffer[],
  minutes: number,
  from = "",
): Choice | null {
  for (const day of days) {
    if (day.date < from) continue;
    const time = day.times.find((item) => item.minutes === minutes);
    if (time) return time.choices[0];
  }
  return null;
}

/** The closest open times on one day. Earlier wins a tie, and the result reads in order. */
export function nearest(
  day: DayOffer | undefined,
  minutes: number,
  count = 3,
): Choice[] {
  return (day?.times ?? [])
    .toSorted(
      (a, b) =>
        Math.abs(a.minutes - minutes) - Math.abs(b.minutes - minutes) ||
        a.minutes - b.minutes,
    )
    .slice(0, count)
    .map((time) => time.choices[0])
    .sort((a, b) => a.minutes - b.minutes);
}

/** The closest open time to a preference in a whole range, for when it never occurs. */
export function closestEver(
  days: DayOffer[],
  minutes: number,
  count = 3,
): Choice[] {
  return days
    .flatMap((day) => nearest(day, minutes, 1))
    .sort(
      (a, b) =>
        Math.abs(a.minutes - minutes) - Math.abs(b.minutes - minutes) ||
        a.startAt.localeCompare(b.startAt),
    )
    .slice(0, count)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
}

/**
 * What to show beside a person for a preferred hour: the first day they are free within
 * half an hour of it, or else their closest time in the range. No preference, first free.
 */
export function around(
  days: DayOffer[],
  minutes: number | null,
): Choice | null {
  if (minutes === null) return earliest(days);
  for (const day of days) {
    const [found] = nearest(day, minutes, 1);
    if (found && Math.abs(found.minutes - minutes) <= 30) return found;
  }
  return closestEver(days, minutes, 1)[0] ?? null;
}

export const partsOfDay = [
  { name: "Morning", from: 0, to: 720 },
  { name: "Afternoon", from: 720, to: 1020 },
  { name: "Evening", from: 1020, to: 1440 },
] as const;

export const weekOf = (monday: string) =>
  Array.from({ length: 7 }, (_, index) => addDays(monday, index));

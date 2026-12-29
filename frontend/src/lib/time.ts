// Clinic time. Every instant from the service is UTC and every label is shown on the
// clinician's own clock, whatever zone the browser is in.

export const CLINIC_ZONE = "Australia/Melbourne";
const DAY = 86_400_000;

const cache = new Map<string, Intl.DateTimeFormat>();
function format(zone: string, options: Intl.DateTimeFormatOptions) {
  const key = zone + JSON.stringify(options);
  let found = cache.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat("en-AU", { timeZone: zone, ...options });
    cache.set(key, found);
  }
  return found;
}

export interface Wall {
  date: string; // YYYY-MM-DD at the clinic
  minutes: number; // since clinic midnight
}

export function wall(instant: string | number, zone = CLINIC_ZONE): Wall {
  const parts: Record<string, string> = {};
  for (const part of format(zone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant)))
    parts[part.type] = part.value;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** "4:30 pm". The same words everywhere the half-hour appears. */
export function clock(minutes: number) {
  const { digits, half } = clockParts(minutes);
  return `${digits} ${half}`;
}
export function clockParts(minutes: number) {
  const whole = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(whole / 60);
  return {
    digits: `${hour % 12 || 12}:${String(whole % 60).padStart(2, "0")}`,
    half: hour < 12 ? "am" : "pm",
  };
}
export const timeOf = (instant: string, zone = CLINIC_ZONE) =>
  clock(wall(instant, zone).minutes);

/** "4:30 – 5:00 pm", keeping both halves of the day when they differ. */
export const interval = (startAt: string, endAt: string, zone = CLINIC_ZONE) =>
  span(wall(startAt, zone).minutes, wall(endAt, zone).minutes);
export function span(start: number, end: number) {
  const from = clockParts(start);
  const to = clockParts(end);
  return from.half === to.half
    ? `${from.digits} – ${to.digits} ${to.half}`
    : `${from.digits} ${from.half} – ${to.digits} ${to.half}`;
}

// Calendar dates are handled as plain dates at UTC noon, so no offset can move them.
const noon = (date: string) => Date.parse(`${date}T12:00:00Z`);
export const addDays = (date: string, days: number) =>
  new Date(noon(date) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((noon(to) - noon(from)) / DAY);
export const weekday = (date: string) => new Date(noon(date)).getUTCDay();
export const startOfWeek = (date: string) =>
  addDays(date, -((weekday(date) + 6) % 7));
export const isDate = (value: string | null | undefined): value is string =>
  Boolean(
    value &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(noon(value)) &&
      new Date(noon(value)).toISOString().startsWith(value),
  );

const plain = (date: string, options: Intl.DateTimeFormatOptions) =>
  format("UTC", options).format(noon(date));
export const dayName = (date: string) => plain(date, { weekday: "long" });
export const dayShort = (date: string) => plain(date, { weekday: "short" });
export const dayNumber = (date: string) => plain(date, { day: "numeric" });
export const monthName = (date: string) => plain(date, { month: "long" });
export const year = (date: string) => date.slice(0, 4);
/** "Thursday 31 December" */
export const longDate = (date: string) =>
  `${dayName(date)} ${dayNumber(date)} ${monthName(date)}`;
/** "Thu 31 Dec" */
export const shortDate = (date: string) =>
  `${dayShort(date)} ${dayNumber(date)} ${plain(date, { month: "short" })}`;
/** "December 2026", or "Dec 2026 – Jan 2027" for a week that crosses over. */
export function monthSpan(from: string, to: string) {
  if (from.slice(0, 7) === to.slice(0, 7))
    return `${monthName(from)} ${year(from)}`;
  const short = (date: string) => plain(date, { month: "short" });
  return year(from) === year(to)
    ? `${short(from)} – ${short(to)} ${year(to)}`
    : `${short(from)} ${year(from)} – ${short(to)} ${year(to)}`;
}

export const minutesLong = (startAt: string, endAt: string) =>
  Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60_000);

/** The instant at which a clinic clock shows a time, or null when it never does. */
export function instantAt(date: string, minutes: number, zone = CLINIC_ZONE) {
  const guess = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  for (const hours of [
    11, 10, 0, -14, -12, -10, -8, -5, -3, 1, 2, 3, 5, 8, 9, 12, 13,
  ]) {
    const candidate = guess - hours * 3_600_000;
    const shown = wall(candidate, zone);
    if (shown.date === date && shown.minutes === minutes)
      return new Date(candidate).toISOString();
  }
  return null;
}

/**
 * How the clinic's clock is named to people: "Clinic time", and its distance from UTC on
 * the day in question, because that is what someone reading from elsewhere needs.
 */
export function zoneName(zone: string, instant?: string | null) {
  if (zone === "UTC") return "UTC";
  if (!instant) return "Clinic time";
  const offset = format(zone, { timeZoneName: "shortOffset" })
    .formatToParts(new Date(instant))
    .find((part) => part.type === "timeZoneName")?.value;
  return offset
    ? `Clinic time, ${offset.replace("GMT", "UTC").replace("-", "\u2212")}`
    : "Clinic time";
}

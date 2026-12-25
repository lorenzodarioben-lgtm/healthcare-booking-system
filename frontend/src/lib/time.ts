// Clinic time in the browser. Three different things, never mixed:
//   LocalDate  "2027-03-18"   a calendar day at the clinic
//   minutes    990            a wall time on the clinic's clock
//   instant    ISO string     a moment, the same for everyone
// The device's own time zone is never consulted.

export type LocalDate = string;
export const CLINIC_ZONE = "Australia/Melbourne";
const MINUTE = 60_000;
const DAY = 86_400_000;

const cache = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string) {
  let found = cache.get(zone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    cache.set(zone, found);
  }
  return found;
}

export function wallClock(instant: string | number | Date, zone = CLINIC_ZONE): { date: LocalDate; minutes: number } {
  const parts: Record<string, string> = {};
  for (const part of formatter(zone).formatToParts(new Date(instant))) parts[part.type] = part.value;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const utc = (date: LocalDate) => Date.parse(`${date}T00:00:00Z`);
export const isLocalDate = (value: string | null | undefined): value is LocalDate => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utc(value)) && new Date(utc(value)).toISOString().slice(0, 10) === value;
export const addDays = (date: LocalDate, days: number): LocalDate => new Date(utc(date) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: LocalDate, to: LocalDate) => Math.round((utc(to) - utc(from)) / DAY);
export const weekday = (date: LocalDate) => new Date(utc(date)).getUTCDay();
export const startOfWeek = (date: LocalDate): LocalDate => addDays(date, -((weekday(date) + 6) % 7));
export const today = (zone = CLINIC_ZONE, now: number = Date.now()): LocalDate => wallClock(now, zone).date;

// First instant at which the clinic's clock shows this wall time. In a daylight-saving
// gap there is none, so the first real instant after it is returned.
export function instantOf(date: LocalDate, minutes: number, zone = CLINIC_ZONE): string {
  const base = utc(date);
  const offset = (at: number) => { const wall = wallClock(at, zone); return utc(wall.date) + wall.minutes * MINUTE - Math.floor(at / MINUTE) * MINUTE; };
  const exactFor = (targetMinutes: number) => {
    const local = base + targetMinutes * MINUTE;
    const candidates = Array.from(new Set([offset(local - DAY), offset(local + DAY)])).map((shift) => local - shift).sort((a, b) => a - b);
    return candidates.find((at) => { const wall = wallClock(at, zone); return utc(wall.date) + wall.minutes * MINUTE === local; });
  };
  for (let probe = minutes; probe <= minutes + 180; probe += 15) {
    const found = exactFor(probe);
    if (found !== undefined) return new Date(found).toISOString();
  }
  const local = base + minutes * MINUTE;
  return new Date(local - offset(local + DAY)).toISOString();
}

export const dayBounds = (date: LocalDate, days = 1, zone = CLINIC_ZONE) => ({ from: instantOf(date, 0, zone), to: instantOf(addDays(date, days), 0, zone) });

const dateFormat = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", ...options });
  return (date: LocalDate) => {
    const ms = utc(date);
    if (Number.isNaN(ms)) return "";
    return format.formatToParts(ms).filter((part) => part.type !== "literal").map((part) => part.value).join(" ");
  };
};
export const longDate = dateFormat({ weekday: "long", day: "numeric", month: "long" });
export const fullDate = dateFormat({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const shortDate = dateFormat({ weekday: "short", day: "numeric", month: "short" });
export const passDate = dateFormat({ weekday: "short", day: "numeric", month: "long" });
export const monthYear = dateFormat({ month: "long", year: "numeric" });
export const weekdayShort = dateFormat({ weekday: "short" });
export const weekdayLong = dateFormat({ weekday: "long" });
export const monthShort = dateFormat({ month: "short" });
export const dayNumber = (date: LocalDate) => String(Number(date.slice(8)));

export function clock(minutes: number): { figures: string; meridiem: "am" | "pm" } {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return { figures: `${Math.floor(wrapped / 60) % 12 || 12}:${String(wrapped % 60).padStart(2, "0")}`, meridiem: wrapped < 720 ? "am" : "pm" };
}
export const timeLabel = (minutes: number) => { const { figures, meridiem } = clock(minutes); return `${figures} ${meridiem}`; };
export const timeOf = (instant: string, zone = CLINIC_ZONE) => timeLabel(wallClock(instant, zone).minutes);

export function rangeLabel(startAt: string, endAt: string, zone = CLINIC_ZONE) {
  const start = clock(wallClock(startAt, zone).minutes);
  const end = clock(wallClock(endAt, zone).minutes);
  return start.meridiem === end.meridiem ? `${start.figures} – ${end.figures} ${end.meridiem}` : `${start.figures} ${start.meridiem} – ${end.figures} ${end.meridiem}`;
}

export const minutesBetween = (startAt: string, endAt: string) => Math.round((Date.parse(endAt) - Date.parse(startAt)) / MINUTE);

export function relativeDay(date: LocalDate, from: LocalDate) {
  const days = daysBetween(from, date);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days > 1 && days < 14) return `In ${days} days`;
  return null;
}

export type DayPart = "Morning" | "Afternoon" | "Evening";
export const dayPart = (minutes: number): DayPart => (minutes < 720 ? "Morning" : minutes < 1020 ? "Afternoon" : "Evening");

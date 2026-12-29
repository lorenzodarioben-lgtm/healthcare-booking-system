import type { Doctor, Visit } from "./api.ts";

const escape = (text: string) =>
  text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
const stamp = (instant: string) =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** RFC 5545 lines are at most 75 octets; longer ones continue after a space. */
function fold(line: string) {
  const bytes = new TextEncoder();
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const letter of line) {
    const width = bytes.encode(letter).length;
    if (size + width > (out.length ? 74 : 75)) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += letter;
    size += width;
  }
  out.push(current);
  return out.join("\r\n ");
}

/** A snapshot of one active visit. It names a place and a time, and no person or reason. */
export function calendarFile(
  visit: Visit,
  doctor: Pick<Doctor, "location"> | null,
  now = new Date(),
) {
  if (!visit.startAt || !visit.endAt)
    throw new Error("This visit has no time to export");
  const place = doctor?.location ?? "Harbour Health";
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Harbour Health//Appointment pass//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:visit-${visit.id}@harbour-health.example`,
    `SEQUENCE:${Math.max(0, (visit.version ?? 1) - 1)}`,
    `DTSTAMP:${stamp(now.toISOString())}`,
    `DTSTART:${stamp(visit.startAt)}`,
    `DTEND:${stamp(visit.endAt)}`,
    `SUMMARY:${escape(`Appointment, ${place}`)}`,
    `LOCATION:${escape(place)}`,
    `DESCRIPTION:${escape("Saved from Harbour Health, a fictional demonstration. This entry is a snapshot and will not update if the visit changes.")}`,
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(fold)
    .join("\r\n");
}

export function saveFile(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

import type { Clinician, Visit } from "./types";

function escapeIcs(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function utcStamp(iso: string) {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

const utf8Encoder = new TextEncoder();

function foldLine(line: string) {
  if (utf8Encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const char of line) {
    const charBytes = utf8Encoder.encode(char).length;
    if (currentBytes + charBytes > 75 && current) {
      parts.push(current);
      current = ` ${char}`;
      currentBytes = 1 + charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }
  if (current) parts.push(current);
  return parts.join("\r\n");
}

// RFC 5545 snapshot with stable UID, unambiguous UTC instants, minimal personal data
// (never includes phone, email, or clinical notes), and proper line folding.
export function buildVisitIcs(visit: Visit, clinician?: Clinician | null, now = new Date()): string {
  const start = visit.startAt || visit.date;
  const end = visit.endAt || new Date(Date.parse(start) + 30 * 60_000).toISOString();
  const clinicianName = clinician?.fullName || visit.specialist;
  const location = clinician?.location ? `${clinician.location}, Melbourne` : "Harbour Clinic, Melbourne";
  const summary = `Harbour Health — ${clinicianName}`;
  const description = [
    `Appointment (${visit.specialist}) with ${clinicianName}.`,
    "Snapshot exported from Harbour Health. If you reschedule, download an updated calendar file."
  ].join("\n");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Harbour Health//Appointment Pass//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:harbour-visit-${visit.id}@harbourhealth.example.test`,
    `DTSTAMP:${utcStamp(now.toISOString())}`,
    `DTSTART:${utcStamp(start)}`,
    `DTEND:${utcStamp(end)}`,
    `SUMMARY:${escapeIcs(summary)}`,
    `DESCRIPTION:${escapeIcs(description)}`,
    `LOCATION:${escapeIcs(location)}`,
    `STATUS:${visit.status === "Cancelled" ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR"
  ];
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

export function downloadVisitIcs(visit: Visit, clinician?: Clinician | null) {
  const ics = buildVisitIcs(visit, clinician);
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `harbour-health-visit-${visit.id}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

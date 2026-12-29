import assert from "node:assert/strict";
import test from "node:test";
import type { Visit } from "../../src/lib/api.ts";
import { calendarFile } from "../../src/lib/ics.ts";

const visit = {
  id: 7,
  version: 3,
  startAt: "2026-12-31T05:30:00.000Z",
  endAt: "2026-12-31T06:00:00.000Z",
  patientName: "Robin Sample",
  notes: "private words",
} as unknown as Visit;
const file = calendarFile(
  visit,
  {
    location:
      "Harbour Clinic; Level 2, by the bay — ground floor, past the long travertine desk",
  },
  new Date("2026-12-29T00:00:00Z"),
);

test("the calendar file has the visit’s exact interval in UTC", () => {
  assert.match(
    file,
    /\r\nDTSTART:20261231T053000Z\r\nDTEND:20261231T060000Z\r\n/,
  );
  assert.match(file, /\r\nSEQUENCE:2\r\n/);
});
test("it is folded and escaped as calendars expect", () => {
  for (const line of file.split("\r\n"))
    assert.ok(new TextEncoder().encode(line).length <= 75, line);
  assert.match(
    file.replaceAll("\r\n ", ""),
    /LOCATION:Harbour Clinic\\; Level 2\\, by the bay/,
  );
});
test("it names no person and no reason", () => {
  assert.doesNotMatch(file, /Robin|private/);
});

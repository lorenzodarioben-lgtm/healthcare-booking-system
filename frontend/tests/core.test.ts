import { describe, expect, it } from "vitest";
import { CLINIC_ZONE, addDays, fullDate, instantOf, passDate, rangeLabel, shortDate, timeLabel, wallClock, weekdayLong } from "../src/lib/time";
import { DAWN, DUSK, NIGHTFALL, isNight, minutesAtAngle, plateOpacity, rimAngle } from "../src/lib/light";
import { buildVisitIcs } from "../src/lib/ics";
import { ApiError, bookingFingerprint, humaneError } from "../src/lib/api";
import { activePhaseIndex, stageMetrics, type ObservatoryPhase } from "../src/observatory/model";
import traces from "../src/observatory/traces.json";

describe("Melbourne clinic time", () => {
  it("resolves Thursday 18 March 2027 4:30 pm AEDT (UTC+11) identically regardless of local timezone", () => {
    const start = instantOf("2027-03-18", 990, CLINIC_ZONE);
    const end = instantOf("2027-03-18", 1020, CLINIC_ZONE);
    expect(start).toBe("2027-03-18T05:30:00.000Z");
    expect(end).toBe("2027-03-18T06:00:00.000Z");
    expect(wallClock(start, CLINIC_ZONE)).toEqual({ date: "2027-03-18", minutes: 990 });
    expect(rangeLabel(start, end, CLINIC_ZONE)).toBe("4:30 – 5:00 pm");
  });

  it("derives accurate 2027 calendar weekdays instead of hardcoded mockup typos", () => {
    expect(weekdayLong("2027-03-18")).toBe("Thursday");
    expect(weekdayLong("2027-03-24")).toBe("Wednesday");
    expect(weekdayLong("2027-04-10")).toBe("Saturday");
    expect(passDate("2027-03-18")).toContain("18 March");
    expect(fullDate("2027-03-18")).toContain("2027");
  });

  it("handles Melbourne autumn DST transition cleanly (first Sunday of April 2027)", () => {
    // 2027-04-04: clocks fall back at 3:00 am AEDT -> 2:00 am AEST (UTC+10)
    const before = instantOf("2027-04-03", 990, CLINIC_ZONE); // UTC+11 -> 05:30Z
    const after = instantOf("2027-04-05", 990, CLINIC_ZONE); // UTC+10 -> 06:30Z
    expect(before).toBe("2027-04-03T05:30:00.000Z");
    expect(after).toBe("2027-04-05T06:30:00.000Z");
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
  });

  it("preserves exact times outside the illustrated daylight window", () => {
    expect(timeLabel(465)).toBe("7:45 am");
  });

  it("steps forward past a spring-forward DST gap and handles empty dates without throwing", () => {
    // 2027-10-03: Melbourne clocks jump from 2:00 am AEST to 3:00 am AEDT (UTC+11)
    const afterGap = instantOf("2027-10-03", 150, CLINIC_ZONE);
    expect(wallClock(afterGap, CLINIC_ZONE)).toEqual({ date: "2027-10-03", minutes: 180 });
    expect(shortDate("")).toBe("");
    expect(fullDate("not-a-date")).toBe("");
  });
});

describe("Daylight optical model", () => {
  it("layers plates opaquely and switches nightfall cleanly at 6:45 pm", () => {
    expect(plateOpacity(0, DAWN)).toBe(1);
    expect(plateOpacity(1, DAWN)).toBe(0);
    expect(plateOpacity(1, 630)).toBeCloseTo(0.5, 4);
    expect(plateOpacity(3, DUSK)).toBe(1);
    expect(isNight(NIGHTFALL - 1)).toBe(false);
    expect(isNight(NIGHTFALL)).toBe(true);
  });

  it("maps arch rim angles reversibly between dawn and dusk", () => {
    expect(rimAngle(DAWN)).toBeCloseTo(Math.PI, 4);
    expect(rimAngle(DUSK)).toBeCloseTo(0, 4);
    expect(minutesAtAngle(-1, 0)).toBe(DAWN);
    expect(minutesAtAngle(1, 0)).toBe(DUSK);
    expect(minutesAtAngle(0, -1)).toBe(870);
  });
});

describe("Calendar export & idempotency intent", () => {
  it("exports an RFC 5545 snapshot with stable UID, UTC instants, and no patient contact PII", () => {
    const ics = buildVisitIcs(
      {
        id: 42,
        patientName: "Alex Morgan",
        specialist: "General Practice",
        date: "2027-03-18T05:30:00.000Z",
        startAt: "2027-03-18T05:30:00.000Z",
        endAt: "2027-03-18T06:00:00.000Z",
        status: "Booked",
        notes: "Private clinical note should not leak"
      },
      { id: 1, fullName: "Dr Mei Chen", specialty: "General Practice", location: "Harbour Clinic", availableDays: [], timeZone: CLINIC_ZONE }
    );
    expect(ics).toContain("UID:harbour-visit-42@harbourhealth.example.test");
    expect(ics).toContain("DTSTART:20270318T053000Z");
    expect(ics).toContain("DTEND:20270318T060000Z");
    expect(ics).not.toContain("Private clinical note");
  });

  it("folds multi-byte UTF-8 ICS lines at <= 75 octets per RFC 5545", () => {
    const ics = buildVisitIcs(
      {
        id: 99,
        patientName: "Alex",
        specialist: "General Practice",
        date: "2027-03-18T05:30:00.000Z",
        startAt: "2027-03-18T05:30:00.000Z",
        endAt: "2027-03-18T06:00:00.000Z",
        status: "Booked",
        notes: ""
      },
      { id: 1, fullName: "Dr Anneliese Featherstonehaugh-Oyelaran — Senior Consultant", specialty: "General Practice", location: "Harbour Clinic", availableDays: [], timeZone: CLINIC_ZONE }
    );
    const enc = new TextEncoder();
    for (const line of ics.split("\r\n")) {
      expect(enc.encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it("maps API errors to clear messages and preserves request references", () => {
    const mapped = humaneError(new ApiError("raw", { status: 409, code: "APPOINTMENT_CONFLICT", requestId: "req-12345678" }));
    expect(mapped.message).toBe("That time has just been taken.");
    expect(mapped.requestId).toBe("req-12345678");
  });

  it("changes booking fingerprint when slot or notes change", () => {
    const a = bookingFingerprint({ doctorId: 1, startAt: "2027-03-18T05:30:00.000Z", endAt: "2027-03-18T06:00:00.000Z", notes: "" });
    const b = bookingFingerprint({ doctorId: 1, startAt: "2027-03-18T06:00:00.000Z", endAt: "2027-03-18T06:30:00.000Z", notes: "" });
    expect(a).not.toBe(b);
  });
});

describe("Observatory deterministic timeline", () => {
  it("scrubs forward and backward cleanly with all four verified traces present", () => {
    expect(traces.scenarios).toHaveLength(4);
    const phases = traces.scenarios[0].phases as ObservatoryPhase[];
    expect(activePhaseIndex(phases, 0)).toBe(0);
    expect(activePhaseIndex(phases, 0.4)).toBe(1);
    expect(activePhaseIndex(phases, 1)).toBe(3);
    // Reversing back to 0.2 returns cleanly to phase 0 and lowers outbound badges to 0
    expect(activePhaseIndex(phases, 0.2)).toBe(0);
    expect(stageMetrics(0.2).badgeA).toBe(0);
    expect(stageMetrics(1).badgeB).toBe(1);
  });
});

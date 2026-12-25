import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api";
import { DEMO_CREDENTIALS, handleDemoRequest, resetDemoState } from "../src/lib/demo-api";
import type { AuditEvent, Clinician, NextOpenings, Openings, Visit } from "../src/lib/types";

const FIXED_NOW = Date.parse("2027-03-17T22:00:00.000Z"); // Thu 18 Mar 2027 09:00 Melbourne time

describe("Cloudflare static browser demo engine", () => {
  beforeEach(() => {
    resetDemoState(FIXED_NOW);
  });

  it("seeds Melbourne clinicians, computes openings, and enforces conflict + idempotency rules", async () => {
    const doctorsRes = await handleDemoRequest<Clinician[]>("/doctors?pageSize=20", { nowMs: FIXED_NOW });
    expect(doctorsRes.data).toHaveLength(6);
    const mei = doctorsRes.data.find((d) => d.fullName === "Dr Mei Chen");
    expect(mei).toBeDefined();

    // Sign in as demo patient
    const login = await handleDemoRequest<{ token: string; user: { role: string } }>("/auth/login", {
      method: "POST",
      body: { email: DEMO_CREDENTIALS.patient.email, password: DEMO_CREDENTIALS.patient.password },
      nowMs: FIXED_NOW
    });
    expect(login.data.user.role).toBe("patient");
    const token = login.data.token;

    // Fetch openings for Dr Mei Chen on 2027-03-18 — 4:30 pm (05:30Z) must be open
    const openings = await handleDemoRequest<Openings>(`/doctors/${mei!.id}/openings?from=2027-03-18&to=2027-03-18&duration=30`, {
      nowMs: FIXED_NOW
    });
    const slot430 = openings.data.days[0].slots.find((s) => s.startAt === "2027-03-18T05:30:00.000Z");
    expect(slot430).toBeDefined();

    // Book 4:30 pm with an Idempotency-Key
    const bookingPayload = {
      patientName: DEMO_CREDENTIALS.patient.fullName,
      specialist: mei!.specialty,
      date: slot430!.startAt,
      status: "Booked",
      notes: "Evening review",
      doctorId: mei!.id,
      startAt: slot430!.startAt,
      endAt: slot430!.endAt
    };
    const first = await handleDemoRequest<Visit>("/appointments", {
      method: "POST",
      body: bookingPayload,
      headers: { "Idempotency-Key": "hb-test-key-1" },
      token,
      nowMs: FIXED_NOW
    });
    expect(first.replayed).toBe(false);

    // Identical retry replays the exact same booking
    const replay = await handleDemoRequest<Visit>("/appointments", {
      method: "POST",
      body: bookingPayload,
      headers: { "Idempotency-Key": "hb-test-key-1" },
      token,
      nowMs: FIXED_NOW
    });
    expect(replay.replayed).toBe(true);
    expect(replay.data.id).toBe(first.data.id);

    // Reusing the same key for a different payload fails with 409 IDEMPOTENCY_KEY_REUSED
    await expect(
      handleDemoRequest("/appointments", {
        method: "POST",
        body: { ...bookingPayload, notes: "Changed payload" },
        headers: { "Idempotency-Key": "hb-test-key-1" },
        token,
        nowMs: FIXED_NOW
      })
    ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });

    // Second booking for the same slot with a fresh key fails with 409 APPOINTMENT_CONFLICT
    await expect(
      handleDemoRequest("/appointments", {
        method: "POST",
        body: bookingPayload,
        headers: { "Idempotency-Key": "hb-test-key-2" },
        token,
        nowMs: FIXED_NOW
      })
    ).rejects.toMatchObject({ status: 409, code: "APPOINTMENT_CONFLICT" });
  });

  it("enforces patient/admin boundaries and exposes live audit events to staff", async () => {
    const patientLogin = await handleDemoRequest<{ token: string }>("/auth/login", {
      method: "POST",
      body: { email: DEMO_CREDENTIALS.patient.email, password: DEMO_CREDENTIALS.patient.password },
      nowMs: FIXED_NOW
    });
    await expect(handleDemoRequest("/audit-events", { token: patientLogin.data.token, nowMs: FIXED_NOW })).rejects.toBeInstanceOf(ApiError);
    await expect(handleDemoRequest("/patients", { token: patientLogin.data.token, nowMs: FIXED_NOW })).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN"
    });

    const adminLogin = await handleDemoRequest<{ token: string; user: { role: string } }>("/auth/login", {
      method: "POST",
      body: { email: DEMO_CREDENTIALS.admin.email, password: DEMO_CREDENTIALS.admin.password },
      nowMs: FIXED_NOW
    });
    expect(adminLogin.data.user.role).toBe("admin");

    const audit = await handleDemoRequest<AuditEvent[]>("/audit-events?pageSize=10", {
      token: adminLogin.data.token,
      nowMs: FIXED_NOW
    });
    expect(audit.data.length).toBeGreaterThanOrEqual(3);

    const next = await handleDemoRequest<NextOpenings[]>("/openings?doctorIds=1,2&duration=30&perDoctor=2", { nowMs: FIXED_NOW });
    expect(next.data).toHaveLength(2);
    expect(next.data[0].next.length).toBeGreaterThan(0);
  });
});

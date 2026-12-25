import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  clearBookingIntent,
  createApiClient,
  humaneError,
  resolveBookingIntent,
  type Session
} from "../lib/api";
import { DAWN } from "../lib/light";
import {
  CLINIC_ZONE,
  addDays,
  dayNumber,
  dayPart,
  fullDate,
  longDate,
  monthYear,
  rangeLabel,
  startOfWeek,
  timeLabel,
  timeOf,
  today,
  wallClock,
  weekdayShort
} from "../lib/time";
import type { Clinician, Opening, Openings, Visit } from "../lib/types";
import { ClinicianPortrait } from "../shared/ClinicianPortrait";
import { ArrowRightIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, HarbourMark, SearchIcon } from "../shared/Icons";
import { RoomPlates } from "../shared/RoomPlates";
import { SunArcDial } from "../shared/SunArcDial";
import { AppointmentPass } from "./AppointmentPass";
import { AuthPanel } from "./AuthPanel";

const DURATIONS = [15, 30, 45, 60, 90, 120] as const;

export interface BookingDraft {
  clinician: Clinician | null;
  selectedDate: string;
  selectedSlot: Opening | null;
  duration: number;
  notes: string;
}

export function BookingFlow({
  api,
  session,
  onAuthenticated,
  initialClinician,
  initialOpening,
  previewMinutes,
  onExit,
  onConfirmed,
  onOpenVisits
}: {
  api: ReturnType<typeof createApiClient>;
  session: Session | null;
  onAuthenticated: (session: Session) => void;
  initialClinician: Clinician | null;
  initialOpening?: Opening | null;
  previewMinutes: number;
  onExit: () => void;
  onConfirmed: (visit: Visit, clinician: Clinician) => void;
  onOpenVisits: () => void;
}) {
  const clinicToday = useMemo(() => today(CLINIC_ZONE), []);
  const initialDate = initialOpening ? wallClock(initialOpening.startAt, CLINIC_ZONE).date : clinicToday;

  const [step, setStep] = useState<"clinician" | "time" | "review" | "confirmed">(initialClinician ? "time" : "clinician");
  const [clinicians, setClinicians] = useState<Clinician[]>([]);
  const [clinicianQuery, setClinicianQuery] = useState("");
  const [clinicianLoading, setClinicianLoading] = useState(!initialClinician);
  const [clinicianError, setClinicianError] = useState<{ message: string; requestId: string | null } | null>(null);
  const [clinicianRetryTick, setClinicianRetryTick] = useState(0);
  const [jumpNotice, setJumpNotice] = useState<string | null>(null);

  const [clinician, setClinician] = useState<Clinician | null>(initialClinician);
  const [weekStart, setWeekStart] = useState<string>(() => startOfWeek(initialDate));
  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [duration, setDuration] = useState<number>(30);
  const [selectedSlot, setSelectedSlot] = useState<Opening | null>(initialOpening ?? null);
  const [hoverMinutes, setHoverMinutes] = useState<number | null>(null);
  const [notes, setNotes] = useState("");

  const [openings, setOpenings] = useState<Openings | null>(null);
  const [openingsLoading, setOpeningsLoading] = useState(false);
  const [openingsError, setOpeningsError] = useState<{ message: string; requestId: string | null } | null>(null);
  const [invalidatedMessage, setInvalidatedMessage] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<{
    message: string;
    code: string;
    requestId: string | null;
    alternatives?: Opening[];
    uncertainNetwork?: boolean;
  } | null>(null);
  const [confirmedVisit, setConfirmedVisit] = useState<{ visit: Visit; replayed: boolean } | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const autoPickedRef = useRef(Boolean(initialOpening));
  const selectedDateRef = useRef(selectedDate);
  selectedDateRef.current = selectedDate;
  const selectedSlotRef = useRef(selectedSlot);
  selectedSlotRef.current = selectedSlot;

  // Load clinician directory for Step 1 (and clinician switching)
  useEffect(() => {
    const controller = new AbortController();
    setClinicianLoading(true);
    setClinicianError(null);
    api
      .listDoctors({ pageSize: 50, sort: "nameAsc" }, controller.signal)
      .then((res) => {
        setClinicians(res.data);
        if (!clinician && res.data.length > 0 && step === "time") {
          const mei = res.data.find((d) => /mei chen/i.test(d.fullName)) ?? res.data[0];
          setClinician(mei);
        }
        setClinicianLoading(false);
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        const info = humaneError(err);
        setClinicianError({ message: info.message, requestId: info.requestId });
        setClinicianLoading(false);
      });
    return () => controller.abort();
  }, [api, clinicianRetryTick]);

  // Fetch real week openings for active clinician + duration. AbortController guarantees
  // a stale response for a previous clinician or week never populates the view.
  useEffect(() => {
    if (!clinician) return;
    const controller = new AbortController();
    setOpeningsLoading(true);
    setOpeningsError(null);
    const from = weekStart;
    const to = addDays(weekStart, 6);

    api
      .doctorOpenings(clinician.id, { from, to, duration }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setOpenings(res.data);
        setOpeningsLoading(false);

        const currentDate = selectedDateRef.current;
        const currentSlot = selectedSlotRef.current;

        // Ensure selectedDate stays inside the visible week
        const visibleDates = res.data.days.map((d) => d.date);
        let activeDay = res.data.days.find((d) => d.date === currentDate);
        if (!activeDay || !visibleDates.includes(currentDate)) {
          const firstOpen = res.data.days.find((d) => d.status === "open") ?? res.data.days[0];
          if (firstOpen) {
            setSelectedDate(firstOpen.date);
            activeDay = firstOpen;
          }
        } else if (!autoPickedRef.current && activeDay.status !== "open") {
          const firstOpen = res.data.days.find((d) => d.status === "open");
          if (firstOpen) {
            setSelectedDate(firstOpen.date);
            activeDay = firstOpen;
          }
        }
        autoPickedRef.current = true;

        // If a previously chosen slot is no longer present for this clinician/duration/day, clear only the slot
        if (currentSlot) {
          const stillValid = res.data.days.some((d) => d.slots.some((s) => s.startAt === currentSlot.startAt && s.endAt === currentSlot.endAt));
          if (!stillValid) {
            setSelectedSlot(null);
            setInvalidatedMessage("Your earlier time is not available for this selection. Please choose an available slot below.");
          }
        }
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        const info = humaneError(err);
        setOpeningsError({ message: info.message, requestId: info.requestId });
        setOpeningsLoading(false);
      });

    return () => controller.abort();
  }, [api, clinician?.id, weekStart, duration]);

  const activeDay = openings?.days.find((d) => d.date === selectedDate) ?? null;

  // Group slots into Morning / Afternoon / Evening
  const groupedSlots = useMemo(() => {
    const groups: { label: "Morning" | "Afternoon" | "Evening"; slots: Opening[] }[] = [
      { label: "Morning", slots: [] },
      { label: "Afternoon", slots: [] },
      { label: "Evening", slots: [] }
    ];
    for (const slot of activeDay?.slots ?? []) {
      const mins = wallClock(slot.startAt, CLINIC_ZONE).minutes;
      const part = dayPart(mins);
      groups.find((g) => g.label === part)?.slots.push(slot);
    }
    return groups.filter((g) => g.slots.length > 0);
  }, [activeDay]);

  // Visual room light & dial follow the actual chosen slot (or hover preview, or hero exploration hint)
  const displayMinutes = useMemo(() => {
    if (hoverMinutes !== null) return hoverMinutes;
    if (selectedSlot) return wallClock(selectedSlot.startAt, CLINIC_ZONE).minutes;
    return previewMinutes;
  }, [hoverMinutes, selectedSlot, previewMinutes]);

  const previewPartHint = useMemo(() => {
    if (selectedSlot || previewMinutes === DAWN) return null;
    const part = dayPart(previewMinutes);
    return `You explored ${part.toLowerCase()} light (${timeLabel(previewMinutes)}). Choose an available slot below.`;
  }, [selectedSlot, previewMinutes]);

  async function jumpToNextOpenDay() {
    if (!clinician) return;
    setJumpNotice(null);
    try {
      const res = await api.nextOpenings({ doctorIds: [clinician.id], duration, perDoctor: 1 });
      const first = res.data[0]?.next?.[0];
      if (first) {
        const d = wallClock(first.startAt, CLINIC_ZONE).date;
        setWeekStart(startOfWeek(d));
        setSelectedDate(d);
        setStatusMessage(`Jumped to next open day: ${longDate(d)}.`);
      } else {
        const msg = `No free ${duration}-minute openings found in the next 42 days.`;
        setJumpNotice(msg);
        setStatusMessage(msg);
      }
    } catch {
      const msg = "Could not search upcoming days right now. Please try again.";
      setJumpNotice(msg);
      setStatusMessage(msg);
    }
  }

  function shiftWeek(deltaDays: number) {
    const nextStart = addDays(weekStart, deltaDays);
    setWeekStart(nextStart);
    setSelectedDate(addDays(selectedDate, deltaDays));
    setSelectedSlot(null);
    setInvalidatedMessage(null);
  }

  function shiftMonth(deltaMonths: number) {
    const [y, m] = selectedDate.split("-").map(Number);
    const target = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
    const targetIso = target.toISOString().slice(0, 10);
    const clamped = targetIso < clinicToday ? clinicToday : targetIso;
    setWeekStart(startOfWeek(clamped));
    setSelectedDate(clamped);
    setSelectedSlot(null);
    setInvalidatedMessage(null);
  }

  async function confirmBooking() {
    if (!session || !clinician || !selectedSlot || submitting) return;
    setSubmitting(true);
    setSubmitError(null);

    const payload = {
      patientName: session.account.fullName || session.account.email,
      specialist: clinician.specialty,
      date: selectedSlot.startAt,
      status: "Booked" as const,
      notes: notes.trim(),
      doctorId: clinician.id,
      startAt: selectedSlot.startAt,
      endAt: selectedSlot.endAt
    };

    const intent = resolveBookingIntent(session.account.email, {
      doctorId: clinician.id,
      startAt: selectedSlot.startAt,
      endAt: selectedSlot.endAt,
      notes: payload.notes
    });

    try {
      const result = await api.createAppointment(payload, intent.key);
      clearBookingIntent();
      setConfirmedVisit({ visit: result.data, replayed: result.replayed });
      setStep("confirmed");
      setSubmitting(false);
      setStatusMessage(`Appointment confirmed for ${fullDate(wallClock(result.data.startAt || result.data.date, CLINIC_ZONE).date)}.`);
      onConfirmed(result.data, clinician);
    } catch (err) {
      const info = humaneError(err);
      setSubmitting(false);

      if (info.code === "APPOINTMENT_CONFLICT" || info.code === "DOCTOR_UNAVAILABLE") {
        clearBookingIntent();
        // Keep patient in context and immediately fetch fresh nearest openings
        let alternatives: Opening[] = [];
        try {
          const fresh = await api.doctorOpenings(clinician.id, { from: selectedDate, to: selectedDate, duration });
          const sameDay = fresh.data.days[0]?.slots ?? [];
          const targetMs = Date.parse(selectedSlot.startAt);
          alternatives = [...sameDay]
            .sort((a, b) => Math.abs(Date.parse(a.startAt) - targetMs) - Math.abs(Date.parse(b.startAt) - targetMs))
            .slice(0, 6)
            .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
          if (alternatives.length === 0) {
            const nextRes = await api.nextOpenings({ doctorIds: [clinician.id], duration, perDoctor: 4 });
            alternatives = nextRes.data[0]?.next ?? [];
          }
        } catch {
          // Alternatives unavailable
        }
        const chosenTime = timeOf(selectedSlot.startAt, CLINIC_ZONE);
        setSubmitError({
          message:
            info.code === "APPOINTMENT_CONFLICT"
              ? `${chosenTime} has just been taken.${alternatives.length ? ` Here are the nearest available times with ${clinician.fullName}:` : ""}`
              : `${clinician.fullName} is no longer available at ${chosenTime}.`,
          code: info.code,
          requestId: info.requestId,
          alternatives
        });
      } else if (info.code === "IDEMPOTENCY_KEY_REUSED") {
        clearBookingIntent();
        setSubmitError({ message: info.message, code: info.code, requestId: info.requestId });
      } else if (info.code === "NETWORK_ERROR") {
        // Keep the exact idempotency key so a safe retry cannot double-book
        setSubmitError({
          message: "The connection dropped while confirming your appointment. Your booking may already have been saved.",
          code: info.code,
          requestId: info.requestId,
          uncertainNetwork: true
        });
      } else {
        setSubmitError({ message: info.message, code: info.code, requestId: info.requestId });
      }
    }
  }

  const filteredClinicians = useMemo(() => {
    const q = clinicianQuery.trim().toLowerCase();
    if (!q) return clinicians;
    return clinicians.filter((c) => `${c.fullName} ${c.specialty} ${c.location}`.toLowerCase().includes(q));
  }, [clinicians, clinicianQuery]);

  if (step === "confirmed" && confirmedVisit && clinician) {
    return (
      <div class="booking-shell">
        <header class="booking-topbar">
          <button type="button" class="wordmark" style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }} onClick={onExit}>
            <HarbourMark size={38} animated />
            <span class="wordmark-text">Harbour Health</span>
          </button>
          <span class="field-hint" style={{ fontWeight: 500 }}>
            Confirmed visit
          </span>
          <button type="button" class="btn btn-quiet booking-topbar-exit" onClick={onOpenVisits}>
            My visits
            <ArrowRightIcon size={16} />
          </button>
        </header>

        <main id="main-content" class="patient-main" style={{ maxWidth: "980px" }}>
          <div class="confirm-horizon" aria-hidden="true" />

          <div class="greeting-row">
            <div>
              <h1 class="booking-heading">
                Your time is <em>kept.</em>
              </h1>
              <p class="section-sub" style={{ marginTop: "8px" }}>
                {confirmedVisit.replayed
                  ? "Your earlier confirmation was safely replayed — only one appointment was saved."
                  : "Saved in Harbour Clinic's Melbourne schedule. You can export a calendar snapshot or manage this visit any time."}
              </p>
            </div>
          </div>

          <AppointmentPass
            visit={confirmedVisit.visit}
            clinician={clinician}
            justConfirmed
            onManage={onOpenVisits}
            onAfterExport={() => setStatusMessage("Calendar file downloaded (.ics).")}
          />

          <div class="no-print" style={{ display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "center" }}>
            <button type="button" class="btn btn-primary" onClick={onOpenVisits}>
              Go to my visits
              <ArrowRightIcon size={16} />
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              onClick={() => {
                setConfirmedVisit(null);
                setSelectedSlot(null);
                setNotes("");
                setStep("time");
              }}
            >
              Book another visit
            </button>
            <button type="button" class="btn btn-quiet" onClick={onExit}>
              Return to home
            </button>
          </div>
          <div class="sr-only" role="status" aria-live="polite">
            {statusMessage}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div class="booking-shell">
      <header class="booking-topbar">
        <button type="button" class="wordmark" style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }} onClick={onExit}>
          <HarbourMark size={38} />
          <span class="wordmark-text">Harbour Health</span>
        </button>

        <ol class="step-track" aria-label="Booking progress">
          <li>
            <button
              type="button"
              class="step-item"
              aria-current={step === "clinician" ? "step" : undefined}
              onClick={() => setStep("clinician")}
            >
              Clinician
            </button>
          </li>
          <li class="step-track-line" aria-hidden="true" />
          <li>
            <button
              type="button"
              class="step-item"
              disabled={!clinician}
              aria-current={step === "time" ? "step" : undefined}
              onClick={() => clinician && setStep("time")}
            >
              Time
            </button>
          </li>
          <li class="step-track-line" aria-hidden="true" />
          <li>
            <button
              type="button"
              class="step-item"
              disabled={!clinician || !selectedSlot}
              aria-current={step === "review" ? "step" : undefined}
              onClick={() => clinician && selectedSlot && setStep("review")}
            >
              Review
            </button>
          </li>
        </ol>

        <button type="button" class="btn btn-quiet booking-topbar-exit" onClick={onExit} aria-label="Exit booking">
          Exit
          <CloseIcon size={18} />
        </button>
      </header>

      <main id="main-content" class="booking-folio">
        <div class="booking-work">
          {/* STEP 1: CHOOSE CLINICIAN */}
          {step === "clinician" && (
            <>
              <h1 class="booking-heading">
                Choose a <em>clinician</em>
              </h1>

              <div class="directory-search" style={{ maxWidth: "100%" }}>
                <label class="sr-only" for="booking-clinician-search">
                  Filter clinicians
                </label>
                <SearchIcon size={17} />
                <input
                  id="booking-clinician-search"
                  type="search"
                  class="input"
                  placeholder="Search by clinician, specialty or clinic"
                  value={clinicianQuery}
                  onInput={(e) => setClinicianQuery((e.currentTarget as HTMLInputElement).value)}
                />
              </div>

              {clinicianLoading && <p class="field-hint">Loading clinicians…</p>}

              {clinicianError && (
                <div class="notice notice-error" role="alert">
                  <div>
                    <strong>Could not load clinicians.</strong> {clinicianError.message}
                    {clinicianError.requestId && <span class="notice-ref">Reference: {clinicianError.requestId}</span>}
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" onClick={() => setClinicianRetryTick((n) => n + 1)}>
                    Try again
                  </button>
                </div>
              )}

              <ul class="clinician-index">
                {filteredClinicians.map((doc) => {
                  const chooseDoc = () => {
                    if (clinician?.id !== doc.id) {
                      setSelectedSlot(null);
                      setInvalidatedMessage(null);
                      autoPickedRef.current = false;
                    }
                    setClinician(doc);
                    setStep("time");
                  };
                  return (
                    <li
                      key={doc.id}
                      class="clinician-row"
                      data-active={clinician?.id === doc.id ? "true" : "false"}
                      tabIndex={0}
                      onClick={chooseDoc}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          chooseDoc();
                        }
                      }}
                    >
                      <ClinicianPortrait fullName={doc.fullName} size="md" />
                      <div>
                        <h2 class="clinician-row-title">{doc.fullName}</h2>
                        <p class="clinician-row-meta">
                          {doc.specialty} · {doc.location}
                        </p>
                        {doc.availableDays.length > 0 && <p class="clinician-row-meta">{doc.availableDays.join(", ")}</p>}
                      </div>
                      <button
                        type="button"
                        class="btn btn-secondary btn-sm clinician-row-action"
                        onClick={(e) => {
                          e.stopPropagation();
                          chooseDoc();
                        }}
                      >
                        Select
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {/* STEP 2: CHOOSE TIME */}
          {step === "time" && clinician && (
            <>
              <h1 class="booking-heading">
                Choose a <em>time</em>
              </h1>

              <div class="clinician-strip">
                <ClinicianPortrait fullName={clinician.fullName} size="md" />
                <div class="clinician-strip-info">
                  <h2 class="clinician-strip-name">{clinician.fullName}</h2>
                  <p class="clinician-strip-meta">
                    {clinician.specialty} · {duration} min · {clinician.location}
                  </p>
                </div>
                <button type="button" class="btn-link" onClick={() => setStep("clinician")}>
                  Change
                </button>
              </div>

              {/* Compact landscape clinic room + maker's plaque on mobile */}
              <div class="mobile-room-card">
                <RoomPlates minutes={displayMinutes} variant="arch" sizes="94vw" />
                <div class="mobile-room-plaque">
                  <SunArcDial minutes={displayMinutes} width={92} compact />
                  <div class="mobile-plaque-divider" aria-hidden="true" />
                  <div class="mobile-plaque-time tnum">{timeLabel(displayMinutes)}</div>
                </div>
              </div>

              {previewPartHint && (
                <div class="notice notice-info" style={{ padding: "10px 14px", fontSize: "0.86rem" }}>
                  <span>{previewPartHint}</span>
                </div>
              )}

              {invalidatedMessage && (
                <div class="notice notice-warning" role="status">
                  <span>{invalidatedMessage}</span>
                </div>
              )}

              {/* Month navigator + week strip */}
              <div>
                <div class="calendar-nav">
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label="Previous week"
                    disabled={weekStart <= startOfWeek(clinicToday)}
                    onClick={() => shiftWeek(-7)}
                  >
                    <ChevronLeftIcon size={20} />
                  </button>
                  <span class="calendar-month">{monthYear(selectedDate)}</span>
                  <button type="button" class="icon-btn" aria-label="Next week" onClick={() => shiftWeek(7)}>
                    <ChevronRightIcon size={20} />
                  </button>
                </div>
                <div class="calendar-month-jump">
                  <button
                    type="button"
                    class="btn btn-quiet btn-sm"
                    style={{ minHeight: "36px", fontSize: "0.8rem", color: "var(--muted)" }}
                    aria-label="Previous month"
                    disabled={selectedDate <= clinicToday}
                    onClick={() => shiftMonth(-1)}
                  >
                    ‹ Previous month
                  </button>
                  <button
                    type="button"
                    class="btn btn-quiet btn-sm"
                    style={{ minHeight: "36px", fontSize: "0.8rem", color: "var(--muted)" }}
                    aria-label="Next month"
                    onClick={() => shiftMonth(1)}
                  >
                    Next month ›
                  </button>
                </div>

                <div
                  class="week-strip"
                  role="tablist"
                  aria-label="Choose appointment day"
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                      e.preventDefault();
                      const delta = e.key === "ArrowRight" ? 1 : -1;
                      const nextDate = addDays(selectedDate, delta);
                      if (nextDate >= weekStart && nextDate <= addDays(weekStart, 6)) {
                        setSelectedDate(nextDate);
                        setSelectedSlot(null);
                        setInvalidatedMessage(null);
                      }
                    }
                  }}
                >
                  {Array.from({ length: 7 }, (_, idx) => {
                    const d = addDays(weekStart, idx);
                    const info = openings?.days.find((entry) => entry.date === d);
                    const status = info?.status ?? (d < clinicToday ? "past" : "open");
                    const isSelected = d === selectedDate;
                    return (
                      <button
                        key={d}
                        type="button"
                        role="tab"
                        class="day-cell"
                        tabIndex={isSelected ? 0 : -1}
                        aria-selected={isSelected}
                        data-status={status}
                        aria-label={`${fullDate(d)}${status === "open" ? `, ${info?.slots.length ?? 0} available times` : `, ${status}`}`}
                        onClick={() => {
                          setSelectedDate(d);
                          setSelectedSlot(null);
                          setInvalidatedMessage(null);
                          setJumpNotice(null);
                        }}
                      >
                        <span class="day-cell-weekday">{weekdayShort(d)}</span>
                        <span class="day-cell-num tnum">{dayNumber(d)}</span>
                        <span
                          class="day-cell-dot"
                          style={{ visibility: status === "open" ? "visible" : "hidden" }}
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Visit duration */}
              <div class="duration-bar">
                <span class="field-hint" style={{ fontWeight: 600, color: "var(--ink)" }}>
                  Visit length
                </span>
                <div class="duration-options" role="group" aria-label="Visit duration in minutes">
                  {DURATIONS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      class="duration-btn tnum"
                      aria-pressed={duration === mins}
                      onClick={() => {
                        setDuration(mins);
                        setSelectedSlot(null);
                      }}
                    >
                      {mins} min
                    </button>
                  ))}
                </div>
              </div>

              {/* Slot list */}
              {openingsError && (
                <div class="notice notice-error" role="alert">
                  <div>
                    <strong>Could not load available times.</strong> {openingsError.message}
                    {openingsError.requestId && <span class="notice-ref">Reference: {openingsError.requestId}</span>}
                  </div>
                </div>
              )}

              {openingsLoading && (
                <p class="field-hint" role="status" aria-live="polite">
                  Checking free {duration}-minute times for {longDate(selectedDate)}…
                </p>
              )}

              {!openingsLoading && !openingsError && activeDay && activeDay.slots.length === 0 && (
                <div class="empty-state" style={{ padding: "22px" }}>
                  <h3>
                    {openings && !openings.hoursPublished
                      ? `${clinician.fullName} has no published clinic hours yet`
                      : activeDay.status === "past"
                        ? "That date is in the past"
                        : activeDay.status === "full"
                          ? `All ${duration}-minute times are booked on ${longDate(selectedDate)}`
                          : `${clinician.fullName} does not consult on ${longDate(selectedDate)}`}
                  </h3>
                  <p>Choose another day in the strip above, try a shorter duration, or jump to the next open day.</p>
                  <button type="button" class="btn btn-secondary btn-sm" onClick={jumpToNextOpenDay}>
                    Jump to next open day
                  </button>
                  {jumpNotice && (
                    <p class="field-hint" role="status" style={{ marginTop: "6px", color: "var(--ink)" }}>
                      {jumpNotice}
                    </p>
                  )}
                </div>
              )}

              {!openingsLoading &&
                groupedSlots.map((group) => (
                  <div key={group.label} class="slot-group">
                    <div class="slot-group-head">
                      <span class="slot-group-title">{group.label}</span>
                      <span class="slot-group-rule" aria-hidden="true" />
                      <span class="slot-group-zone">Melbourne time</span>
                    </div>
                    <div class="slot-grid">
                      {group.slots.map((slot) => {
                        const chosen = selectedSlot?.startAt === slot.startAt;
                        const slotMins = wallClock(slot.startAt, CLINIC_ZONE).minutes;
                        return (
                          <button
                            key={slot.startAt}
                            type="button"
                            class="slot-btn tnum"
                            aria-pressed={chosen}
                            onMouseEnter={() => setHoverMinutes(slotMins)}
                            onMouseLeave={() => setHoverMinutes(null)}
                            onClick={() => {
                              setSelectedSlot(slot);
                              setInvalidatedMessage(null);
                              setSubmitError(null);
                            }}
                          >
                            {timeLabel(slotMins)}
                            {chosen && <CheckIcon size={15} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}

              <div class="booking-action-bar">
                <button
                  type="button"
                  class="btn btn-primary btn-lg"
                  disabled={!selectedSlot}
                  onClick={() => {
                    setSubmitError(null);
                    setStep("review");
                  }}
                >
                  Review appointment
                  <ArrowRightIcon size={18} />
                </button>
                {!selectedSlot && (
                  <span class="field-hint" style={{ textAlign: "center" }}>
                    Select an available Melbourne time above to continue.
                  </span>
                )}
              </div>
            </>
          )}

          {/* STEP 3: REVIEW & IN-CONTEXT SIGN IN */}
          {step === "review" && clinician && selectedSlot && (
            <>
              <h1 class="booking-heading">
                Review <em>appointment</em>
              </h1>

              <ul class="review-ledger">
                <li>
                  <span class="review-ledger-label">Clinician</span>
                  <span>
                    <strong>{clinician.fullName}</strong> · {clinician.specialty}
                  </span>
                </li>
                <li>
                  <span class="review-ledger-label">Date</span>
                  <span>{fullDate(wallClock(selectedSlot.startAt, CLINIC_ZONE).date)}</span>
                </li>
                <li>
                  <span class="review-ledger-label">Time</span>
                  <span class="tnum">
                    <strong>{rangeLabel(selectedSlot.startAt, selectedSlot.endAt, CLINIC_ZONE)}</strong> (Melbourne · {duration} min)
                  </span>
                </li>
                <li>
                  <span class="review-ledger-label">Location</span>
                  <span>{clinician.location}, Melbourne</span>
                </li>
                {session && (
                  <li>
                    <span class="review-ledger-label">Patient</span>
                    <span>
                      {session.account.fullName || session.account.email} ({session.account.email})
                    </span>
                  </li>
                )}
              </ul>

              <div>
                <button type="button" class="btn-link" onClick={() => setStep("time")}>
                  Change time or clinician
                </button>
              </div>

              {!session ? (
                <AuthPanel
                  api={api}
                  contextNote="Sign in or create a fictional demo account to confirm this booking. Your selected clinician and time stay right here."
                  onAuthenticated={(newSession) => {
                    onAuthenticated(newSession);
                    setStatusMessage(`Signed in as ${newSession.account.fullName || newSession.account.email}. Ready to confirm.`);
                  }}
                />
              ) : (
                <div class="form-stack">
                  <div class="field">
                    <label for="booking-notes">Notes for the clinic (optional)</label>
                    <textarea
                      id="booking-notes"
                      class="textarea"
                      maxLength={400}
                      placeholder="Optional non-clinical note (e.g. first visit or preferred check-in)"
                      value={notes}
                      onInput={(e) => setNotes((e.currentTarget as HTMLTextAreaElement).value)}
                    />
                    <span class="field-hint">Synthetic demo environment — do not enter personal medical details.</span>
                  </div>

                  {submitError && (
                    <div class="notice notice-error" role="alert">
                      <div style={{ width: "100%" }}>
                        <strong>{submitError.message}</strong>
                        {submitError.requestId && <div class="notice-ref">Reference: {submitError.requestId}</div>}

                        {submitError.alternatives && submitError.alternatives.length > 0 && (
                          <div style={{ marginTop: "12px", display: "flex", flexWrap: "wrap", gap: "8px" }}>
                            {submitError.alternatives.map((alt) => {
                              const wall = wallClock(alt.startAt, CLINIC_ZONE);
                              return (
                                <button
                                  key={alt.startAt}
                                  type="button"
                                  class="quick-slot-btn tnum"
                                  onClick={() => {
                                    setSelectedSlot(alt);
                                    setSelectedDate(wall.date);
                                    setWeekStart(startOfWeek(wall.date));
                                    setSubmitError(null);
                                  }}
                                >
                                  {wall.date === selectedDate ? timeLabel(wall.minutes) : `${longDate(wall.date)} · ${timeLabel(wall.minutes)}`}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {submitError.uncertainNetwork && (
                          <div style={{ marginTop: "12px", display: "flex", flexWrap: "wrap", gap: "10px" }}>
                            <button type="button" class="btn btn-secondary btn-sm" onClick={confirmBooking}>
                              Retry safely (same key)
                            </button>
                            <button type="button" class="btn btn-quiet btn-sm" onClick={onOpenVisits}>
                              Check my visits first
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <button type="button" class="btn btn-primary btn-lg" disabled={submitting} onClick={confirmBooking}>
                    {submitting ? "Confirming appointment…" : "Confirm booking"}
                    {!submitting && <ArrowRightIcon size={18} />}
                  </button>
                </div>
              )}
            </>
          )}

          <div class="sr-only" role="status" aria-live="polite">
            {statusMessage}
          </div>
        </div>

        {/* Desktop right folio: tall clinic room + live sun arc + oversized selected time */}
        <aside class="booking-visual" aria-label="Selected time daylight preview">
          <div class="booking-room-frame">
            <RoomPlates minutes={displayMinutes} variant="tall" sizes="46vw" />
          </div>
          <div class="booking-dial-foot">
            <SunArcDial minutes={displayMinutes} width={176} />
            <div class="booking-dial-divider" aria-hidden="true" />
            <div class="booking-time-display">
              <div class="booking-time-big tnum" data-testid="booking-time-readout">
                {timeLabel(displayMinutes)}
              </div>
              <div class="booking-date-sub">
                {selectedSlot ? longDate(wallClock(selectedSlot.startAt, CLINIC_ZONE).date) : longDate(selectedDate)}
              </div>
              <div class="field-hint">
                {selectedSlot ? "Selected Melbourne slot" : "Daylight preview"}
              </div>
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}

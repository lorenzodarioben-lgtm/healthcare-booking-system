import { useEffect, useMemo, useState } from "preact/hooks";
import { createApiClient, humaneError, type Session } from "../lib/api";
import { downloadVisitIcs } from "../lib/ics";
import {
  CLINIC_ZONE,
  addDays,
  dayNumber,
  fullDate,
  longDate,
  minutesBetween,
  monthShort,
  monthYear,
  rangeLabel,
  startOfWeek,
  timeLabel,
  today,
  wallClock,
  weekdayShort
} from "../lib/time";
import type { Clinician, Opening, Openings, Visit } from "../lib/types";
import { ClinicianPortrait } from "../shared/ClinicianPortrait";
import { ArrowRightIcon, ArrowUpRightIcon, CalendarIcon, ChevronLeftIcon, ChevronRightIcon, HarbourMark } from "../shared/Icons";
import { Modal } from "../shared/Modal";
import { AppointmentPass } from "./AppointmentPass";

function melbourneGreeting(now = Date.now()) {
  const mins = wallClock(now, CLINIC_ZONE).minutes;
  if (mins < 720) return "Good morning";
  if (mins < 1050) return "Good afternoon";
  return "Good evening";
}

export function PatientPortal({
  api,
  session,
  onBookNew,
  onBookWithClinician,
  onSignOut,
  onGoHome
}: {
  api: ReturnType<typeof createApiClient>;
  session: Session;
  onBookNew: () => void;
  onBookWithClinician: (clinician: Clinician) => void;
  onSignOut: () => void;
  onGoHome: () => void;
}) {
  const [tab, setTab] = useState<"overview" | "appointments" | "care-team">("overview");
  const [historyFilter, setHistoryFilter] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const [visits, setVisits] = useState<Visit[]>([]);
  const [clinicians, setClinicians] = useState<Clinician[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId: string | null } | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // Manage / Reschedule state
  const [managingVisit, setManagingVisit] = useState<Visit | null>(null);
  const [rescheduleWeek, setRescheduleWeek] = useState<string>(() => startOfWeek(today(CLINIC_ZONE)));
  const [rescheduleDate, setRescheduleDate] = useState<string>(() => today(CLINIC_ZONE));
  const [rescheduleOpenings, setRescheduleOpenings] = useState<Openings | null>(null);
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  const [proposedSlot, setProposedSlot] = useState<Opening | null>(null);
  const [rescheduleBusy, setRescheduleBusy] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<{ message: string; requestId: string | null } | null>(null);

  // Cancel modal state
  const [cancelTarget, setCancelTarget] = useState<Visit | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [clockTick, setClockTick] = useState<number>(() => Date.now());

  const clinicToday = useMemo(() => today(CLINIC_ZONE), []);
  const clinicianById = useMemo(() => {
    const map = new Map<number, Clinician>();
    for (const c of clinicians) map.set(c.id, c);
    return map;
  }, [clinicians]);

  async function refreshAll(signal?: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const doctorsPromise = api.listDoctors({ pageSize: 100, sort: "nameAsc" }, signal);
      const allVisits: Visit[] = [];
      let page = 1;
      let totalPages = 1;
      do {
        const visitsRes = await api.listAppointments({ page, pageSize: 100, sort: "scheduledAtDesc" }, signal);
        allVisits.push(...visitsRes.data);
        totalPages = visitsRes.pagination?.totalPages ?? 1;
        page += 1;
      } while (page <= totalPages && page <= 5);
      const doctorsRes = await doctorsPromise;
      setVisits(allVisits);
      setClinicians(doctorsRes.data);
      setClockTick(Date.now());
      setLoading(false);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      const info = humaneError(err);
      setError({ message: info.message, requestId: info.requestId });
      setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    refreshAll(controller.signal);
    return () => controller.abort();
  }, [api, session.token]);

  // Refresh when returning to this tab (picks up staff reschedules smoothly without disturbing active modals/drafts)
  useEffect(() => {
    let controller: AbortController | null = null;
    const onVis = () => {
      if (document.visibilityState === "visible" && !managingVisit && !cancelTarget) {
        controller?.abort();
        controller = new AbortController();
        refreshAll(controller.signal);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      controller?.abort();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [api, session.token, managingVisit, cancelTarget]);

  // Load reschedule openings when managing a scheduled visit
  useEffect(() => {
    if (!managingVisit?.doctorId) return;
    const controller = new AbortController();
    setRescheduleLoading(true);
    setRescheduleError(null);
    const dur = managingVisit.startAt && managingVisit.endAt ? Math.max(15, Math.min(120, minutesBetween(managingVisit.startAt, managingVisit.endAt))) : 30;
    api
      .doctorOpenings(
        managingVisit.doctorId,
        { from: rescheduleWeek, to: addDays(rescheduleWeek, 6), duration: dur, excludeAppointmentId: managingVisit.id },
        controller.signal
      )
      .then((res) => {
        setRescheduleOpenings(res.data);
        setRescheduleLoading(false);
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        const info = humaneError(err);
        setRescheduleError({ message: info.message, requestId: info.requestId });
        setRescheduleLoading(false);
      });
    return () => controller.abort();
  }, [api, managingVisit?.id, managingVisit?.doctorId, rescheduleWeek]);

  const upcoming = useMemo(
    () =>
      visits
        .filter((v) => v.status === "Booked" && Date.parse(v.endAt || v.date) >= clockTick)
        .sort((a, b) => Date.parse(a.startAt || a.date) - Date.parse(b.startAt || b.date)),
    [visits, clockTick]
  );
  const past = useMemo(
    () =>
      visits
        .filter((v) => v.status === "Completed" || (v.status === "Booked" && Date.parse(v.endAt || v.date) < clockTick))
        .sort((a, b) => Date.parse(b.startAt || b.date) - Date.parse(a.startAt || a.date)),
    [visits, clockTick]
  );
  const cancelled = useMemo(
    () =>
      visits
        .filter((v) => v.status === "Cancelled")
        .sort((a, b) => Date.parse(b.startAt || b.date) - Date.parse(a.startAt || a.date)),
    [visits]
  );

  // Care team derived from clinicians the patient actually has a visit relationship with
  const careTeam = useMemo(() => {
    const ids = new Set<number>();
    for (const v of visits) if (v.doctorId) ids.add(v.doctorId);
    return Array.from(ids)
      .map((id) => clinicianById.get(id))
      .filter((c): c is Clinician => Boolean(c));
  }, [visits, clinicianById]);

  const primaryVisit = upcoming[0] ?? null;
  const laterUpcoming = upcoming.slice(1);
  const firstName = (session.account.fullName || session.account.email.split("@")[0]).split(" ")[0];
  const initials = (session.account.fullName || session.account.email)
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  function openManage(visit: Visit) {
    const start = visit.startAt || visit.date;
    const d = wallClock(start, CLINIC_ZONE).date;
    setManagingVisit(visit);
    setRescheduleOpenings(null);
    setRescheduleDate(d < clinicToday ? clinicToday : d);
    setRescheduleWeek(startOfWeek(d < clinicToday ? clinicToday : d));
    setProposedSlot(null);
    setRescheduleError(null);
  }

  async function commitReschedule() {
    if (!managingVisit || !proposedSlot || !managingVisit.doctorId) return;
    setRescheduleBusy(true);
    setRescheduleError(null);
    try {
      const res = await api.updateAppointment(managingVisit.id, {
        patientName: managingVisit.patientName,
        specialist: managingVisit.specialist,
        date: proposedSlot.startAt,
        status: "Booked",
        notes: managingVisit.notes || "",
        patientId: managingVisit.patientId ?? undefined,
        doctorId: managingVisit.doctorId,
        startAt: proposedSlot.startAt,
        endAt: proposedSlot.endAt
      });
      setVisits((prev) => prev.map((v) => (v.id === res.data.id ? res.data : v)));
      setManagingVisit(null);
      setProposedSlot(null);
      setRescheduleBusy(false);
      setAnnouncement("Appointment moved. Download an updated calendar file if you exported the earlier time.");
      refreshAll();
    } catch (err) {
      const info = humaneError(err);
      setRescheduleError({
        message:
          info.code === "APPOINTMENT_CONFLICT"
            ? "That new time was just taken. Your original appointment is unchanged — please pick another free slot."
            : `${info.message} Your original appointment is unchanged.`,
        requestId: info.requestId
      });
      setRescheduleBusy(false);
    }
  }

  async function commitCancel() {
    if (!cancelTarget) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      const res = await api.updateAppointment(cancelTarget.id, {
        patientName: cancelTarget.patientName,
        specialist: cancelTarget.specialist,
        date: cancelTarget.startAt || cancelTarget.date,
        status: "Cancelled",
        notes: cancelTarget.notes || "",
        patientId: cancelTarget.patientId ?? undefined,
        doctorId: cancelTarget.doctorId ?? undefined,
        startAt: cancelTarget.startAt ?? undefined,
        endAt: cancelTarget.endAt ?? undefined
      });
      setVisits((prev) => prev.map((v) => (v.id === res.data.id ? res.data : v)));
      if (managingVisit?.id === cancelTarget.id) setManagingVisit(null);
      setCancelTarget(null);
      setCancelBusy(false);
      setAnnouncement("Appointment cancelled and retained in your history.");
    } catch (err) {
      setCancelError(humaneError(err).message);
      setCancelBusy(false);
    }
  }

  const rescheduleDayObj = rescheduleOpenings?.days.find((d) => d.date === rescheduleDate) ?? null;

  return (
    <div class="patient-shell">
      <header class="site-header" style={{ borderBottom: "1px solid var(--rule-subtle)" }}>
        <button type="button" class="wordmark" style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }} onClick={onGoHome}>
          <HarbourMark size={38} />
          <span class="wordmark-text">Harbour Health</span>
        </button>

        <nav class="site-nav" aria-label="Patient portal sections">
          <div role="tablist" style={{ display: "contents" }}>
            <button type="button" role="tab" class="site-nav-btn" aria-selected={tab === "overview"} onClick={() => setTab("overview")}>
              Overview
            </button>
            <button type="button" role="tab" class="site-nav-btn" aria-selected={tab === "appointments"} onClick={() => setTab("appointments")}>
              Appointments
            </button>
            <button type="button" role="tab" class="site-nav-btn" aria-selected={tab === "care-team"} onClick={() => setTab("care-team")}>
              Care team
            </button>
          </div>
        </nav>

        <div class="site-header-actions">
          <span class="account-chip" style={{ cursor: "default" }} title={session.account.email}>
            <span class="account-chip-avatar" aria-hidden="true">
              {initials}
            </span>
            <span>{firstName}</span>
          </span>
          <button type="button" class="btn btn-quiet btn-sm" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </header>

      <main id="main-content" class="patient-main">
        {/* Mobile tab strip */}
        <div class="auth-tabs portal-mobile-tabs" role="tablist" aria-label="Patient sections">
          <button type="button" role="tab" class="auth-tab" aria-selected={tab === "overview"} onClick={() => setTab("overview")}>
            Overview
          </button>
          <button type="button" role="tab" class="auth-tab" aria-selected={tab === "appointments"} onClick={() => setTab("appointments")}>
            Appointments
          </button>
          <button type="button" role="tab" class="auth-tab" aria-selected={tab === "care-team"} onClick={() => setTab("care-team")}>
            Care team
          </button>
        </div>

        <div class="greeting-row">
          <div>
            <h1 class="greeting-title">
              {melbourneGreeting()}, <em>{firstName}.</em>
            </h1>
            <p class="field-hint" style={{ marginTop: "6px" }}>
              All appointment times shown in Melbourne time (Australia/Melbourne).
            </p>
          </div>
          <button type="button" class="btn btn-primary btn-pill" onClick={onBookNew}>
            Book a visit
            <ArrowUpRightIcon size={16} />
          </button>
        </div>

        {announcement && (
          <div class="notice notice-info" role="status" aria-live="polite">
            <span>{announcement}</span>
            <button type="button" class="btn btn-quiet btn-sm" onClick={() => setAnnouncement("")}>
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div class="notice notice-error" role="alert">
            <div>
              <strong>Could not load your visits.</strong> {error.message}
              {error.requestId && <span class="notice-ref">Reference: {error.requestId}</span>}
            </div>
            <button type="button" class="btn btn-secondary btn-sm" onClick={() => refreshAll()}>
              Retry
            </button>
          </div>
        )}

        {/* Inline Manage / Reschedule panel */}
        {managingVisit && (
          <section class="manage-panel" aria-labelledby="manage-visit-heading">
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
              <div>
                <h2 id="manage-visit-heading" class="overview-heading" style={{ margin: 0 }}>
                  Manage visit
                </h2>
                <p class="field-hint" style={{ margin: "4px 0 0" }}>
                  Your existing appointment remains held until a new time is accepted.
                </p>
              </div>
              <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                <button type="button" class="btn btn-danger-outline btn-sm" onClick={() => setCancelTarget(managingVisit)}>
                  Cancel visit
                </button>
                <button type="button" class="btn btn-quiet btn-sm" onClick={() => setManagingVisit(null)}>
                  Close
                </button>
              </div>
            </div>

            <div class="compare-times">
              <div class="compare-box">
                <span class="field-hint" style={{ fontWeight: 600 }}>
                  Current appointment
                </span>
                <div style={{ marginTop: "6px", fontWeight: 600 }}>
                  {fullDate(wallClock(managingVisit.startAt || managingVisit.date, CLINIC_ZONE).date)}
                </div>
                <div class="tnum">
                  {managingVisit.startAt && managingVisit.endAt
                    ? rangeLabel(managingVisit.startAt, managingVisit.endAt, CLINIC_ZONE)
                    : timeLabel(wallClock(managingVisit.date, CLINIC_ZONE).minutes)}
                </div>
                <div class="field-hint">
                  {managingVisit.doctorId ? clinicianById.get(managingVisit.doctorId)?.fullName : managingVisit.specialist}
                </div>
              </div>

              <div class="compare-box" data-proposed={proposedSlot ? "true" : "false"}>
                <span class="field-hint" style={{ fontWeight: 600 }}>
                  Proposed new time
                </span>
                {proposedSlot ? (
                  <>
                    <div style={{ marginTop: "6px", fontWeight: 600 }}>
                      {fullDate(wallClock(proposedSlot.startAt, CLINIC_ZONE).date)}
                    </div>
                    <div class="tnum">{rangeLabel(proposedSlot.startAt, proposedSlot.endAt, CLINIC_ZONE)}</div>
                    <div class="field-hint">Melbourne time</div>
                  </>
                ) : (
                  <p class="field-hint" style={{ marginTop: "6px" }}>
                    Pick a day and time below to compare before moving.
                  </p>
                )}
              </div>
            </div>

            {managingVisit.doctorId ? (
              <>
                <div class="calendar-nav">
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label="Previous week"
                    disabled={rescheduleWeek <= startOfWeek(clinicToday)}
                    onClick={() => {
                      setRescheduleWeek(addDays(rescheduleWeek, -7));
                      setRescheduleDate(addDays(rescheduleDate, -7));
                    }}
                  >
                    <ChevronLeftIcon size={18} />
                  </button>
                  <span class="calendar-month">{monthYear(rescheduleDate)}</span>
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label="Next week"
                    onClick={() => {
                      setRescheduleWeek(addDays(rescheduleWeek, 7));
                      setRescheduleDate(addDays(rescheduleDate, 7));
                    }}
                  >
                    <ChevronRightIcon size={18} />
                  </button>
                </div>

                <div class="week-strip" role="tablist" aria-label="Choose new day">
                  {Array.from({ length: 7 }, (_, i) => {
                    const d = addDays(rescheduleWeek, i);
                    const info = rescheduleOpenings?.days.find((day) => day.date === d);
                    const status = info?.status ?? (d < clinicToday ? "past" : "open");
                    return (
                      <button
                        key={d}
                        type="button"
                        role="tab"
                        class="day-cell"
                        tabIndex={d === rescheduleDate ? 0 : -1}
                        aria-selected={d === rescheduleDate}
                        aria-label={`${fullDate(d)}${status === "open" ? `, ${info?.slots.length ?? 0} available times` : `, ${status}`}`}
                        data-status={status}
                        onClick={() => {
                          setRescheduleDate(d);
                          setProposedSlot(null);
                        }}
                      >
                        <span class="day-cell-weekday">{weekdayShort(d)}</span>
                        <span class="day-cell-num tnum">{dayNumber(d)}</span>
                        <span class="day-cell-dot" style={{ visibility: status === "open" ? "visible" : "hidden" }} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>

                {rescheduleLoading && <p class="field-hint">Loading available times…</p>}

                {!rescheduleLoading && rescheduleDayObj && rescheduleDayObj.slots.length === 0 && (
                  <p class="field-hint">No open slots on {longDate(rescheduleDate)}. Try another day above.</p>
                )}

                {!rescheduleLoading && rescheduleDayObj && rescheduleDayObj.slots.length > 0 && (
                  <div class="slot-grid">
                    {rescheduleDayObj.slots.map((slot) => {
                      const isCurrent = slot.startAt === managingVisit.startAt;
                      return (
                        <button
                          key={slot.startAt}
                          type="button"
                          class="slot-btn tnum"
                          disabled={isCurrent}
                          aria-pressed={proposedSlot?.startAt === slot.startAt}
                          onClick={() => setProposedSlot(slot)}
                        >
                          {timeLabel(wallClock(slot.startAt, CLINIC_ZONE).minutes)}
                          {isCurrent ? " (current)" : ""}
                        </button>
                      );
                    })}
                  </div>
                )}

                {rescheduleError && (
                  <div class="notice notice-error" role="alert">
                    <div>
                      {rescheduleError.message}
                      {rescheduleError.requestId && <span class="notice-ref">Reference: {rescheduleError.requestId}</span>}
                    </div>
                  </div>
                )}

                <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", justifyContent: "flex-end" }}>
                  <button type="button" class="btn btn-secondary" onClick={() => setManagingVisit(null)}>
                    Keep current time
                  </button>
                  <button type="button" class="btn btn-primary" disabled={!proposedSlot || rescheduleBusy} onClick={commitReschedule}>
                    {rescheduleBusy ? "Moving appointment…" : "Confirm new time"}
                  </button>
                </div>
              </>
            ) : (
              <p class="field-hint">This legacy visit is not linked to a clinician schedule. You can cancel it or book a fresh visit.</p>
            )}
          </section>
        )}

        {/* TAB: OVERVIEW */}
        {tab === "overview" && (
          <>
            {loading && visits.length === 0 ? (
              <p class="field-hint" role="status" aria-live="polite">
                Loading your appointments…
              </p>
            ) : primaryVisit ? (
              <AppointmentPass
                visit={primaryVisit}
                clinician={primaryVisit.doctorId ? clinicianById.get(primaryVisit.doctorId) : null}
                onManage={() => openManage(primaryVisit)}
                onAfterExport={() => setAnnouncement("Calendar file downloaded (.ics).")}
              />
            ) : (
              <div class="empty-state">
                <h2>No upcoming appointments</h2>
                <p>
                  {cancelled.length > 0 || past.length > 0
                    ? "Your past and cancelled visits remain available under Appointments. Ready to schedule your next visit?"
                    : "When you book a time at Harbour Clinic, your illustrated appointment pass will appear right here."}
                </p>
                <button type="button" class="btn btn-primary" onClick={onBookNew}>
                  Find a time
                  <ArrowRightIcon size={16} />
                </button>
              </div>
            )}

            <div class="overview-grid">
              <section aria-labelledby="upcoming-heading">
                <h2 id="upcoming-heading" class="overview-heading">
                  Upcoming
                </h2>
                {laterUpcoming.length === 0 ? (
                  <p class="field-hint">
                    {primaryVisit ? "No further visits scheduled after your next appointment." : "Nothing upcoming yet."}
                  </p>
                ) : (
                  <ul class="visit-list">
                    {laterUpcoming.map((visit) => {
                      const wall = wallClock(visit.startAt || visit.date, CLINIC_ZONE);
                      const doc = visit.doctorId ? clinicianById.get(visit.doctorId) : null;
                      return (
                        <li key={visit.id} class="visit-row">
                          <div class="visit-date-col">
                            <span class="visit-date-wd">{weekdayShort(wall.date)}</span>
                            <span class="visit-date-md tnum">
                              {dayNumber(wall.date)} {monthShort(wall.date).toUpperCase()}
                            </span>
                          </div>
                          <div class="visit-row-main">
                            <strong>{doc ? doc.fullName : visit.specialist}</strong>
                            <span class="visit-row-sub tnum">
                              {visit.specialist} ·{" "}
                              {visit.startAt && visit.endAt
                                ? rangeLabel(visit.startAt, visit.endAt, CLINIC_ZONE)
                                : timeLabel(wall.minutes)}
                            </span>
                          </div>
                          <button type="button" class="btn btn-quiet btn-sm visit-row-action" onClick={() => openManage(visit)}>
                            Manage <ArrowRightIcon size={15} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section aria-labelledby="care-team-heading">
                <h2 id="care-team-heading" class="overview-heading">
                  Your care team
                </h2>
                {careTeam.length === 0 ? (
                  <div class="empty-state" style={{ padding: "22px" }}>
                    <p>Clinicians you book with will appear here for quick rebooking.</p>
                    <button type="button" class="btn btn-secondary btn-sm" onClick={onBookNew}>
                      Browse clinic directory
                    </button>
                  </div>
                ) : (
                  <ul class="care-team-list">
                    {careTeam.map((doc) => (
                      <li key={doc.id} class="care-team-row">
                        <ClinicianPortrait fullName={doc.fullName} size="sm" />
                        <div>
                          <strong style={{ display: "block", fontSize: "0.98rem" }}>{doc.fullName}</strong>
                          <span class="visit-row-sub">{doc.specialty}</span>
                        </div>
                        <button type="button" class="btn btn-secondary btn-sm" onClick={() => onBookWithClinician(doc)}>
                          <CalendarIcon size={15} />
                          Book with {doc.fullName.replace(/^Dr\.?\s+\S+\s+/, "Dr ")}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}

        {/* TAB: ALL APPOINTMENTS */}
        {tab === "appointments" && (
          <section aria-labelledby="all-appointments-heading">
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "12px", marginBottom: "20px" }}>
              <h2 id="all-appointments-heading" class="overview-heading" style={{ margin: 0 }}>
                All appointments
              </h2>
              <div
                class="specialty-chips"
                role="tablist"
                aria-label="Filter appointments"
                onKeyDown={(e) => {
                  const order: ("upcoming" | "past" | "cancelled")[] = ["upcoming", "past", "cancelled"];
                  const idx = order.indexOf(historyFilter);
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    setHistoryFilter(order[(idx + 1) % order.length]);
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setHistoryFilter(order[(idx + order.length - 1) % order.length]);
                  }
                }}
              >
                <button type="button" role="tab" class="chip" tabIndex={historyFilter === "upcoming" ? 0 : -1} aria-selected={historyFilter === "upcoming"} onClick={() => setHistoryFilter("upcoming")}>
                  Upcoming ({upcoming.length})
                </button>
                <button type="button" role="tab" class="chip" tabIndex={historyFilter === "past" ? 0 : -1} aria-selected={historyFilter === "past"} onClick={() => setHistoryFilter("past")}>
                  Past ({past.length})
                </button>
                <button type="button" role="tab" class="chip" tabIndex={historyFilter === "cancelled" ? 0 : -1} aria-selected={historyFilter === "cancelled"} onClick={() => setHistoryFilter("cancelled")}>
                  Cancelled ({cancelled.length})
                </button>
              </div>
            </div>

            {(() => {
              const list = historyFilter === "upcoming" ? upcoming : historyFilter === "past" ? past : cancelled;
              if (list.length === 0) {
                return (
                  <div class="empty-state">
                    <h3>No {historyFilter} appointments</h3>
                    <p>{historyFilter === "upcoming" ? "Book a visit whenever you need one." : "Nothing recorded here yet."}</p>
                  </div>
                );
              }
              return (
                <ul class="visit-list">
                  {list.map((visit) => {
                    const wall = wallClock(visit.startAt || visit.date, CLINIC_ZONE);
                    const doc = visit.doctorId ? clinicianById.get(visit.doctorId) : null;
                    return (
                      <li key={visit.id} class="visit-row">
                        <div class="visit-date-col">
                          <span class="visit-date-wd">{weekdayShort(wall.date)}</span>
                          <span class="visit-date-md tnum">
                            {dayNumber(wall.date)} {monthShort(wall.date).toUpperCase()}
                          </span>
                        </div>
                        <div class="visit-row-main">
                          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px" }}>
                            <strong>{doc ? doc.fullName : visit.specialist}</strong>
                            <span class={`status-pill status-${visit.status.toLowerCase()}`}>
                              {visit.status === "Booked" ? "Confirmed" : visit.status}
                            </span>
                          </div>
                          <span class="visit-row-sub tnum">
                            {visit.specialist} ·{" "}
                            {visit.startAt && visit.endAt ? rangeLabel(visit.startAt, visit.endAt, CLINIC_ZONE) : timeLabel(wall.minutes)}
                            {doc?.location ? ` · ${doc.location}` : ""}
                          </span>
                        </div>
                        <div class="visit-row-action" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                          {historyFilter === "upcoming" && visit.status === "Booked" && (
                            <>
                              <button type="button" class="btn btn-secondary btn-sm" onClick={() => openManage(visit)}>
                                Manage
                              </button>
                              <button
                                type="button"
                                class="btn btn-quiet btn-sm"
                                onClick={() => {
                                  downloadVisitIcs(visit, doc);
                                  setAnnouncement("Calendar file downloaded (.ics).");
                                }}
                              >
                                .ics
                              </button>
                            </>
                          )}
                          {(historyFilter !== "upcoming" || visit.status !== "Booked") && doc && (
                            <button type="button" class="btn btn-secondary btn-sm" onClick={() => onBookWithClinician(doc)}>
                              Book again
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              );
            })()}
          </section>
        )}

        {/* TAB: CARE TEAM & CLINIC DIRECTORY */}
        {tab === "care-team" && (
          <div class="overview-grid">
            <section>
              <h2 class="overview-heading">Your care team</h2>
              {careTeam.length === 0 ? (
                <p class="field-hint">No past or upcoming clinician relationships yet.</p>
              ) : (
                <ul class="care-team-list">
                  {careTeam.map((doc) => (
                    <li key={doc.id} class="care-team-row">
                      <ClinicianPortrait fullName={doc.fullName} size="md" />
                      <div>
                        <strong>{doc.fullName}</strong>
                        <div class="visit-row-sub">
                          {doc.specialty} · {doc.location}
                        </div>
                      </div>
                      <button type="button" class="btn btn-primary btn-sm" onClick={() => onBookWithClinician(doc)}>
                        Book visit
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section>
              <h2 class="overview-heading">Available at Harbour Health</h2>
              <ul class="care-team-list">
                {clinicians.map((doc) => (
                  <li key={doc.id} class="care-team-row">
                    <ClinicianPortrait fullName={doc.fullName} size="sm" />
                    <div>
                      <strong>{doc.fullName}</strong>
                      <div class="visit-row-sub">
                        {doc.specialty} · {doc.location}
                      </div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" onClick={() => onBookWithClinician(doc)}>
                      Find a time
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </main>

      <Modal open={Boolean(cancelTarget)} title="Cancel this appointment?" onClose={() => !cancelBusy && setCancelTarget(null)}>
        {cancelTarget && (
          <>
            <p style={{ margin: "0 0 12px", color: "var(--muted)" }}>
              You are about to cancel your visit on{" "}
              <strong style={{ color: "var(--ink)" }}>
                {fullDate(wallClock(cancelTarget.startAt || cancelTarget.date, CLINIC_ZONE).date)}
              </strong>{" "}
              at{" "}
              <strong class="tnum" style={{ color: "var(--ink)" }}>
                {cancelTarget.startAt && cancelTarget.endAt
                  ? rangeLabel(cancelTarget.startAt, cancelTarget.endAt, CLINIC_ZONE)
                  : timeLabel(wallClock(cancelTarget.date, CLINIC_ZONE).minutes)}
              </strong>{" "}
              with{" "}
              <strong style={{ color: "var(--ink)" }}>
                {(cancelTarget.doctorId && clinicianById.get(cancelTarget.doctorId)?.fullName) || cancelTarget.specialist}
              </strong>
              .
            </p>
            <p class="field-hint" style={{ margin: 0 }}>
              This frees the slot immediately and marks the visit as Cancelled in your history. If you need another time instead, you can book a new appointment afterwards.
            </p>
            {cancelError && (
              <div class="notice notice-error" role="alert" style={{ marginTop: "14px" }}>
                {cancelError}
              </div>
            )}
            <div class="modal-actions">
              <button type="button" class="btn btn-secondary" disabled={cancelBusy} onClick={() => setCancelTarget(null)}>
                Keep appointment
              </button>
              <button type="button" class="btn btn-danger" disabled={cancelBusy} onClick={commitCancel}>
                {cancelBusy ? "Cancelling…" : "Cancel visit"}
              </button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}

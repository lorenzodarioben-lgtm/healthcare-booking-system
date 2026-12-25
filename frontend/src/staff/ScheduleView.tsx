import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { createApiClient, humaneError, randomIdempotencyKey } from "../lib/api";
import {
  CLINIC_ZONE,
  addDays,
  dayBounds,
  fullDate,
  instantOf,
  minutesBetween,
  passDate,
  rangeLabel,
  shortDate,
  startOfWeek,
  timeLabel,
  today,
  wallClock,
  weekday
} from "../lib/time";
import type { Clinician, Opening, Openings, Patient, Visit, WeeklyWindow } from "../lib/types";
import { ClinicianPortrait } from "../shared/ClinicianPortrait";
import {
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  MapPinIcon,
  StethoscopeIcon,
  UserIcon
} from "../shared/Icons";
import { Modal } from "../shared/Modal";

const PX_PER_MIN = 1.65;
const DEFAULT_START_MIN = 480; // 8:00 am
const DEFAULT_END_MIN = 1140; // 7:00 pm

function parseHHMM(value: string) {
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

function melbourneZoneShort(date: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-AU", { timeZone: CLINIC_ZONE, timeZoneName: "short" }).formatToParts(Date.parse(`${date}T02:00:00Z`));
    return parts.find((p) => p.type === "timeZoneName")?.value ?? "AEST/DT";
  } catch {
    return "AEST/DT";
  }
}

function layoutColumnVisits(colVisits: Visit[]) {
  const entries = colVisits
    .map((visit) => {
      const startMin = wallClock(visit.startAt || visit.date, CLINIC_ZONE).minutes;
      const dur = visit.startAt && visit.endAt ? Math.max(15, minutesBetween(visit.startAt, visit.endAt)) : 30;
      return { visit, startMin, endMin: startMin + dur, dur, col: 0, totalCols: 1 };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  let cluster: typeof entries = [];
  let clusterEnd = -1;
  const finishCluster = () => {
    if (!cluster.length) return;
    const laneEnds: number[] = [];
    for (const item of cluster) {
      let placed = laneEnds.findIndex((end) => end <= item.startMin);
      if (placed === -1) {
        placed = laneEnds.length;
        laneEnds.push(item.endMin);
      } else {
        laneEnds[placed] = item.endMin;
      }
      item.col = placed;
    }
    const cols = Math.max(1, laneEnds.length);
    for (const item of cluster) item.totalCols = cols;
    cluster = [];
    clusterEnd = -1;
  };
  for (const item of entries) {
    if (cluster.length && item.startMin >= clusterEnd) finishCluster();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  finishCluster();
  return entries;
}

export function ScheduleView({
  api,
  clinicians,
  selectedDate,
  onDateChange,
  selectedVisitId,
  selectedVisitDoctorId = null,
  onSelectVisitId,
  newBookingOpen,
  onCloseNewBooking,
  refreshTrigger
}: {
  api: ReturnType<typeof createApiClient>;
  clinicians: Clinician[];
  selectedDate: string;
  onDateChange: (date: string) => void;
  selectedVisitId: number | null;
  selectedVisitDoctorId?: number | null;
  onSelectVisitId: (id: number | null) => void;
  newBookingOpen: boolean;
  onCloseNewBooking: () => void;
  refreshTrigger: number;
}) {
  const clinicToday = useMemo(() => today(CLINIC_ZONE), []);
  const [viewMode, setViewMode] = useState<"day" | "week">("day");
  const [visibleDoctorIds, setVisibleDoctorIds] = useState<number[]>([]);
  const [weekDoctorId, setWeekDoctorId] = useState<number | null>(null);
  const [mobileDoctorId, setMobileDoctorId] = useState<number | "all">("all");

  const [visits, setVisits] = useState<Visit[]>([]);
  const [availabilityMap, setAvailabilityMap] = useState<Record<number, WeeklyWindow[]>>({});
  const [loading, setLoading] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: "info" | "error"; text: string; requestId?: string | null } | null>(null);

  // Explicit reschedule state inside inspector
  const [rescheduleMode, setRescheduleMode] = useState(false);
  const [moveDate, setMoveDate] = useState(selectedDate);
  const [moveOpenings, setMoveOpenings] = useState<Openings | null>(null);
  const [moveLoading, setMoveLoading] = useState(false);
  const [proposedMove, setProposedMove] = useState<Opening | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);

  // Pointer drag-to-reschedule state
  const [dragState, setDragState] = useState<{
    visit: Visit;
    targetDate: string;
    startMin: number;
    durationMin: number;
  } | null>(null);
  const [pendingDragConfirm, setPendingDragConfirm] = useState<{
    visit: Visit;
    startAt: string;
    endAt: string;
  } | null>(null);
  const laneRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);

  // Clean up any active global pointer drag listeners if component unmounts mid-drag
  useEffect(() => () => dragCleanupRef.current?.(), []);

  // When Cmd+K picks a visit for a clinician not active in Week view, switch week clinician
  useEffect(() => {
    if (selectedVisitDoctorId) {
      setWeekDoctorId(selectedVisitDoctorId);
      setVisibleDoctorIds((prev) => (prev.length && !prev.includes(selectedVisitDoctorId) ? [...prev, selectedVisitDoctorId] : prev));
    }
  }, [selectedVisitDoctorId]);

  // New booking modal state
  const [patients, setPatients] = useState<Patient[]>([]);
  const [newPatientId, setNewPatientId] = useState<number | "">("");
  const [newDoctorId, setNewDoctorId] = useState<number | "">("");
  const [newDate, setNewDate] = useState<string>(selectedDate);
  const [newDuration, setNewDuration] = useState<number>(30);
  const [newSlots, setNewSlots] = useState<Opening[]>([]);
  const [newSelectedSlot, setNewSelectedSlot] = useState<Opening | null>(null);
  const [newNotes, setNewNotes] = useState("");
  const [newBusy, setNewBusy] = useState(false);
  const [newError, setNewError] = useState<string | null>(null);

  // Default visible clinicians to first 3 (or all if fewer)
  useEffect(() => {
    if (clinicians.length === 0) return;
    setVisibleDoctorIds((prev) => (prev.length ? prev : clinicians.slice(0, 3).map((c) => c.id)));
    setWeekDoctorId((prev) => prev ?? clinicians[0].id);
    setNewDoctorId((prev) => prev || clinicians[0].id);
  }, [clinicians]);

  const activeDoctors = useMemo(() => {
    if (visibleDoctorIds.length === 0) return clinicians.slice(0, 3);
    return clinicians.filter((c) => visibleDoctorIds.includes(c.id));
  }, [clinicians, visibleDoctorIds]);

  // Load weekly availability for all visible clinicians
  useEffect(() => {
    const controller = new AbortController();
    Promise.all(
      clinicians.map((doc) =>
        api
          .getAvailability(doc.id, controller.signal)
          .then((res) => [doc.id, res.data] as const)
          .catch(() => [doc.id, [] as WeeklyWindow[]] as const)
      )
    ).then((entries) => {
      if (controller.signal.aborted) return;
      const next: Record<number, WeeklyWindow[]> = {};
      for (const [id, wins] of entries) next[id] = wins;
      setAvailabilityMap(next);
    });
    return () => controller.abort();
  }, [api, clinicians, refreshTrigger]);

  // Fetch ALL visits for the displayed day or week (paginated cleanly across bounded range)
  async function loadVisits(signal?: AbortSignal) {
    setSyncError(null);
    const bounds = viewMode === "day" ? dayBounds(selectedDate, 1, CLINIC_ZONE) : dayBounds(startOfWeek(selectedDate), 7, CLINIC_ZONE);
    try {
      const all: Visit[] = [];
      let page = 1;
      let totalPages = 1;
      do {
        const res = await api.listAppointments(
          {
            page,
            pageSize: 100,
            from: bounds.from,
            to: bounds.to,
            doctorId: viewMode === "week" && weekDoctorId ? weekDoctorId : undefined,
            sort: "scheduledAtAsc"
          },
          signal
        );
        all.push(...res.data);
        totalPages = res.pagination?.totalPages ?? 1;
        page += 1;
      } while (page <= totalPages && page <= 5);

      setVisits(all);
      setLastSyncedAt(Date.now());
      setLoading(false);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setSyncError(humaneError(err).message);
      setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    loadVisits(controller.signal);
    return () => controller.abort();
  }, [api, selectedDate, viewMode, weekDoctorId, refreshTrigger]);

  // Bounded visibility-aware polling (15s while visible, pauses when hidden, preserves drafts)
  useEffect(() => {
    let timer: number | null = null;
    const poll = () => {
      if (document.visibilityState === "visible" && !rescheduleMode && !dragState && !newBookingOpen) {
        loadVisits();
      }
    };
    const start = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = window.setInterval(poll, 15_000);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        poll();
        start();
      } else if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      if (timer !== null) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [api, selectedDate, viewMode, weekDoctorId, rescheduleMode, dragState, newBookingOpen]);

  const selectedVisit = visits.find((v) => v.id === selectedVisitId) ?? null;

  // Reset inspector sub-states when selection changes or visits finish loading
  useEffect(() => {
    setRescheduleMode(false);
    setProposedMove(null);
    setCancelConfirm(false);
  }, [selectedVisitId]);

  useEffect(() => {
    if (selectedVisit) {
      setMoveDate(wallClock(selectedVisit.startAt || selectedVisit.date, CLINIC_ZONE).date);
    }
  }, [selectedVisit?.id, selectedVisit?.startAt]);

  // Load openings for explicit reschedule inside inspector
  useEffect(() => {
    if (!rescheduleMode || !selectedVisit?.doctorId || !moveDate) return;
    const controller = new AbortController();
    setMoveLoading(true);
    const dur = selectedVisit.startAt && selectedVisit.endAt ? Math.max(15, Math.min(120, minutesBetween(selectedVisit.startAt, selectedVisit.endAt))) : 30;
    api
      .doctorOpenings(
        selectedVisit.doctorId,
        { from: moveDate, to: moveDate, duration: dur, excludeAppointmentId: selectedVisit.id },
        controller.signal
      )
      .then((res) => {
        setMoveOpenings(res.data);
        setMoveLoading(false);
      })
      .catch(() => setMoveLoading(false));
    return () => controller.abort();
  }, [api, rescheduleMode, selectedVisit?.id, selectedVisit?.doctorId, moveDate]);

  // Load patients + free slots when New Booking modal opens
  useEffect(() => {
    if (!newBookingOpen) return;
    const controller = new AbortController();
    setNewDate(selectedDate < clinicToday ? clinicToday : selectedDate);
    setNewError(null);
    setNewSelectedSlot(null);
    api
      .listPatients({ pageSize: 100, sort: "nameAsc" }, controller.signal)
      .then((res) => {
        setPatients(res.data);
        if (res.data.length && !newPatientId) setNewPatientId(res.data[0].id);
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        setNewError(humaneError(err).message);
      });
    return () => controller.abort();
  }, [api, newBookingOpen]);

  useEffect(() => {
    if (!newBookingOpen || !newDoctorId || !newDate) return;
    const controller = new AbortController();
    api
      .doctorOpenings(Number(newDoctorId), { from: newDate, to: newDate, duration: newDuration }, controller.signal)
      .then((res) => {
        setNewSlots(res.data.days[0]?.slots ?? []);
        setNewSelectedSlot(null);
      })
      .catch(() => setNewSlots([]));
    return () => controller.abort();
  }, [api, newBookingOpen, newDoctorId, newDate, newDuration]);

  // Compute vertical time bounds to always include visible visits & published clinician windows
  const { gridStartMin, gridEndMin } = useMemo(() => {
    let minM = DEFAULT_START_MIN;
    let maxM = DEFAULT_END_MIN;
    for (const v of visits) {
      const s = wallClock(v.startAt || v.date, CLINIC_ZONE).minutes;
      const e = v.endAt ? wallClock(v.endAt, CLINIC_ZONE).minutes : s + 30;
      if (s < minM) minM = Math.floor(s / 60) * 60;
      if (e > maxM) maxM = Math.ceil(e / 60) * 60;
    }
    const relevantDocs = viewMode === "day" ? activeDoctors.map((d) => d.id) : weekDoctorId ? [weekDoctorId] : [];
    for (const docId of relevantDocs) {
      for (const w of availabilityMap[docId] ?? []) {
        const s = parseHHMM(w.startTime);
        const e = parseHHMM(w.endTime);
        if (s < minM) minM = Math.floor(s / 60) * 60;
        if (e > maxM) maxM = Math.ceil(e / 60) * 60;
      }
    }
    return { gridStartMin: Math.max(360, minM), gridEndMin: Math.min(1380, Math.max(maxM, minM + 360)) };
  }, [visits, availabilityMap, activeDoctors, viewMode, weekDoctorId]);

  const totalHeight = (gridEndMin - gridStartMin) * PX_PER_MIN;
  const nowWall = wallClock(Date.now(), CLINIC_ZONE);

  async function applyVisitUpdate(
    visit: Visit,
    patch: { status?: Visit["status"]; startAt?: string; endAt?: string },
    successText: string
  ) {
    setActionBusy(true);
    setBanner(null);
    const startAt = patch.startAt ?? visit.startAt ?? visit.date;
    const endAt = patch.endAt ?? visit.endAt ?? undefined;
    try {
      const res = await api.updateAppointment(visit.id, {
        patientName: visit.patientName,
        specialist: visit.specialist,
        date: startAt,
        status: patch.status ?? visit.status,
        notes: visit.notes || "",
        patientId: visit.patientId ?? undefined,
        doctorId: visit.doctorId ?? undefined,
        startAt: visit.doctorId ? startAt : undefined,
        endAt: visit.doctorId ? endAt : undefined
      });
      setVisits((prev) => prev.map((v) => (v.id === res.data.id ? res.data : v)));
      setRescheduleMode(false);
      setProposedMove(null);
      setPendingDragConfirm(null);
      setCancelConfirm(false);
      setActionBusy(false);
      setBanner({ kind: "info", text: successText });
      loadVisits();
    } catch (err) {
      const info = humaneError(err);
      setActionBusy(false);
      setPendingDragConfirm(null);
      setBanner({
        kind: "error",
        text:
          info.code === "APPOINTMENT_CONFLICT"
            ? "Could not move visit: that slot is already occupied. The original booking has been preserved."
            : `${info.message} Original visit preserved.`,
        requestId: info.requestId
      });
      loadVisits();
    }
  }

  async function createStaffBooking(event: Event) {
    event.preventDefault();
    if (!newPatientId || !newDoctorId || !newSelectedSlot) return;
    const pat = patients.find((p) => p.id === Number(newPatientId));
    const doc = clinicians.find((d) => d.id === Number(newDoctorId));
    if (!pat || !doc) return;
    setNewBusy(true);
    setNewError(null);
    try {
      const res = await api.createAppointment(
        {
          patientName: pat.fullName,
          specialist: doc.specialty,
          date: newSelectedSlot.startAt,
          status: "Booked",
          notes: newNotes.trim(),
          patientId: pat.id,
          doctorId: doc.id,
          startAt: newSelectedSlot.startAt,
          endAt: newSelectedSlot.endAt
        },
        randomIdempotencyKey()
      );
      setNewBusy(false);
      setNewNotes("");
      onCloseNewBooking();
      onDateChange(wallClock(res.data.startAt || res.data.date, CLINIC_ZONE).date);
      onSelectVisitId(res.data.id);
      setBanner({ kind: "info", text: `Created booking for ${pat.fullName} with ${doc.fullName}.` });
      loadVisits();
    } catch (err) {
      setNewError(humaneError(err).message);
      setNewBusy(false);
    }
  }

  // Columns for desktop grid: either selected clinicians (day view) or 7 days (week view)
  const columns = useMemo(() => {
    if (viewMode === "day") {
      return activeDoctors.map((doc) => ({
        key: `doc-${doc.id}`,
        title: doc.fullName,
        subtitle: `${doc.specialty} · ${doc.location}`,
        doctor: doc,
        date: selectedDate
      }));
    }
    const doc = clinicians.find((c) => c.id === weekDoctorId) ?? clinicians[0];
    if (!doc) return [];
    const mon = startOfWeek(selectedDate);
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(mon, i);
      return {
        key: `day-${d}`,
        title: shortDate(d),
        subtitle: d === clinicToday ? "Today" : doc.fullName,
        doctor: doc,
        date: d
      };
    });
  }, [viewMode, activeDoctors, clinicians, weekDoctorId, selectedDate, clinicToday]);

  function startPointerDrag(event: PointerEvent, visit: Visit, laneKey: string, laneDate: string) {
    if (visit.status !== "Booked" || !visit.doctorId || !visit.startAt || !visit.endAt) return;
    dragCleanupRef.current?.();
    const startY = event.clientY;
    const origStartMin = wallClock(visit.startAt, CLINIC_ZONE).minutes;
    const durationMin = Math.max(15, minutesBetween(visit.startAt, visit.endAt));
    let moved = false;
    let latestStartMin = origStartMin;

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      dragCleanupRef.current = null;
    };

    const onMove = (e: PointerEvent) => {
      const deltaY = e.clientY - startY;
      if (!moved && Math.abs(deltaY) < 8) return;
      moved = true;
      const laneEl = laneRefs.current.get(laneKey);
      if (!laneEl) return;
      const rect = laneEl.getBoundingClientRect();
      const relY = Math.max(0, Math.min(totalHeight - durationMin * PX_PER_MIN, e.clientY - rect.top));
      const snapped = Math.round((gridStartMin + relY / PX_PER_MIN) / 15) * 15;
      latestStartMin = snapped;
      setDragState({ visit, targetDate: laneDate, startMin: snapped, durationMin });
    };

    const onCancel = () => {
      cleanup();
      setDragState(null);
    };

    const onUp = () => {
      cleanup();
      setDragState(null);
      if (moved) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        if (latestStartMin !== origStartMin) {
          const startAt = instantOf(laneDate, latestStartMin, CLINIC_ZONE);
          const endAt = new Date(Date.parse(startAt) + durationMin * 60_000).toISOString();
          setPendingDragConfirm({ visit, startAt, endAt });
        }
      }
    };

    dragCleanupRef.current = onCancel;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  const mobileVisits = useMemo(() => {
    return visits.filter((v) => {
      const d = wallClock(v.startAt || v.date, CLINIC_ZONE).date;
      if (d !== selectedDate) return false;
      if (mobileDoctorId !== "all" && v.doctorId !== mobileDoctorId) return false;
      return true;
    });
  }, [visits, selectedDate, mobileDoctorId]);

  const clinicianById = useMemo(() => new Map(clinicians.map((c) => [c.id, c])), [clinicians]);

  return (
    <div class="schedule-workspace" data-inspector-open={selectedVisit ? "true" : "false"}>
      <div class="schedule-pane">
        <div class="schedule-controls">
          <div class="schedule-date-nav">
            <button type="button" class="btn btn-secondary btn-sm" onClick={() => onDateChange(clinicToday)}>
              Today
            </button>
            <button
              type="button"
              class="icon-btn"
              aria-label={viewMode === "day" ? "Previous day" : "Previous week"}
              onClick={() => onDateChange(addDays(selectedDate, viewMode === "day" ? -1 : -7))}
            >
              <ChevronLeftIcon size={18} />
            </button>
            <span class="schedule-date-label">
              {viewMode === "day" ? fullDate(selectedDate) : `Week of ${shortDate(startOfWeek(selectedDate))}`}
            </span>
            <button
              type="button"
              class="icon-btn"
              aria-label={viewMode === "day" ? "Next day" : "Next week"}
              onClick={() => onDateChange(addDays(selectedDate, viewMode === "day" ? 1 : 7))}
            >
              <ChevronRightIcon size={18} />
            </button>
            <label class="sr-only" for="staff-date-jump">
              Jump to date
            </label>
            <input
              id="staff-date-jump"
              type="date"
              class="input"
              style={{ width: "auto", minHeight: "38px", padding: "4px 10px" }}
              value={selectedDate}
              onChange={(e) => {
                const val = (e.currentTarget as HTMLInputElement).value;
                if (val) onDateChange(val);
              }}
            />
          </div>

          <div class="segmented" role="group" aria-label="Calendar view">
            <button type="button" aria-pressed={viewMode === "day"} onClick={() => setViewMode("day")}>
              Day
            </button>
            <button type="button" aria-pressed={viewMode === "week"} onClick={() => setViewMode("week")}>
              Week
            </button>
          </div>
        </div>

        {/* Clinician filter chips (day) or clinician selector (week) */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
          {viewMode === "day" ? (
            <div class="specialty-chips" role="group" aria-label="Visible clinicians">
              {clinicians.map((doc) => {
                const active = visibleDoctorIds.includes(doc.id);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    class="chip"
                    style={{ minHeight: "34px", padding: "0 12px", fontSize: "0.82rem" }}
                    aria-pressed={active}
                    onClick={() => {
                      setVisibleDoctorIds((prev) => {
                        if (prev.includes(doc.id)) return prev.length > 1 ? prev.filter((id) => id !== doc.id) : prev;
                        return [...prev, doc.id];
                      });
                    }}
                  >
                    {doc.fullName}
                  </button>
                );
              })}
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <label for="week-clinician" class="field-hint" style={{ fontWeight: 600, color: "var(--ink)" }}>
                Clinician:
              </label>
              <select
                id="week-clinician"
                class="select"
                style={{ width: "auto", minHeight: "38px", padding: "4px 12px" }}
                value={weekDoctorId ?? ""}
                onChange={(e) => setWeekDoctorId(Number((e.currentTarget as HTMLSelectElement).value))}
              >
                {clinicians.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.fullName} ({doc.specialty})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div class="sync-meta">
            <span>
              Melbourne time · {loading ? "Syncing…" : lastSyncedAt ? `Updated ${timeLabel(wallClock(lastSyncedAt, CLINIC_ZONE).minutes)}` : "Ready"}
            </span>
            <button type="button" class="btn btn-quiet btn-sm" onClick={() => loadVisits()}>
              Refresh
            </button>
          </div>
        </div>

        {syncError && (
          <div class="notice notice-error" role="alert">
            <span>Could not refresh schedule: {syncError}</span>
          </div>
        )}

        {banner && (
          <div class={`notice ${banner.kind === "error" ? "notice-error" : "notice-info"}`} role="status" aria-live="polite">
            <div>
              {banner.text}
              {banner.requestId && <div class="notice-ref">Reference: {banner.requestId}</div>}
            </div>
            <button type="button" class="btn btn-quiet btn-sm" onClick={() => setBanner(null)}>
              Dismiss
            </button>
          </div>
        )}

        {/* Explicit confirmation bar after pointer drag */}
        {pendingDragConfirm && (
          <div class="notice notice-warning" role="region" aria-label="Confirm dragged reschedule">
            <div>
              <strong>Move {pendingDragConfirm.visit.patientName}</strong> to{" "}
              <span class="tnum">{rangeLabel(pendingDragConfirm.startAt, pendingDragConfirm.endAt, CLINIC_ZONE)}</span>?
            </div>
            <div style={{ display: "flex", gap: "8px" }}>
              <button type="button" class="btn btn-secondary btn-sm" disabled={actionBusy} onClick={() => setPendingDragConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                disabled={actionBusy}
                onClick={() =>
                  applyVisitUpdate(
                    pendingDragConfirm.visit,
                    { startAt: pendingDragConfirm.startAt, endAt: pendingDragConfirm.endAt },
                    `Moved ${pendingDragConfirm.visit.patientName} to ${rangeLabel(pendingDragConfirm.startAt, pendingDragConfirm.endAt, CLINIC_ZONE)}.`
                  )
                }
              >
                {actionBusy ? "Moving…" : "Confirm move"}
              </button>
            </div>
          </div>
        )}

        {/* DESKTOP DAY / WEEK GRID */}
        <div class="calendar-scroll" role="region" aria-label="Clinic schedule grid">
          <div
            class="calendar-grid"
            style={{ gridTemplateColumns: `72px repeat(${Math.max(1, columns.length)}, minmax(175px, 1fr))` }}
          >
            <div class="calendar-corner">{melbourneZoneShort(selectedDate)}</div>
            {columns.map((col) => (
              <div key={col.key} class="calendar-col-head">
                {viewMode === "day" && <ClinicianPortrait fullName={col.doctor.fullName} size="sm" />}
                <div style={{ minWidth: 0 }}>
                  <div class="calendar-col-title">{col.title}</div>
                  <div class="calendar-col-sub">{col.subtitle}</div>
                </div>
              </div>
            ))}

            {/* Time ruler */}
            <div class="calendar-time-col" style={{ height: `${totalHeight}px`, position: "relative" }}>
              {Array.from({ length: Math.floor((gridEndMin - gridStartMin) / 30) + 1 }, (_, i) => {
                const m = gridStartMin + i * 30;
                const isHour = m % 60 === 0;
                const top = (m - gridStartMin) * PX_PER_MIN;
                const h = Math.floor(m / 60) % 12 || 12;
                const label = isHour ? `${h} ${m < 720 ? "am" : "pm"}` : `${h}:30`;
                return (
                  <span key={m} class={`calendar-time-tick tnum ${isHour ? "hour" : ""}`} style={{ top: `${Math.max(10, top)}px` }}>
                    {label}
                  </span>
                );
              })}
            </div>

            {/* Clinician / Day lanes */}
            {columns.map((col, colIdx) => {
              const wd = weekday(col.date);
              const windows = (availabilityMap[col.doctor.id] ?? []).filter((w) => w.dayOfWeek === wd);
              const colVisits = visits.filter((v) => {
                const d = wallClock(v.startAt || v.date, CLINIC_ZONE).date;
                return d === col.date && Number(v.doctorId) === Number(col.doctor.id);
              });

              return (
                <div
                  key={col.key}
                  class="calendar-lane"
                  style={{ height: `${totalHeight}px` }}
                  ref={(el) => {
                    if (el) laneRefs.current.set(col.key, el);
                    else laneRefs.current.delete(col.key);
                  }}
                >
                  {/* Published open hours shading */}
                  {windows.map((win, idx) => {
                    const s = Math.max(gridStartMin, parseHHMM(win.startTime));
                    const e = Math.min(gridEndMin, parseHHMM(win.endTime));
                    if (e <= s) return null;
                    return (
                      <div
                        key={idx}
                        class="lane-open-band"
                        style={{ top: `${(s - gridStartMin) * PX_PER_MIN}px`, height: `${(e - s) * PX_PER_MIN}px` }}
                        aria-hidden="true"
                      />
                    );
                  })}

                  {/* Horizontal hour & half-hour rules */}
                  {Array.from({ length: Math.floor((gridEndMin - gridStartMin) / 30) + 1 }, (_, i) => {
                    const m = gridStartMin + i * 30;
                    return (
                      <div
                        key={m}
                        class={m % 60 === 0 ? "lane-hour-line" : "lane-half-line"}
                        style={{ top: `${(m - gridStartMin) * PX_PER_MIN}px` }}
                        aria-hidden="true"
                      />
                    );
                  })}

                  {/* Current Melbourne time marker */}
                  {col.date === nowWall.date && nowWall.minutes >= gridStartMin && nowWall.minutes <= gridEndMin && (
                    <div class="now-line" style={{ top: `${(nowWall.minutes - gridStartMin) * PX_PER_MIN}px` }} aria-hidden="true" />
                  )}

                  {/* Scheduled visits with overlap column positioning */}
                  {layoutColumnVisits(colVisits).map(({ visit, startMin, dur, col: laneCol, totalCols }) => {
                    const top = (startMin - gridStartMin) * PX_PER_MIN;
                    const height = Math.max(24, dur * PX_PER_MIN - 2);
                    const isSelected = visit.id === selectedVisitId;
                    const warmTone = (colIdx + visit.id) % 3 === 1;
                    const widthPct = 100 / totalCols;
                    const leftPct = laneCol * widthPct;
                    return (
                      <button
                        key={visit.id}
                        type="button"
                        class="visit-block"
                        data-selected={isSelected ? "true" : "false"}
                        data-status={visit.status}
                        data-tone={warmTone ? "warm" : "sage"}
                        data-compact={dur <= 15 ? "true" : "false"}
                        style={{
                          top: `${top + 1}px`,
                          height: `${height}px`,
                          left: `calc(${leftPct}% + 4px)`,
                          width: `calc(${widthPct}% - 8px)`,
                          right: "auto"
                        }}
                        onClick={() => {
                          if (suppressClickRef.current) return;
                          onSelectVisitId(visit.id);
                        }}
                        onPointerDown={(e) => startPointerDrag(e, visit, col.key, col.date)}
                      >
                        <span class="visit-block-time tnum">
                          {visit.startAt && visit.endAt ? rangeLabel(visit.startAt, visit.endAt, CLINIC_ZONE) : timeLabel(startMin)}
                        </span>
                        <span class="visit-block-name">{visit.patientName}</span>
                      </button>
                    );
                  })}

                  {/* Drag ghost preview */}
                  {dragState && dragState.targetDate === col.date && Number(dragState.visit.doctorId) === Number(col.doctor.id) && (
                    <div
                      class="drag-ghost tnum"
                      style={{
                        top: `${(dragState.startMin - gridStartMin) * PX_PER_MIN}px`,
                        height: `${dragState.durationMin * PX_PER_MIN}px`
                      }}
                    >
                      Move to {timeLabel(dragState.startMin)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* MOBILE AGENDA VIEW (< 820px) */}
        <div class="mobile-agenda" aria-label="Daily agenda">
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <label for="mobile-doc-filter" class="sr-only">
              Filter by clinician
            </label>
            <select
              id="mobile-doc-filter"
              class="select"
              value={mobileDoctorId}
              onChange={(e) => {
                const v = (e.currentTarget as HTMLSelectElement).value;
                setMobileDoctorId(v === "all" ? "all" : Number(v));
              }}
            >
              <option value="all">All clinicians ({mobileVisits.length})</option>
              {clinicians.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName}
                </option>
              ))}
            </select>
          </div>

          {mobileVisits.length === 0 ? (
            <div class="empty-state" style={{ padding: "20px" }}>
              <h3>No visits scheduled</h3>
              <p>There are no matching appointments on {fullDate(selectedDate)}.</p>
            </div>
          ) : (
            mobileVisits.map((visit) => {
              const doc = visit.doctorId ? clinicianById.get(visit.doctorId) : null;
              return (
                <button
                  key={visit.id}
                  type="button"
                  class="agenda-card"
                  data-selected={visit.id === selectedVisitId ? "true" : "false"}
                  onClick={() => onSelectVisitId(visit.id)}
                >
                  <div>
                    <div class="tnum" style={{ fontSize: "0.82rem", opacity: 0.85 }}>
                      {visit.startAt && visit.endAt
                        ? rangeLabel(visit.startAt, visit.endAt, CLINIC_ZONE)
                        : timeLabel(wallClock(visit.date, CLINIC_ZONE).minutes)}
                    </div>
                    <strong style={{ display: "block", fontSize: "1rem" }}>{visit.patientName}</strong>
                    <span style={{ fontSize: "0.84rem", opacity: 0.82 }}>{doc ? doc.fullName : visit.specialist}</span>
                  </div>
                  <span class={`status-pill status-${visit.status.toLowerCase()}`}>
                    {visit.status === "Booked" ? "Confirmed" : visit.status}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* INTEGRATED VISIT DETAILS INSPECTOR */}
      {selectedVisit && (
        <aside class="visit-inspector" aria-label="Visit details">
          <div class="inspector-head">
            <h2 class="inspector-title">Visit details</h2>
            <button type="button" class="icon-btn" aria-label="Close inspector" onClick={() => onSelectVisitId(null)}>
              <CloseIcon size={18} />
            </button>
          </div>

          <div>
            <h3 class="inspector-patient">{selectedVisit.patientName}</h3>
            <div style={{ marginTop: "10px" }}>
              <span class={`status-pill status-${selectedVisit.status.toLowerCase()}`}>
                {selectedVisit.status === "Booked" ? "Confirmed" : selectedVisit.status}
              </span>
            </div>
          </div>

          <ul class="inspector-facts">
            <li>
              <StethoscopeIcon size={18} />
              <span>{selectedVisit.specialist}</span>
            </li>
            <li>
              <UserIcon size={18} />
              <span>{(selectedVisit.doctorId && clinicianById.get(selectedVisit.doctorId)?.fullName) || "Unassigned"}</span>
            </li>
            <li>
              <CalendarIcon size={18} />
              <span>{passDate(wallClock(selectedVisit.startAt || selectedVisit.date, CLINIC_ZONE).date)}</span>
            </li>
            <li>
              <ClockIcon size={18} />
              <span class="tnum">
                {selectedVisit.startAt && selectedVisit.endAt
                  ? rangeLabel(selectedVisit.startAt, selectedVisit.endAt, CLINIC_ZONE)
                  : timeLabel(wallClock(selectedVisit.date, CLINIC_ZONE).minutes)}{" "}
                (Melbourne)
              </span>
            </li>
            <li>
              <MapPinIcon size={18} />
              <span>{(selectedVisit.doctorId && clinicianById.get(selectedVisit.doctorId)?.location) || "Harbour Clinic"}</span>
            </li>
          </ul>

          {selectedVisit.notes && (
            <div style={{ padding: "12px", borderRadius: "8px", background: "var(--paper)", fontSize: "0.88rem" }}>
              <strong style={{ display: "block", fontSize: "0.78rem", color: "var(--muted)", marginBottom: "4px" }}>Notes</strong>
              {selectedVisit.notes}
            </div>
          )}

          {selectedVisit.status === "Booked" && !rescheduleMode && !cancelConfirm && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "6px" }}>
              {selectedVisit.doctorId && (
                <button type="button" class="btn btn-secondary" onClick={() => setRescheduleMode(true)}>
                  Reschedule
                </button>
              )}
              <button
                type="button"
                class="btn btn-primary"
                disabled={actionBusy}
                onClick={() =>
                  applyVisitUpdate(selectedVisit, { status: "Completed" }, `Marked ${selectedVisit.patientName}'s visit as Completed.`)
                }
              >
                Mark completed
              </button>
              <button type="button" class="btn btn-link" style={{ justifyContent: "center", color: "var(--danger)" }} onClick={() => setCancelConfirm(true)}>
                Cancel visit
              </button>
            </div>
          )}

          {/* Explicit accessible reschedule panel */}
          {rescheduleMode && selectedVisit.doctorId && (
            <div class="staff-panel" style={{ padding: "14px", background: "var(--paper)" }}>
              <strong style={{ display: "block", marginBottom: "10px" }}>Move appointment</strong>
              <div class="field" style={{ marginBottom: "10px" }}>
                <label for="inspector-move-date">New date (Melbourne)</label>
                <input
                  id="inspector-move-date"
                  type="date"
                  class="input"
                  value={moveDate}
                  onChange={(e) => {
                    const val = (e.currentTarget as HTMLInputElement).value;
                    if (!val) return;
                    setMoveDate(val);
                    setProposedMove(null);
                  }}
                />
              </div>

              {moveLoading && <p class="field-hint">Checking open slots…</p>}
              {!moveLoading && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "6px", maxHeight: "180px", overflowY: "auto" }}>
                  {(moveOpenings?.days[0]?.slots ?? []).map((slot) => (
                    <button
                      key={slot.startAt}
                      type="button"
                      class="slot-btn tnum"
                      style={{ minHeight: "38px", fontSize: "0.84rem" }}
                      aria-pressed={proposedMove?.startAt === slot.startAt}
                      onClick={() => setProposedMove(slot)}
                    >
                      {timeLabel(wallClock(slot.startAt, CLINIC_ZONE).minutes)}
                    </button>
                  ))}
                  {!moveOpenings?.days[0]?.slots?.length && <p class="field-hint" style={{ gridColumn: "1 / -1" }}>No open slots on that day.</p>}
                </div>
              )}

              {proposedMove && (
                <p class="field-hint" style={{ marginTop: "10px", color: "var(--ink)" }}>
                  Proposed: <strong>{shortDate(moveDate)}</strong>,{" "}
                  <strong class="tnum">{rangeLabel(proposedMove.startAt, proposedMove.endAt, CLINIC_ZONE)}</strong>
                </p>
              )}

              <div style={{ display: "flex", gap: "8px", marginTop: "12px" }}>
                <button type="button" class="btn btn-secondary btn-sm" onClick={() => setRescheduleMode(false)}>
                  Back
                </button>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  disabled={!proposedMove || actionBusy}
                  onClick={() =>
                    proposedMove &&
                    applyVisitUpdate(
                      selectedVisit,
                      { startAt: proposedMove.startAt, endAt: proposedMove.endAt },
                      `Moved ${selectedVisit.patientName} to ${shortDate(moveDate)} at ${rangeLabel(proposedMove.startAt, proposedMove.endAt, CLINIC_ZONE)}.`
                    )
                  }
                >
                  {actionBusy ? "Saving…" : "Save new time"}
                </button>
              </div>
            </div>
          )}

          {cancelConfirm && (
            <div class="notice notice-error" style={{ flexDirection: "column" }}>
              <div>
                <strong>Cancel {selectedVisit.patientName}'s visit?</strong>
                <p style={{ margin: "4px 0 0", fontSize: "0.84rem" }}>The slot will reopen immediately and the record stays in history as Cancelled.</p>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <button type="button" class="btn btn-secondary btn-sm" onClick={() => setCancelConfirm(false)}>
                  Keep visit
                </button>
                <button
                  type="button"
                  class="btn btn-danger btn-sm"
                  disabled={actionBusy}
                  onClick={() =>
                    applyVisitUpdate(selectedVisit, { status: "Cancelled" }, `Cancelled ${selectedVisit.patientName}'s appointment.`)
                  }
                >
                  {actionBusy ? "Cancelling…" : "Confirm cancel"}
                </button>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* NEW BOOKING MODAL */}
      <Modal open={newBookingOpen} title="New booking" onClose={() => !newBusy && onCloseNewBooking()}>
        <form class="form-stack" onSubmit={createStaffBooking}>
          {newError && (
            <div class="notice notice-error" role="alert">
              {newError}
            </div>
          )}
          <div class="field">
            <label for="new-booking-patient">Patient</label>
            <select
              id="new-booking-patient"
              class="select"
              required
              value={newPatientId}
              onChange={(e) => setNewPatientId(Number((e.currentTarget as HTMLSelectElement).value))}
            >
              <option value="">Select patient…</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} ({p.email})
                </option>
              ))}
            </select>
          </div>
          <div class="field">
            <label for="new-booking-clinician">Clinician</label>
            <select
              id="new-booking-clinician"
              class="select"
              required
              value={newDoctorId}
              onChange={(e) => setNewDoctorId(Number((e.currentTarget as HTMLSelectElement).value))}
            >
              {clinicians.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} — {c.specialty}
                </option>
              ))}
            </select>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="new-booking-date">Date (Melbourne)</label>
              <input id="new-booking-date" type="date" class="input" required value={newDate} onChange={(e) => setNewDate((e.currentTarget as HTMLInputElement).value)} />
            </div>
            <div class="field">
              <label for="new-booking-dur">Duration</label>
              <select id="new-booking-dur" class="select" value={newDuration} onChange={(e) => setNewDuration(Number((e.currentTarget as HTMLSelectElement).value))}>
                {[15, 30, 45, 60, 90, 120].map((m) => (
                  <option key={m} value={m}>
                    {m} minutes
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div class="field">
            <label>Available times</label>
            {newSlots.length === 0 ? (
              <span class="field-hint">No free {newDuration}-minute times on this day.</span>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "6px", maxHeight: "150px", overflowY: "auto" }}>
                {newSlots.map((slot) => (
                  <button
                    key={slot.startAt}
                    type="button"
                    class="slot-btn tnum"
                    style={{ minHeight: "38px", fontSize: "0.84rem" }}
                    aria-pressed={newSelectedSlot?.startAt === slot.startAt}
                    onClick={() => setNewSelectedSlot(slot)}
                  >
                    {timeLabel(wallClock(slot.startAt, CLINIC_ZONE).minutes)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div class="field">
            <label for="new-booking-notes">Notes (optional)</label>
            <input id="new-booking-notes" type="text" class="input" value={newNotes} onInput={(e) => setNewNotes((e.currentTarget as HTMLInputElement).value)} />
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" disabled={newBusy} onClick={onCloseNewBooking}>
              Cancel
            </button>
            <button type="submit" class="btn btn-primary" disabled={newBusy || !newSelectedSlot || !newPatientId}>
              {newBusy ? "Booking…" : "Create booking"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

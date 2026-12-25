import { useEffect, useMemo, useState } from "preact/hooks";
import { createApiClient, humaneError } from "../lib/api";
import { CLINIC_ZONE, dayBounds, shortDate, timeLabel, today, wallClock, weekday } from "../lib/time";
import type { AuditEvent, Clinician, Pagination, Patient, Visit, WeeklyWindow } from "../lib/types";
import { ClinicianPortrait } from "../shared/ClinicianPortrait";
import { PlusIcon, SearchIcon } from "../shared/Icons";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

function parseMin(hhmm: string) {
  if (!/^\d{2}:\d{2}/.test(hhmm)) return Number.NaN;
  const h = Number(hhmm.slice(0, 2));
  const m = Number(hhmm.slice(3, 5));
  if (h < 0 || h > 23 || m < 0 || m > 59) return Number.NaN;
  return h * 60 + m;
}

function validateWindows(windows: WeeklyWindow[]): string | null {
  const byDay = new Map<number, WeeklyWindow[]>();
  for (const w of windows) {
    const s = parseMin(w.startTime);
    const e = parseMin(w.endTime);
    if (Number.isNaN(s) || Number.isNaN(e)) return `${WEEKDAYS[w.dayOfWeek]}: start and end times are required (HH:MM).`;
    if (s % 15 !== 0 || e % 15 !== 0) return `${WEEKDAYS[w.dayOfWeek]}: times must sit on 15-minute boundaries (e.g. 08:30, 13:15).`;
    if (s >= e) return `${WEEKDAYS[w.dayOfWeek]}: end time must be later than start time.`;
    const list = byDay.get(w.dayOfWeek) ?? [];
    list.push(w);
    byDay.set(w.dayOfWeek, list);
  }
  for (const [day, list] of byDay.entries()) {
    const sorted = [...list].sort((a, b) => parseMin(a.startTime) - parseMin(b.startTime));
    for (let i = 1; i < sorted.length; i += 1) {
      if (parseMin(sorted[i].startTime) < parseMin(sorted[i - 1].endTime)) {
        return `${WEEKDAYS[day]}: split windows overlap (${sorted[i - 1].startTime}–${sorted[i - 1].endTime} and ${sorted[i].startTime}–${sorted[i].endTime}).`;
      }
    }
  }
  return null;
}

export function PatientsDirectory({ api }: { api: ReturnType<typeof createApiClient> }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Patient[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [dob, setDob] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      setLoading(true);
      api
        .listPatients({ page, pageSize: 15, q: q.trim() || undefined, sort: "nameAsc" }, controller.signal)
        .then((res) => {
          setItems(res.data);
          setPagination(res.pagination);
          setError(null);
          setLoading(false);
        })
        .catch((err) => {
          if ((err as Error)?.name === "AbortError") return;
          setError(humaneError(err).message);
          setLoading(false);
        });
    }, q ? 180 : 0);
    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [api, page, q, reloadTick]);

  async function create(event: Event) {
    event.preventDefault();
    setError(null);
    try {
      const res = await api.createPatient({ fullName: fullName.trim(), email: email.trim(), phone: phone.trim(), dateOfBirth: dob, notes: notes.trim() });
      setNotice(`Added patient record for ${res.data.fullName}.`);
      setFullName("");
      setEmail("");
      setPhone("");
      setDob("");
      setNotes("");
      setShowCreate(false);
      setReloadTick((n) => n + 1);
    } catch (err) {
      const info = humaneError(err);
      const detail = Object.entries(info.fields).map(([k, v]) => `${k}: ${v}`).join("; ");
      setError(detail ? `${info.message} (${detail})` : info.message);
    }
  }

  return (
    <div class="staff-content">
      <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", justifyContent: "space-between", alignItems: "center" }}>
        <div class="directory-search">
          <SearchIcon size={17} />
          <input
            type="search"
            class="input"
            aria-label="Search patients"
            placeholder="Search patients by name or email"
            value={q}
            onInput={(e) => {
              setQ((e.currentTarget as HTMLInputElement).value);
              setPage(1);
            }}
          />
        </div>
        <button type="button" class="btn btn-primary btn-sm" onClick={() => setShowCreate((v) => !v)}>
          <PlusIcon size={15} />
          Add patient
        </button>
      </div>

      {notice && <div class="notice notice-info">{notice}</div>}
      {error && <div class="notice notice-error">{error}</div>}

      {showCreate && (
        <form class="staff-panel form-stack" onSubmit={create}>
          <strong>New synthetic patient record</strong>
          <div class="form-row-2">
            <div class="field">
              <label for="pat-name">Full name</label>
              <input id="pat-name" class="input" required value={fullName} onInput={(e) => setFullName((e.currentTarget as HTMLInputElement).value)} />
            </div>
            <div class="field">
              <label for="pat-email">Email</label>
              <input id="pat-email" type="email" class="input" required value={email} onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)} />
            </div>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="pat-phone">Phone</label>
              <input id="pat-phone" class="input" value={phone} onInput={(e) => setPhone((e.currentTarget as HTMLInputElement).value)} />
            </div>
            <div class="field">
              <label for="pat-dob">Date of birth</label>
              <input id="pat-dob" type="date" class="input" value={dob} onChange={(e) => setDob((e.currentTarget as HTMLInputElement).value)} />
            </div>
          </div>
          <div class="field">
            <label for="pat-notes">Notes</label>
            <input id="pat-notes" class="input" value={notes} onInput={(e) => setNotes((e.currentTarget as HTMLInputElement).value)} />
          </div>
          <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
            <button type="button" class="btn btn-secondary btn-sm" onClick={() => setShowCreate(false)}>
              Cancel
            </button>
            <button type="submit" class="btn btn-primary btn-sm">
              Save patient
            </button>
          </div>
        </form>
      )}

      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Patient</th>
              <th>Email</th>
              <th>Phone</th>
              <th>Date of birth</th>
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 ? (
              <tr>
                <td colSpan={4}>Loading patients…</td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={4}>No patients match that search.</td>
              </tr>
            ) : (
              items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.fullName}</strong>
                  </td>
                  <td>{p.email}</td>
                  <td class="tnum">{p.phone || "—"}</td>
                  <td class="tnum">{p.dateOfBirth || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {pagination && pagination.totalPages > 1 && (
        <div class="pagination-bar">
          <span class="tnum">
            Page {pagination.page} of {pagination.totalPages} ({pagination.total} patients)
          </span>
          <div style={{ display: "flex", gap: "8px" }}>
            <button type="button" class="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </button>
            <button type="button" class="btn btn-secondary btn-sm" disabled={page >= pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CliniciansDirectory({
  api,
  clinicians,
  onCreated,
  onEditHours
}: {
  api: ReturnType<typeof createApiClient>;
  clinicians: Clinician[];
  onCreated: () => void;
  onEditHours: (doctorId: number) => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [fullName, setFullName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [location, setLocation] = useState("Harbour Clinic");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function create(event: Event) {
    event.preventDefault();
    setError(null);
    try {
      const res = await api.createDoctor({
        fullName: fullName.trim(),
        specialty: specialty.trim(),
        location: location.trim(),
        availableDays: [],
        notes: notes.trim()
      });
      setNotice(`Added ${res.data.fullName}. Configure their weekly consultation windows under Availability.`);
      setFullName("");
      setSpecialty("");
      setNotes("");
      setShowCreate(false);
      onCreated();
    } catch (err) {
      const info = humaneError(err);
      const detail = Object.entries(info.fields).map(([k, v]) => `${k}: ${v}`).join("; ");
      setError(detail ? `${info.message} (${detail})` : info.message);
    }
  }

  return (
    <div class="staff-content">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
        <p class="field-hint" style={{ margin: 0 }}>
          {clinicians.length} clinicians in the directory.
        </p>
        <button type="button" class="btn btn-primary btn-sm" onClick={() => setShowCreate((v) => !v)}>
          <PlusIcon size={15} />
          Add clinician
        </button>
      </div>

      {notice && <div class="notice notice-info">{notice}</div>}
      {error && <div class="notice notice-error">{error}</div>}

      {showCreate && (
        <form class="staff-panel form-stack" onSubmit={create}>
          <strong>New clinician record</strong>
          <div class="form-row-2">
            <div class="field">
              <label for="doc-name">Full name</label>
              <input id="doc-name" class="input" required placeholder="Dr Elena Brooks" value={fullName} onInput={(e) => setFullName((e.currentTarget as HTMLInputElement).value)} />
            </div>
            <div class="field">
              <label for="doc-spec">Specialty</label>
              <input id="doc-spec" class="input" required placeholder="General Practice" value={specialty} onInput={(e) => setSpecialty((e.currentTarget as HTMLInputElement).value)} />
            </div>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="doc-loc">Location</label>
              <input id="doc-loc" class="input" required value={location} onInput={(e) => setLocation((e.currentTarget as HTMLInputElement).value)} />
            </div>
            <div class="field">
              <label for="doc-notes">Staff notes (internal only)</label>
              <input id="doc-notes" class="input" value={notes} onInput={(e) => setNotes((e.currentTarget as HTMLInputElement).value)} />
            </div>
          </div>
          <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
            <button type="button" class="btn btn-secondary btn-sm" onClick={() => setShowCreate(false)}>
              Cancel
            </button>
            <button type="submit" class="btn btn-primary btn-sm">
              Save clinician
            </button>
          </div>
        </form>
      )}

      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Clinician</th>
              <th>Specialty</th>
              <th>Location</th>
              <th>Schedule clock</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {clinicians.map((doc) => (
              <tr key={doc.id}>
                <td>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <ClinicianPortrait fullName={doc.fullName} size="sm" />
                    <strong>{doc.fullName}</strong>
                  </div>
                </td>
                <td>{doc.specialty}</td>
                <td>{doc.location}</td>
                <td class="tnum">{doc.timeZone || "UTC"}</td>
                <td>
                  <button type="button" class="btn btn-secondary btn-sm" onClick={() => onEditHours(doc.id)}>
                    Edit weekly hours
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AvailabilityEditor({
  api,
  clinicians,
  initialDoctorId,
  onSaved
}: {
  api: ReturnType<typeof createApiClient>;
  clinicians: Clinician[];
  initialDoctorId: number | null;
  onSaved: () => void;
}) {
  const [doctorId, setDoctorId] = useState<number>(initialDoctorId ?? clinicians[0]?.id ?? 0);
  const [savedWindows, setSavedWindows] = useState<WeeklyWindow[]>([]);
  const [draftWindows, setDraftWindows] = useState<WeeklyWindow[]>([]);
  const [futureVisits, setFutureVisits] = useState<Visit[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialDoctorId) setDoctorId(initialDoctorId);
    else if (!doctorId && clinicians[0]) setDoctorId(clinicians[0].id);
  }, [initialDoctorId, clinicians]);

  useEffect(() => {
    if (!doctorId) return;
    const controller = new AbortController();
    setNotice(null);
    setError(null);
    const bounds = dayBounds(today(CLINIC_ZONE), 30, CLINIC_ZONE);
    Promise.all([
      api.getAvailability(doctorId, controller.signal),
      api.listAppointments({ doctorId, status: "Booked", from: bounds.from, to: bounds.to, pageSize: 100 }, controller.signal)
    ])
      .then(([avail, visitsRes]) => {
        if (controller.signal.aborted) return;
        const clean = avail.data.map((w) => ({ dayOfWeek: w.dayOfWeek, startTime: w.startTime.slice(0, 5), endTime: w.endTime.slice(0, 5) }));
        setSavedWindows(clean);
        setDraftWindows(clean);
        setFutureVisits(visitsRes.data);
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        setError(humaneError(err).message);
      });
    return () => controller.abort();
  }, [api, doctorId]);

  const validationError = useMemo(() => validateWindows(draftWindows), [draftWindows]);

  // Warn about existing future booked visits that fall outside proposed replacement windows
  const affectedVisits = useMemo(() => {
    if (validationError) return [];
    return futureVisits.filter((visit) => {
      const start = wallClock(visit.startAt || visit.date, CLINIC_ZONE);
      const end = visit.endAt ? wallClock(visit.endAt, CLINIC_ZONE) : { date: start.date, minutes: start.minutes + 30 };
      const wd = weekday(start.date);
      const fits = draftWindows.some(
        (w) => w.dayOfWeek === wd && parseMin(w.startTime) <= start.minutes && parseMin(w.endTime) >= end.minutes
      );
      return !fits;
    });
  }, [futureVisits, draftWindows, validationError]);

  const diffSummary = useMemo(() => {
    const key = (w: WeeklyWindow) => `${w.dayOfWeek}:${w.startTime}-${w.endTime}`;
    const oldSet = new Set(savedWindows.map(key));
    const newSet = new Set(draftWindows.map(key));
    const added = draftWindows.filter((w) => !oldSet.has(key(w))).length;
    const removed = savedWindows.filter((w) => !newSet.has(key(w))).length;
    return { added, removed, changed: added > 0 || removed > 0 };
  }, [savedWindows, draftWindows]);

  function addWindow(dayOfWeek: number) {
    const existing = draftWindows.filter((w) => w.dayOfWeek === dayOfWeek);
    const defaultPair = existing.length === 0 ? { startTime: "09:00", endTime: "12:30" } : { startTime: "13:30", endTime: "17:00" };
    setDraftWindows((prev) => [...prev, { dayOfWeek, ...defaultPair }]);
  }

  function updateWindow(index: number, patch: Partial<WeeklyWindow>) {
    setDraftWindows((prev) => prev.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  }

  function removeWindow(index: number) {
    setDraftWindows((prev) => prev.filter((_, i) => i !== index));
  }

  async function save() {
    if (validationError || !doctorId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.replaceAvailability(doctorId, draftWindows, CLINIC_ZONE);
      const clean = res.data.map((w) => ({ dayOfWeek: w.dayOfWeek, startTime: w.startTime.slice(0, 5), endTime: w.endTime.slice(0, 5) }));
      setSavedWindows(clean);
      setDraftWindows(clean);
      setSaving(false);
      setNotice("Weekly consultation hours saved in Australia/Melbourne time. Existing appointments were preserved.");
      onSaved();
    } catch (err) {
      setError(humaneError(err).message);
      setSaving(false);
    }
  }

  return (
    <div class="staff-content">
      <div class="staff-panel" style={{ display: "flex", flexWrap: "wrap", gap: "16px", alignItems: "flex-end", justifyContent: "space-between" }}>
        <div class="field" style={{ minWidth: "260px" }}>
          <label for="avail-doctor">Clinician</label>
          <select id="avail-doctor" class="select" value={doctorId} onChange={(e) => setDoctorId(Number((e.currentTarget as HTMLSelectElement).value))}>
            {clinicians.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} — {c.specialty}
              </option>
            ))}
          </select>
        </div>
        <div class="field-hint">All weekly windows are validated on 15-minute boundaries in Australia/Melbourne time.</div>
      </div>

      {notice && <div class="notice notice-info">{notice}</div>}
      {error && <div class="notice notice-error">{error}</div>}
      {validationError && (
        <div class="notice notice-error" role="alert">
          {validationError}
        </div>
      )}

      {affectedVisits.length > 0 && (
        <div class="notice notice-warning" role="alert">
          <div>
            <strong>{affectedVisits.length} existing future booked visit(s) fall outside these proposed hours.</strong> Existing appointments will be preserved, not deleted, so you may want to reschedule them afterwards:{" "}
            {affectedVisits
              .slice(0, 3)
              .map((v) => `${v.patientName} (${shortDate(wallClock(v.startAt || v.date, CLINIC_ZONE).date)} ${timeLabel(wallClock(v.startAt || v.date, CLINIC_ZONE).minutes)})`)
              .join(", ")}
            .
          </div>
        </div>
      )}

      <div class="staff-panel">
        {[1, 2, 3, 4, 5, 6, 0].map((dayOfWeek) => {
          const indexed = draftWindows.map((w, i) => ({ w, i })).filter(({ w }) => w.dayOfWeek === dayOfWeek);
          return (
            <div key={dayOfWeek} class="day-editor-row">
              <strong>{WEEKDAYS[dayOfWeek]}</strong>
              <div class="window-pills">
                {indexed.length === 0 ? (
                  <span class="field-hint">Closed</span>
                ) : (
                  indexed.map(({ w, i }) => (
                    <div key={i} class="window-input-row">
                      <input
                        type="time"
                        step={900}
                        class="input tnum"
                        aria-label={`${WEEKDAYS[dayOfWeek]} start time`}
                        value={w.startTime}
                        onChange={(e) => updateWindow(i, { startTime: (e.currentTarget as HTMLInputElement).value })}
                      />
                      <span>to</span>
                      <input
                        type="time"
                        step={900}
                        class="input tnum"
                        aria-label={`${WEEKDAYS[dayOfWeek]} end time`}
                        value={w.endTime}
                        onChange={(e) => updateWindow(i, { endTime: (e.currentTarget as HTMLInputElement).value })}
                      />
                      <button type="button" class="btn btn-quiet btn-sm" onClick={() => removeWindow(i)}>
                        Remove
                      </button>
                    </div>
                  ))
                )}
              </div>
              <button type="button" class="btn btn-secondary btn-sm" onClick={() => addWindow(dayOfWeek)}>
                + Window
              </button>
            </div>
          );
        })}

        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "12px", marginTop: "18px" }}>
          <span class="field-hint">
            {diffSummary.changed
              ? `Pending changes: +${diffSummary.added} added, −${diffSummary.removed} removed window(s).`
              : "No unsaved changes."}
          </span>
          <div style={{ display: "flex", gap: "10px" }}>
            <button type="button" class="btn btn-secondary" disabled={!diffSummary.changed} onClick={() => setDraftWindows(savedWindows)}>
              Reset
            </button>
            <button type="button" class="btn btn-primary" disabled={!diffSummary.changed || Boolean(validationError) || saving} onClick={save}>
              {saving ? "Saving…" : "Save weekly schedule"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ActivityAndHealth({ api }: { api: ReturnType<typeof createApiClient> }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [page, setPage] = useState(1);
  const [resultFilter, setResultFilter] = useState("");
  const [targetFilter, setTargetFilter] = useState("");
  const [health, setHealth] = useState<Awaited<ReturnType<typeof api.health>>["data"] | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [stats, setStats] = useState<Awaited<ReturnType<typeof api.stats>>["data"] | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setHealthError(false);
    api
      .health(controller.signal)
      .then((r) => setHealth(r.data))
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        setHealth(null);
        setHealthError(true);
      });
    api
      .stats(controller.signal)
      .then((r) => setStats(r.data))
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        setStats(null);
      });
    return () => controller.abort();
  }, [api, refreshTick]);

  useEffect(() => {
    const controller = new AbortController();
    api
      .auditEvents(
        {
          page,
          pageSize: 20,
          result: resultFilter || undefined,
          targetType: targetFilter || undefined
        },
        controller.signal
      )
      .then((res) => {
        setEvents(res.data);
        setPagination(res.pagination);
        setError(null);
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        setError(humaneError(err).message);
      });
    return () => controller.abort();
  }, [api, page, resultFilter, targetFilter, refreshTick]);

  return (
    <div class="staff-content">
      <section aria-label="Platform health">
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "10px" }}>
          <button type="button" class="btn btn-secondary btn-sm" onClick={() => setRefreshTick((n) => n + 1)}>
            Refresh health & audit log
          </button>
        </div>
        <div class="health-strip">
          <div class="health-item">
            <div class="health-item-label">Database</div>
            <div class="health-item-value">{healthError ? "Unavailable" : health?.database ?? "Checking…"}</div>
          </div>
          <div class="health-item">
            <div class="health-item-label">Redis</div>
            <div class="health-item-value">{healthError ? "Unavailable" : health?.redis ?? "—"}</div>
          </div>
          <div class="health-item">
            <div class="health-item-label">Messaging</div>
            <div class="health-item-value">{healthError ? "Unavailable" : health?.messaging ?? "—"}</div>
          </div>
          <div class="health-item">
            <div class="health-item-label">Outbox pending / failed</div>
            <div class="health-item-value tnum">
              {health?.outbox ? `${health.outbox.pending ?? 0} / ${health.outbox.failed ?? 0}` : "—"}
            </div>
          </div>
          <div class="health-item">
            <div class="health-item-label">Appointments (B / C / X)</div>
            <div class="health-item-value tnum">
              {stats ? `${stats.booked} / ${stats.completed} / ${stats.cancelled}` : "—"}
            </div>
          </div>
        </div>
      </section>

      <section aria-label="Security audit log">
        <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", marginBottom: "14px", alignItems: "center" }}>
          <select
            class="select"
            style={{ width: "auto" }}
            aria-label="Filter by outcome"
            value={resultFilter}
            onChange={(e) => {
              setResultFilter((e.currentTarget as HTMLSelectElement).value);
              setPage(1);
            }}
          >
            <option value="">All outcomes</option>
            <option value="success">Success</option>
            <option value="denied">Denied</option>
            <option value="failure">Failure</option>
          </select>
          <select
            class="select"
            style={{ width: "auto" }}
            aria-label="Filter by target"
            value={targetFilter}
            onChange={(e) => {
              setTargetFilter((e.currentTarget as HTMLSelectElement).value);
              setPage(1);
            }}
          >
            <option value="">All targets</option>
            <option value="appointment">Appointment</option>
            <option value="clinician">Clinician</option>
            <option value="patient">Patient</option>
            <option value="account">Account</option>
            <option value="session">Session</option>
            <option value="route">Route (403 denial)</option>
          </select>
        </div>

        {error && <div class="notice notice-error">{error}</div>}

        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Time (Melbourne)</th>
                <th>Action</th>
                <th>Outcome</th>
                <th>Actor</th>
                <th>Target</th>
                <th>Correlation ID</th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr>
                  <td colSpan={6}>No matching audit events recorded yet.</td>
                </tr>
              ) : (
                events.map((ev) => {
                  const wall = wallClock(ev.occurredAt, CLINIC_ZONE);
                  return (
                    <tr key={ev.id}>
                      <td class="tnum" style={{ whiteSpace: "nowrap" }}>
                        {shortDate(wall.date)} {timeLabel(wall.minutes)}
                      </td>
                      <td>
                        <code>{ev.action}</code>
                      </td>
                      <td>
                        <span class={`status-pill status-${ev.result === "success" ? "booked" : "cancelled"}`}>
                          {ev.result}
                        </span>
                      </td>
                      <td>{ev.actor ? `${ev.actor} (${ev.actorRole})` : ev.actorRole}</td>
                      <td>{ev.targetType ? `${ev.targetType}${ev.targetId ? ` #${ev.targetId}` : ""}` : "—"}</td>
                      <td style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>{ev.correlationId || "—"}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {pagination && pagination.totalPages > 1 && (
          <div class="pagination-bar">
            <span class="tnum">
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} events)
            </span>
            <div style={{ display: "flex", gap: "8px" }}>
              <button type="button" class="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </button>
              <button type="button" class="btn btn-secondary btn-sm" disabled={page >= pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

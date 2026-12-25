import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ApiError, IS_DEMO_MODE, createApiClient, createSessionStorage, humaneError, type Session } from "../lib/api";
import { DEMO_CREDENTIALS, resetDemoState } from "../lib/demo-api";
import { CLINIC_ZONE, rangeLabel, shortDate, timeLabel, today, wallClock } from "../lib/time";
import type { Clinician, Visit } from "../lib/types";
import { ActivityIcon, CalendarIcon, ClockIcon, HarbourMark, PlusIcon, SearchIcon, StethoscopeIcon, UserIcon } from "../shared/Icons";
import { Modal } from "../shared/Modal";
import { ActivityAndHealth, AvailabilityEditor, CliniciansDirectory, PatientsDirectory } from "./DirectoryViews";
import { ScheduleView } from "./ScheduleView";

type Section = "schedule" | "patients" | "clinicians" | "availability" | "activity";
const staffSessionStore = createSessionStorage("harbour.staff.session");

export function App() {
  const [session, setSession] = useState<Session | null>(() => staffSessionStore.read());
  const [section, setSection] = useState<Section>("schedule");
  const [selectedDate, setSelectedDate] = useState<string>(() => today(CLINIC_ZONE));
  const [selectedVisitId, setSelectedVisitId] = useState<number | null>(null);
  const [selectedVisitDoctorId, setSelectedVisitDoctorId] = useState<number | null>(null);
  const [availabilityDoctorId, setAvailabilityDoctorId] = useState<number | null>(null);
  const [clinicians, setClinicians] = useState<Clinician[]>([]);
  const [cliniciansError, setCliniciansError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [newBookingOpen, setNewBookingOpen] = useState(false);

  // Command search (Cmd/Ctrl+K)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Visit[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Login form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(session?.token ?? null);
  tokenRef.current = session?.token ?? null;

  const api = useMemo(
    () =>
      createApiClient(
        () => tokenRef.current,
        () => {
          staffSessionStore.write(null);
          setSession(null);
          setLoginError("Your administrator session expired. Please sign in again.");
        }
      ),
    []
  );

  // Revalidate stored admin session on load without wiping on transient 503/network errors
  useEffect(() => {
    const initialToken = session?.token;
    if (!initialToken) return;
    let cancelled = false;
    api
      .me(initialToken)
      .then((res) => {
        if (cancelled || tokenRef.current !== initialToken) return;
        if (res.data.role !== "admin") {
          staffSessionStore.write(null);
          setSession(null);
          return;
        }
        const next = { token: initialToken, account: res.data };
        staffSessionStore.write(next);
        setSession(next);
      })
      .catch((err) => {
        if (cancelled || tokenRef.current !== initialToken) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          staffSessionStore.write(null);
          setSession(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Load clinicians once authenticated
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setCliniciansError(null);
    api
      .listDoctors({ pageSize: 100, sort: "nameAsc" }, controller.signal)
      .then((res) => setClinicians(res.data))
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        setCliniciansError(humaneError(err).message);
      });
    return () => controller.abort();
  }, [api, session, refreshTick]);

  // Global Cmd/Ctrl+K shortcut — never steals keys inside text entry controls
  useEffect(() => {
    if (!session) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inInput = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if (!inInput && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [session]);

  // Execute live visit search inside Cmd+K modal
  useEffect(() => {
    if (!searchOpen || !session) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearchLoading(true);
      setSearchError(null);
      api
        .listAppointments({ pageSize: 20, q: searchQuery.trim() || undefined, sort: "scheduledAtAsc" }, controller.signal)
        .then((res) => {
          setSearchResults(res.data);
          setSearchLoading(false);
        })
        .catch((err) => {
          if ((err as Error)?.name === "AbortError") return;
          setSearchError(humaneError(err).message);
          setSearchLoading(false);
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [api, searchOpen, searchQuery, session]);

  async function handleLogin(event: Event) {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await api.login(email.trim(), password);
      if (res.data.user.role !== "admin") {
        setLoginError("Administrator access is required for this workspace. Patient accounts cannot enter operations.");
        setLoginBusy(false);
        return;
      }
      const me = await api.me(res.data.token);
      const next: Session = { token: res.data.token, account: me.data };
      staffSessionStore.write(next);
      setSession(next);
      setPassword("");
      setLoginBusy(false);
    } catch (err) {
      setLoginError(humaneError(err).message);
      setLoginBusy(false);
    }
  }

  async function handleDemoAdminLogin() {
    if (!IS_DEMO_MODE || loginBusy) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await api.login(DEMO_CREDENTIALS.admin.email, DEMO_CREDENTIALS.admin.password);
      const me = await api.me(res.data.token);
      const next: Session = { token: res.data.token, account: me.data };
      staffSessionStore.write(next);
      setSession(next);
      setLoginBusy(false);
    } catch (err) {
      setLoginError(humaneError(err).message);
      setLoginBusy(false);
    }
  }

  async function handleSignOut() {
    try {
      await api.logout();
    } catch {
      // Clear local session regardless
    }
    staffSessionStore.write(null);
    setSession(null);
    setSelectedVisitId(null);
  }

  if (!session) {
    return (
      <div class="staff-login-shell">
        <a href="#main-content" class="skip-link">
          Skip to administrator sign in
        </a>
        <aside class="staff-login-rail">
          <div>
            <div class="wordmark">
              <HarbourMark size={40} />
              <span class="wordmark-text">Harbour Health</span>
            </div>
            <h1>Operations & clinic diary</h1>
            <p>
              Separate staff boundary for scheduling, clinician hours, patient lookup, security audit review, and platform diagnostics.
            </p>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", fontSize: "0.86rem", opacity: 0.8 }}>
            <a href="/">← Return to patient site</a>
            <a href="/observatory.html">Open Booking Observatory</a>
          </div>
        </aside>

        <main id="main-content" class="staff-login-main">
          <div class="staff-login-card">
            <h2>Administrator sign in</h2>
            {IS_DEMO_MODE ? (
              <div class="notice notice-info" style={{ flexDirection: "column", alignItems: "stretch", gap: "10px" }}>
                <div style={{ fontSize: "0.88rem" }}>
                  <strong>Interactive browser preview:</strong> synthetic Melbourne schedule stored in your browser and shared live with the patient site at <code>/</code>.
                </div>
                <button type="button" class="btn btn-primary btn-lg" disabled={loginBusy} onClick={handleDemoAdminLogin}>
                  {loginBusy ? "Entering workspace…" : "Enter demo staff workspace"}
                </button>
              </div>
            ) : (
              <p class="field-hint" style={{ margin: 0 }}>
                Use an administrator account created out-of-band with <code>npm --prefix appointment-service run bootstrap:admin</code>. Patient sessions cannot enter operations.
              </p>
            )}

            {loginError && (
              <div class="notice notice-error" role="alert">
                {loginError}
              </div>
            )}

            <form class="form-stack" onSubmit={handleLogin}>
              <div class="field">
                <label for="admin-email">Staff email</label>
                <input
                  id="admin-email"
                  type="email"
                  class="input"
                  autocomplete="username"
                  required
                  value={email}
                  onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label for="admin-password">Password</label>
                <input
                  id="admin-password"
                  type="password"
                  class="input"
                  autocomplete="current-password"
                  required
                  value={password}
                  onInput={(e) => setPassword((e.currentTarget as HTMLInputElement).value)}
                />
              </div>
              <button type="submit" class="btn btn-primary btn-lg" disabled={loginBusy}>
                {loginBusy ? "Signing in…" : "Sign in to operations"}
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  const navItems: { id: Section; label: string; icon: typeof CalendarIcon }[] = [
    { id: "schedule", label: "Schedule", icon: CalendarIcon },
    { id: "patients", label: "Patients", icon: UserIcon },
    { id: "clinicians", label: "Clinicians", icon: StethoscopeIcon },
    { id: "availability", label: "Availability", icon: ClockIcon },
    { id: "activity", label: "Activity", icon: ActivityIcon }
  ];

  const pageTitle = navItems.find((n) => n.id === section)?.label ?? "Schedule";
  const adminLabel = session.account.email.split("@")[0];

  return (
    <div class="staff-shell">
      <a href="#main-content" class="skip-link">
        Skip to workspace
      </a>

      {/* Desktop Evergreen Left Rail */}
      <aside class="staff-rail" aria-label="Operations navigation">
        <div class="staff-rail-brand">
          <div style={{ marginBottom: "10px" }}>
            <HarbourMark size={40} />
          </div>
          <div class="wordmark-text">
            Harbour
            <br />
            Health
          </div>
        </div>

        <div class="staff-rail-label">Operations</div>
        <nav class="staff-nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                class="staff-nav-item"
                aria-current={section === item.id ? "page" : undefined}
                onClick={() => setSection(item.id)}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div class="staff-rail-foot">
          <div class="staff-user">
            <div class="staff-user-avatar" aria-hidden="true">
              {adminLabel.slice(0, 2).toUpperCase()}
            </div>
            <div style={{ minWidth: 0 }}>
              <div class="staff-user-name">{adminLabel}</div>
              <div class="staff-user-role">Administrator</div>
            </div>
          </div>
          <button
            type="button"
            class="staff-nav-item"
            style={{ minHeight: "36px", fontSize: "0.84rem" }}
            onClick={handleSignOut}
          >
            Sign out
          </button>
          <a href="/" class="staff-nav-item" style={{ minHeight: "34px", fontSize: "0.8rem", opacity: 0.72, textDecoration: "none" }}>
            Patient site ↗
          </a>
          {IS_DEMO_MODE && (
            <button
              type="button"
              class="staff-nav-item"
              style={{ minHeight: "34px", fontSize: "0.78rem", opacity: 0.72 }}
              onClick={() => {
                resetDemoState();
                window.location.reload();
              }}
            >
              Reset demo data
            </button>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div class="staff-main">
        {/* Mobile Header & Tabs */}
        <div class="staff-mobile-bar">
          <div class="wordmark" style={{ minHeight: "36px" }}>
            <HarbourMark size={30} />
            <span class="wordmark-text" style={{ fontSize: "1.2rem" }}>
              Harbour Operations
            </span>
          </div>
          <button type="button" class="btn btn-quiet btn-sm" style={{ color: "var(--paper-elevated)" }} onClick={handleSignOut}>
            Sign out
          </button>
        </div>
        <nav class="staff-mobile-tabs" aria-label="Operations sections">
          {navItems.map((item) => (
            <button key={item.id} type="button" aria-current={section === item.id ? "page" : undefined} onClick={() => setSection(item.id)}>
              {item.label}
            </button>
          ))}
        </nav>

        <header class="staff-topbar">
          <h1 class="staff-page-title">{pageTitle}</h1>
          <div class="staff-topbar-tools">
            <button type="button" class="cmd-search-btn" onClick={() => setSearchOpen(true)}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <SearchIcon size={16} />
                Search visits
              </span>
              <span class="kbd-hint">Ctrl K</span>
            </button>
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => {
                setSection("schedule");
                setNewBookingOpen(true);
              }}
            >
              <PlusIcon size={16} />
              New booking
            </button>
          </div>
        </header>

        <main id="main-content" style={{ flex: 1, display: "flex", flexDirection: "column" }}>
          {cliniciansError && (
            <div class="notice notice-error" role="alert" style={{ margin: "16px 24px 0" }}>
              <span>Could not load clinicians: {cliniciansError}</span>
              <button type="button" class="btn btn-secondary btn-sm" onClick={() => setRefreshTick((t) => t + 1)}>
                Retry
              </button>
            </div>
          )}
          {section === "schedule" && (
            <ScheduleView
              api={api}
              clinicians={clinicians}
              selectedDate={selectedDate}
              onDateChange={setSelectedDate}
              selectedVisitId={selectedVisitId}
              selectedVisitDoctorId={selectedVisitDoctorId}
              onSelectVisitId={(id) => {
                setSelectedVisitId(id);
                if (id === null) setSelectedVisitDoctorId(null);
              }}
              newBookingOpen={newBookingOpen}
              onCloseNewBooking={() => setNewBookingOpen(false)}
              refreshTrigger={refreshTick}
            />
          )}
          {section === "patients" && <PatientsDirectory api={api} />}
          {section === "clinicians" && (
            <CliniciansDirectory
              api={api}
              clinicians={clinicians}
              onCreated={() => setRefreshTick((t) => t + 1)}
              onEditHours={(docId) => {
                setAvailabilityDoctorId(docId);
                setSection("availability");
              }}
            />
          )}
          {section === "availability" && (
            <AvailabilityEditor
              api={api}
              clinicians={clinicians}
              initialDoctorId={availabilityDoctorId}
              onSaved={() => setRefreshTick((t) => t + 1)}
            />
          )}
          {section === "activity" && <ActivityAndHealth api={api} />}
        </main>
      </div>

      {/* Cmd/Ctrl+K Quick Visit Search */}
      <Modal open={searchOpen} title="Find a visit" onClose={() => setSearchOpen(false)}>
        <div class="form-stack">
          <div class="directory-search" style={{ maxWidth: "100%" }}>
            <SearchIcon size={17} />
            <input
              type="search"
              class="input"
              aria-label="Search visits by patient name, specialty or notes"
              placeholder="Patient name, specialty or notes…"
              value={searchQuery}
              onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
            />
          </div>
          {searchLoading && <span class="field-hint">Searching…</span>}
          {searchError && (
            <div class="notice notice-error" role="alert">
              {searchError}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "320px", overflowY: "auto" }}>
            {!searchLoading && !searchError && searchResults.length === 0 && <span class="field-hint">No matching appointments found.</span>}
            {searchResults.map((visit) => {
              const wall = wallClock(visit.startAt || visit.date, CLINIC_ZONE);
              return (
                <button
                  key={visit.id}
                  type="button"
                  class="agenda-card"
                  onClick={() => {
                    setSelectedDate(wall.date);
                    setSelectedVisitId(visit.id);
                    setSelectedVisitDoctorId(visit.doctorId ?? null);
                    setSection("schedule");
                    setSearchOpen(false);
                  }}
                >
                  <div>
                    <strong>{visit.patientName}</strong>
                    <div class="field-hint tnum">
                      {shortDate(wall.date)} ·{" "}
                      {visit.startAt && visit.endAt ? rangeLabel(visit.startAt, visit.endAt, CLINIC_ZONE) : timeLabel(wall.minutes)} · {visit.specialist}
                    </div>
                  </div>
                  <span class={`status-pill status-${visit.status.toLowerCase()}`}>{visit.status}</span>
                </button>
              );
            })}
          </div>
        </div>
      </Modal>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ApiError, IS_DEMO_MODE, clearBookingIntent, createApiClient, createSessionStorage, type Session } from "../lib/api";
import { resetDemoState } from "../lib/demo-api";
import { DAWN } from "../lib/light";
import type { Clinician, Opening } from "../lib/types";
import { AuthPanel } from "./AuthPanel";
import { BookingFlow } from "./BookingFlow";
import { Hero } from "./Hero";
import { HomeEditorial } from "./HomeEditorial";
import { PatientPortal } from "./PatientPortal";
import { CloseIcon, HarbourMark } from "../shared/Icons";

type View = "home" | "book" | "visits" | "auth";
const sessionStore = createSessionStorage("harbour.patient.session");

function viewFromHash(): View {
  const hash = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  if (hash === "book") return "book";
  if (hash === "visits") return "visits";
  if (hash === "signin") return "auth";
  return "home";
}

export function App() {
  const [view, setView] = useState<View>(() => viewFromHash());
  const [minutes, setMinutes] = useState<number>(DAWN);
  const [session, setSession] = useState<Session | null>(() => sessionStore.read());
  const [selectedClinician, setSelectedClinician] = useState<Clinician | null>(null);
  const [selectedOpening, setSelectedOpening] = useState<Opening | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(session?.token ?? null);
  tokenRef.current = session?.token ?? null;

  const api = useMemo(
    () =>
      createApiClient(
        () => tokenRef.current,
        () => {
          sessionStore.write(null);
          setSession(null);
          setSessionNotice("Your session expired. Sign in again to manage your visits.");
        }
      ),
    []
  );

  // Sync browser history hash and back/forward navigation naturally
  useEffect(() => {
    const onNav = () => setView(viewFromHash());
    window.addEventListener("hashchange", onNav);
    window.addEventListener("popstate", onNav);
    return () => {
      window.removeEventListener("hashchange", onNav);
      window.removeEventListener("popstate", onNav);
    };
  }, []);

  // Revalidate restored session on load; only clear on actual auth/role rejection,
  // never on transient 503/network blips, and ignore if user already signed out.
  useEffect(() => {
    const initialToken = session?.token;
    if (!initialToken) return;
    let cancelled = false;
    api
      .me(initialToken)
      .then((res) => {
        if (cancelled || tokenRef.current !== initialToken) return;
        if (res.data.role !== "patient") {
          sessionStore.write(null);
          setSession(null);
          return;
        }
        const refreshed = { token: initialToken, account: res.data };
        sessionStore.write(refreshed);
        setSession(refreshed);
      })
      .catch((err) => {
        if (cancelled || tokenRef.current !== initialToken) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          sessionStore.write(null);
          setSession(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  function navigate(next: View) {
    const hashMap: Record<View, string> = { home: "", book: "#/book", visits: "#/visits", auth: "#/signin" };
    if (window.location.hash !== hashMap[next]) {
      window.history.pushState(null, "", hashMap[next] || window.location.pathname);
    }
    setView(next);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function handleAuthenticated(nextSession: Session) {
    sessionStore.write(nextSession);
    setSession(nextSession);
    setSessionNotice(null);
  }

  async function handleSignOut() {
    try {
      await api.logout();
    } catch {
      // Clear local session regardless of network state
    }
    clearBookingIntent();
    sessionStore.write(null);
    setSession(null);
    setSelectedClinician(null);
    setSelectedOpening(null);
    navigate("home");
  }

  function startBooking(clinician: Clinician | null = null, opening: Opening | null = null) {
    setSelectedClinician(clinician);
    setSelectedOpening(opening);
    navigate("book");
  }

  if (view === "book") {
    return (
      <>
        <a href="#main-content" class="skip-link">
          Skip to booking
        </a>
        <BookingFlow
          api={api}
          session={session}
          onAuthenticated={handleAuthenticated}
          initialClinician={selectedClinician}
          initialOpening={selectedOpening}
          previewMinutes={minutes}
          onExit={() => navigate(session ? "visits" : "home")}
          onConfirmed={() => {}}
          onOpenVisits={() => navigate(session ? "visits" : "auth")}
        />
      </>
    );
  }

  if (view === "visits") {
    if (!session) {
      return (
        <div class="patient-shell">
          <a href="#main-content" class="skip-link">
            Skip to sign in
          </a>
          <header class="booking-topbar">
            <button type="button" class="wordmark" style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }} onClick={() => navigate("home")}>
              <HarbourMark size={38} />
              <span class="wordmark-text">Harbour Health</span>
            </button>
            <span />
            <button type="button" class="btn btn-quiet booking-topbar-exit" onClick={() => navigate("home")}>
              Close <CloseIcon size={18} />
            </button>
          </header>
          <main id="main-content" class="patient-main" style={{ maxWidth: "520px" }}>
            <h1 class="booking-heading">
              Sign in to <em>your visits</em>
            </h1>
            {sessionNotice && <div class="notice notice-warning">{sessionNotice}</div>}
            <AuthPanel
              api={api}
              onAuthenticated={(s) => {
                handleAuthenticated(s);
                navigate("visits");
              }}
            />
          </main>
        </div>
      );
    }

    return (
      <>
        <a href="#main-content" class="skip-link">
          Skip to my visits
        </a>
        <PatientPortal
          api={api}
          session={session}
          onBookNew={() => startBooking(null, null)}
          onBookWithClinician={(doc) => startBooking(doc, null)}
          onSignOut={handleSignOut}
          onGoHome={() => navigate("home")}
        />
      </>
    );
  }

  if (view === "auth") {
    return (
      <div class="patient-shell">
        <a href="#main-content" class="skip-link">
          Skip to sign in
        </a>
        <header class="booking-topbar">
          <button type="button" class="wordmark" style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }} onClick={() => navigate("home")}>
            <HarbourMark size={38} />
            <span class="wordmark-text">Harbour Health</span>
          </button>
          <span />
          <button type="button" class="btn btn-quiet booking-topbar-exit" onClick={() => navigate("home")}>
            Close <CloseIcon size={18} />
          </button>
        </header>
        <main id="main-content" class="patient-main" style={{ maxWidth: "520px" }}>
          <h1 class="booking-heading">
            Welcome <em>back.</em>
          </h1>
          {sessionNotice && <div class="notice notice-warning">{sessionNotice}</div>}
          <AuthPanel
            api={api}
            contextNote="Sign in to view your upcoming appointment pass, reschedule a visit, or create a fictional portfolio account."
            onAuthenticated={(s) => {
              handleAuthenticated(s);
              navigate("visits");
            }}
          />
        </main>
      </div>
    );
  }

  return (
    <div id="top" class="patient-shell">
      <a href="#main-content" class="skip-link">
        Skip to content
      </a>

      <main id="main-content">
        <Hero
          minutes={minutes}
          onMinutesChange={setMinutes}
          onFindTime={() => startBooking(null, null)}
          onOpenVisits={() => navigate("visits")}
          onOpenAuth={() => navigate("auth")}
          account={session?.account ?? null}
        />

        <HomeEditorial
          api={api}
          onSelectClinician={(doc, opening) => startBooking(doc, opening ?? null)}
          onStartBooking={() => startBooking(null, null)}
        />
      </main>

      <footer class="site-footer">
        <div>
          <strong>Harbour Health</strong> · Fictional Melbourne portfolio clinic by Lorenzo Dario Ben
          {IS_DEMO_MODE && (
            <span style={{ display: "block", marginTop: "4px", fontSize: "0.82rem", color: "var(--muted)" }}>
              Interactive browser preview (changes stay in your browser, shared with Staff operations).{" "}
              <button
                type="button"
                class="btn-link"
                style={{ minHeight: "auto", fontSize: "0.82rem", padding: 0 }}
                onClick={() => {
                  resetDemoState();
                  window.location.reload();
                }}
              >
                Reset demo data
              </button>
            </span>
          )}
        </div>
        <div class="footer-links">
          <a href="/observatory.html">Booking Observatory</a>
          <a href="/admin.html">Staff operations</a>
        </div>
      </footer>
    </div>
  );
}

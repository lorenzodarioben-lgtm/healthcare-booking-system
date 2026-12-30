import "../styles/staff.css";
import { useEffect, useState } from "preact/hooks";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import { CLEARED_NIGHTLY } from "../lib/host.ts";
import { staffSession, useSession } from "../lib/session.ts";
import { Waiting, Wordmark } from "../ui/atoms.tsx";
import { View } from "./View.tsx";
import { Account } from "../patient/Account.tsx";
import { Activity } from "./Activity.tsx";
import { Clinicians } from "./Clinicians.tsx";
import { Health } from "./Health.tsx";
import { Palette } from "./Palette.tsx";
import { People } from "./People.tsx";
import { Schedule } from "./Schedule.tsx";

const PLACES = [
  ["/admin", "Schedule"],
  ["/admin/people", "Patients"],
  ["/admin/clinicians", "Clinicians"],
  ["/admin/activity", "Activity"],
  ["/admin/health", "Service"],
] as const;

export default function Staff() {
  const { status, session, ended } = useSession(staffSession);
  useEffect(() => void staffSession.resume(), []);
  // Someone who was already here sees the desk being laid while the service checks them.
  // Nothing private is asked for, by any screen, until it has answered.
  if (!session && (status === "checking" || (status === "out" && !ended && staffSession.remembers())))
    return <Desk token="" email="" />;
  if (!session) return <Door />;
  return <Desk token={session.token} email={session.me.email} />;
}

function Door() {
  useArrival("Staff sign in");
  return (
    <main id="content" class="entrance">
      <div class="entrance__paper">
        <Wordmark />
        <h1 class="sign sign--page" tabIndex={-1} data-arrive>
          The other side of the desk
        </h1>
        <Account store={staffSession} join={false} submit="Sign in to the desk" />
        <a class="link" href="/">
          Go to the clinic
        </a>
        <p class="small">
          A fictional clinic. Every person and visit here is sample data.
          {CLEARED_NIGHTLY && " Nobody has a staff account on this public copy."}
        </p>
      </div>
      <View />
    </main>
  );
}

function Desk({ token, email }: { token: string; email: string }) {
  const { path, query } = usePlace();
  const [seeking, setSeeking] = useState(false);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setSeeking((open) => !open);
      }
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  const mac = /mac|iphone|ipad/i.test(navigator.userAgent);
  const at =
    PLACES.findLast(
      ([href]) => path === href || (href !== "/admin" && path.startsWith(`${href}/`)),
    ) ?? null;
  return (
    <div class="desk">
      <header class="desk__top">
        <Wordmark href="/admin" label="Harbour Health, staff schedule" />
        <nav class="desk__nav" aria-label="Staff">
          {PLACES.map(([href, name]) => (
            <a
              key={href}
              href={href}
              aria-current={at?.[0] === href ? "page" : undefined}
            >
              {name}
            </a>
          ))}
        </nav>
        <button
          class="desk__seek"
          type="button"
          onClick={() => setSeeking(true)}
          aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
        >
          <svg
            viewBox="0 0 16 16"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.6" />
            <path d="m10.5 10.5 4 4" />
          </svg>
          <span>Find</span>
          <kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
        </button>
        <button
          class="desk__out"
          type="button"
          onClick={() => void staffSession.signOut()}
          title={email}
        >
          Sign out
        </button>
      </header>
      {!token && path !== "/admin" ? (
        <main id="content" class="room-for">
          <Waiting>One moment</Waiting>
        </main>
      ) : path === "/admin/people" ? (
        <People token={token} />
      ) : path === "/admin/clinicians" ? (
        <Clinicians token={token} />
      ) : path === "/admin/activity" ? (
        <Activity token={token} />
      ) : path === "/admin/health" ? (
        <Health />
      ) : path === "/admin" ? (
        <Schedule token={token} />
      ) : (
        <main id="content" class="room-for">
          <h1 class="sign sign--page" tabIndex={-1} data-arrive>
            Nothing is filed here
          </h1>
          <a class="link" href="/admin">
            Go to the schedule
          </a>
        </main>
      )}
      {seeking && token && (
        <Palette
          token={token}
          here={path === "/admin" ? query : new URLSearchParams()}
          onClose={() => setSeeking(false)}
          onGo={(to) => {
            setSeeking(false);
            navigate(to);
          }}
        />
      )}
    </div>
  );
}

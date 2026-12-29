import { useEffect, useState } from "preact/hooks";
import { api } from "../lib/api.ts";
import { useArrival } from "../lib/router.ts";
import { clock, wall } from "../lib/time.ts";
import { Note, Waiting } from "../ui/atoms.tsx";
import { plainly, useLoad } from "../ui/data.ts";

/** What each part being well, or not, means for the person at the desk. */
export function Health() {
  useArrival("Service");
  const [at, setAt] = useState<number | null>(null);
  const health = useLoad(
    "health",
    async (signal) => {
      const began = performance.now();
      const answer = await api.health(signal);
      return { ...answer, took: Math.round(performance.now() - began) };
    },
    { keep: true },
  );
  useEffect(() => {
    if (health.data) setAt(Date.now());
  }, [health.data]);
  const state = health.data;
  const parts = state && [
    {
      name: "Schedule",
      ok: state.database === "connected",
      well: "Visits and hours can be read and saved.",
      ill: "Visits can’t be read or saved until the database is back.",
    },
    {
      name: "Sign-in",
      ok: state.redis === "connected",
      well: "People can sign in, and signing out takes effect at once.",
      ill: "Nobody can use a signed-in page until the session store is back.",
    },
    {
      name: "Messages",
      ok: state.messaging === "connected",
      well: "Changes are being handed on.",
      ill: "Bookings still work. Messages wait and are handed on later.",
    },
  ];
  const waiting = state?.outbox.pending ?? 0;
  const stuck = state?.outbox.failed ?? 0;
  return (
    <main id="content" class="room-for">
      <div class="room-for__head">
        <h1 class="sign sign--page" tabIndex={-1} data-arrive>
          Service
        </h1>
        <button
          class="act act--small act--line"
          type="button"
          data-busy={health.loading || undefined}
          onClick={health.reload}
        >
          Check now
        </button>
      </div>
      {health.error ? (
        <Note bad alert title={plainly(health.error)}>
          <span>The desk can’t reach the clinic’s service from here.</span>
        </Note>
      ) : !state || !parts ? (
        <Waiting>Asking the service</Waiting>
      ) : (
        <>
          <dl class="vitals">
            {parts.map((part) => (
              <div key={part.name} data-ok={part.ok}>
                <dt class="sign sign--name">{part.name}</dt>
                <dd>
                  <b>{part.ok ? "Working" : "Not reachable"}</b>
                  <span>{part.ok ? part.well : part.ill}</span>
                </dd>
              </div>
            ))}
            <div data-ok={!stuck}>
              <dt class="sign sign--name">Waiting messages</dt>
              <dd>
                <b>
                  {state.outbox.enabled
                    ? `${waiting} waiting, ${stuck} stopped`
                    : "Switched off"}
                </b>
                <span>
                  {stuck
                    ? "Stopped messages need someone to release them. The runbook says how."
                    : "Each saved visit leaves one message for other systems. Deliveries here are simulated."}
                </span>
              </dd>
            </div>
          </dl>
          <p class="small room-for__foot">
            Checked at {at ? clock(wall(at).minutes) : ""}. The answer took{" "}
            {state.took} ms from this browser. This is one reading, not a
            history.
          </p>
        </>
      )}
    </main>
  );
}

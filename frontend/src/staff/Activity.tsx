import { api, type AuditEvent } from "../lib/api.ts";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import {
  addDays,
  CLINIC_ZONE,
  clockParts,
  instantAt,
  isDate,
  longDate,
  wall,
} from "../lib/time.ts";
import { Figures, Note, Waiting } from "../ui/atoms.tsx";
import { plainly, useLoad } from "../ui/data.ts";
import { Pages } from "./People.tsx";
import { useGuard } from "./useDesk.ts";

const ACTIONS: Record<string, string> = {
  "appointment.created": "Visit booked",
  "appointment.updated": "Visit changed",
  "appointment.cancelled": "Visit cancelled",
  "appointment.deleted": "Visit erased",
  "availability.replaced": "Hours changed",
  "clinician.created": "Clinician added",
  "patient.record.created": "Patient added",
  "auth.login.succeeded": "Signed in",
  "auth.login.failed": "Sign-in refused",
  "auth.register.succeeded": "Account created",
  "auth.session.revoked": "Signed out",
  "authorization.denied": "Access refused",
};
const RESULTS: Record<string, string> = {
  success: "Done",
  failure: "Failed",
  denied: "Refused",
};
const ROLES: Record<string, string> = {
  admin: "Staff",
  patient: "Patient",
  doctor: "Clinician",
};

/** Who did what, newest first, exactly as the service recorded it. */
export function Activity({ token }: { token: string }) {
  useArrival("Activity");
  const { query } = usePlace();
  const page = Math.max(1, Number(query.get("page")) || 1);
  const today = wall(Date.now(), CLINIC_ZONE).date;
  const day = isDate(query.get("day")) ? query.get("day")! : "";
  const action = query.get("action") ?? "";
  const result = query.get("result") ?? "";
  const from = day ? instantAt(day, 0) : null;
  const to = day ? instantAt(addDays(day, 1), 0) : null;
  const events = useLoad(
    `audit:${page}:${action}:${result}:${day}`,
    (signal) =>
      api.audit(
        {
          page,
          pageSize: 25,
          action: action || undefined,
          result: result || undefined,
          from: from ?? undefined,
          to: to ?? undefined,
        },
        token,
        signal,
      ),
    { keep: true },
  );
  useGuard(events.error);
  const set = (name: string, value: string) => {
    const next = new URLSearchParams(location.search);
    value ? next.set(name, value) : next.delete(name);
    next.delete("page");
    navigate(`/admin/activity${next.size ? `?${next}` : ""}`, {
      replace: true,
    });
  };
  const days = new Map<string, AuditEvent[]>();
  for (const event of events.data?.items ?? []) {
    const date = wall(event.occurredAt).date;
    days.set(date, [...(days.get(date) ?? []), event]);
  }
  return (
    <main id="content" class="room-for">
      <div class="room-for__head">
        <h1 class="sign sign--page" tabIndex={-1} data-arrive>
          Activity
        </h1>
      </div>
      <div class="filters">
        <div class="field">
          <label for="audit-action">What happened</label>
          <select
            id="audit-action"
            value={action}
            onChange={(event) => set("action", event.currentTarget.value)}
          >
            <option value="">Everything</option>
            {Object.entries(ACTIONS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div class="field">
          <label for="audit-result">Result</label>
          <select
            id="audit-result"
            value={result}
            onChange={(event) => set("result", event.currentTarget.value)}
          >
            <option value="">Any result</option>
            {Object.entries(RESULTS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div class="field">
          <label for="audit-day">Day</label>
          <input
            id="audit-day"
            type="date"
            value={day}
            max={today}
            onChange={(event) => set("day", event.currentTarget.value)}
          />
        </div>
        <button
          class="act act--small act--line"
          type="button"
          onClick={events.reload}
        >
          Refresh
        </button>
      </div>
      {events.error ? (
        <Note bad alert title={plainly(events.error)} />
      ) : !events.data ? (
        <Waiting>Reading the record</Waiting>
      ) : (
        <div class="log" data-waiting={events.loading || undefined}>
          {[...days].map(([date, items]) => (
            <section key={date}>
              <h2 class="sign sign--part">
                <Figures>{longDate(date)}</Figures>
              </h2>
              <table>
                <thead class="reader">
                  <tr>
                    <th>Time</th>
                    <th>What happened</th>
                    <th>Who</th>
                    <th>Record</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((event) => {
                    const { digits, half } = clockParts(
                      wall(event.occurredAt).minutes,
                    );
                    return (
                      <tr key={event.id} data-result={event.result}>
                        <td class="log__time">
                          <b class="sign time">
                            <Figures>{digits}</Figures>
                          </b>{" "}
                          <i>{half}</i>
                        </td>
                        <td>
                          <b>{ACTIONS[event.action] ?? event.action}</b>
                          {event.result !== "success" && (
                            <span class="log__bad">
                              {RESULTS[event.result] ?? event.result}
                            </span>
                          )}
                        </td>
                        <td>
                          {event.actorRole
                            ? (ROLES[event.actorRole] ?? event.actorRole)
                            : "Not signed in"}
                          <span class="log__actor">{event.actor}</span>
                        </td>
                        <td>
                          {event.targetType === "appointment" &&
                          event.targetId ? (
                            <a
                              class="link"
                              href={`/admin?visit=${event.targetId}`}
                            >
                              Visit {event.targetId}
                            </a>
                          ) : event.targetType === "clinician" ||
                            event.targetType === "patient" ? (
                            `${event.targetType[0].toUpperCase()}${event.targetType.slice(1)} ${event.targetId ?? ""}`
                          ) : (
                            ""
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ))}
          {!events.data.items.length && (
            <p class="quiet">Nothing was recorded that matches.</p>
          )}
          <Pages
            page={events.data.page}
            pages={Math.min(200, events.data.totalPages)}
            total={events.data.total}
            noun="event"
          />
        </div>
      )}
      <p class="small room-for__foot">
        Times are clinic time. Names, contact details and notes are never
        written to this record.
      </p>
    </main>
  );
}

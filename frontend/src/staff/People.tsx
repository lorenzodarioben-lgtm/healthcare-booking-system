import { useEffect, useRef, useState } from "preact/hooks";
import { api, ApiError, type Patient } from "../lib/api.ts";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import { interval, longDate, shortDate, timeOf, wall } from "../lib/time.ts";
import { Arrow, Left, Note, Right, Waiting } from "../ui/atoms.tsx";
import { plainly, useClinicians, useLoad } from "../ui/data.ts";
import { zoneOf } from "./desk.ts";
import { WORDS } from "./Grid.tsx";
import { Cross } from "./Inspector.tsx";
import { useGuard, useSettled } from "./useDesk.ts";

const set = (change: Record<string, string | number | null>, push = false) => {
  const next = new URLSearchParams(location.search);
  for (const [name, value] of Object.entries(change))
    value === null || value === ""
      ? next.delete(name)
      : next.set(name, String(value));
  navigate(`${location.pathname}${next.size ? `?${next}` : ""}`, {
    replace: !push,
  });
};

export function People({ token }: { token: string }) {
  useArrival("Patients");
  const { query } = usePlace();
  const [text, setText] = useState(query.get("q") ?? "");
  const q = useSettled(text);
  const page = Math.max(1, Number(query.get("page")) || 1);
  const id = Number(query.get("id")) || null;
  const adding = query.has("new");
  const typed = useRef(false);
  useEffect(() => {
    if (typed.current) set({ q, page: null });
  }, [q]);
  // The palette can bring a different search to a page that is already open.
  const arrived = query.get("q") ?? "";
  useEffect(() => {
    if (arrived !== q) {
      typed.current = false;
      setText(arrived);
    }
  }, [arrived]);
  const found = useLoad(
    `people:${q}:${page}`,
    (signal) =>
      api.patients({ q: q || undefined, page, pageSize: 20 }, token, signal),
    { keep: true },
  );
  useGuard(found.error);
  const people = found.data;
  return (
    <main id="content" class="room-for room-for--split">
      <div>
        <div class="room-for__head">
          <h1 class="sign sign--page" tabIndex={-1} data-arrive>
            Patients
          </h1>
          <button
            class="act act--small"
            type="button"
            onClick={() => set({ new: 1, id: null })}
          >
            Add a patient <Arrow />
          </button>
        </div>
        <div class="field room-for__find">
          <label for="people-q">Name, email or phone</label>
          <input
            id="people-q"
            type="search"
            autocomplete="off"
            value={text}
            onInput={(event) => {
              typed.current = true;
              setText(event.currentTarget.value);
            }}
          />
        </div>
        {found.error ? (
          <Note bad alert title={plainly(found.error)}>
            <button class="link" type="button" onClick={found.reload}>
              Try again
            </button>
          </Note>
        ) : !people ? (
          <Waiting>Opening the directory</Waiting>
        ) : (
          <>
            <ul class="ledger" data-waiting={found.loading || undefined}>
              {people.items.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    aria-pressed={id === person.id}
                    onClick={() => set({ id: person.id, new: null })}
                  >
                    <b class="sign">{person.fullName}</b>
                    <span>{person.phone || "No phone number"}</span>
                    <span>{person.email}</span>
                  </button>
                </li>
              ))}
            </ul>
            {!people.items.length && <p class="quiet">Nobody matches “{q}”.</p>}
            <Pages
              page={people.page}
              pages={people.totalPages}
              total={people.total}
              noun="patient"
            />
          </>
        )}
      </div>
      {(id || adding) && (
        <aside
          class="panel"
          aria-label={adding ? "New patient" : "Patient record"}
        >
          {adding ? (
            <div class="card">
              <div class="card__top">
                <p class="status">New record</p>
                <button
                  class="close"
                  type="button"
                  aria-label="Close"
                  onClick={() => set({ new: null })}
                >
                  <Cross />
                </button>
              </div>
              <h2 class="sign card__name">
                New patient
              </h2>
              <NewPatient
                token={token}
                onLeave={() => set({ new: null })}
                onDone={(person) => {
                  found.reload();
                  set({ new: null, id: person.id });
                }}
              />
            </div>
          ) : (
            <Record key={id} id={id!} token={token} />
          )}
        </aside>
      )}
    </main>
  );
}

export function Pages({
  page,
  pages,
  total,
  noun,
}: {
  page: number;
  pages: number;
  total: number;
  noun: string;
}) {
  return (
    <nav class="pages" aria-label="Pages">
      <p class="small" role="status">
        {total.toLocaleString("en-AU")} {total === 1 ? noun : `${noun}s`}
        {pages > 1 && `, page ${page} of ${pages}`}
      </p>
      {pages > 1 && (
        <>
          <button
            class="turner"
            type="button"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => set({ page: page - 1 > 1 ? page - 1 : null }, true)}
          >
            <Left />
          </button>
          <button
            class="turner"
            type="button"
            aria-label="Next page"
            disabled={page >= pages}
            onClick={() => set({ page: page + 1 }, true)}
          >
            <Right />
          </button>
        </>
      )}
    </nav>
  );
}

function Record({ id, token }: { id: number; token: string }) {
  const patient = useLoad(`patient:${id}`, (signal) =>
    api.patient(id, token, signal),
  );
  const doctors = useClinicians().data ?? [];
  const name = patient.data?.fullName;
  // Visits can be searched by name, so the name finds them and the record's id settles whose they are.
  const visits = useLoad(name ? `of:${id}` : null, async (signal) => {
    const found = await api.visits(
      { q: name, sort: "scheduledAtDesc", pageSize: 100 },
      token,
      signal,
    );
    return found.items.filter((visit) => visit.patientId === id);
  });
  useGuard(patient.error, visits.error);
  const person = patient.data;
  return (
    <div class="card">
      <div class="card__top">
        <p class="small">Patient record</p>
        <button
          class="close"
          type="button"
          aria-label="Close this record"
          onClick={() => set({ id: null })}
        >
          <Cross />
        </button>
      </div>
      {patient.error ? (
        <Note bad alert title={plainly(patient.error)} />
      ) : !person ? (
        <Waiting>Opening the record</Waiting>
      ) : (
        <>
          <h2 class="sign card__name">{person.fullName}</h2>
          <dl class="facts">
            {(
              [
                ["Phone", person.phone],
                ["Email", person.email],
                [
                  "Born",
                  person.dateOfBirth
                    ? longDate(person.dateOfBirth.slice(0, 10)) +
                      ` ${person.dateOfBirth.slice(0, 4)}`
                    : "",
                ],
                ["Note", person.notes],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd class={value ? undefined : "quiet"}>
                  {value || "Not recorded"}
                </dd>
              </div>
            ))}
          </dl>
          <a class="act act--wide" href={`/admin?for=${person.id}`}>
            Book a visit <Arrow />
          </a>
          <h3>Visits</h3>
          {visits.error ? (
            <p class="quiet">{plainly(visits.error)}</p>
          ) : !visits.data ? (
            <Waiting>Finding visits</Waiting>
          ) : visits.data.length ? (
            <ul class="picks picks--visits">
              {visits.data.map((visit) => {
                const doctor = doctors.find(
                  (item) => item.id === visit.doctorId,
                );
                const zone = zoneOf(doctor);
                const day = wall(visit.startAt ?? visit.date, zone).date;
                return (
                  <li key={visit.id}>
                    <a
                      href={`/admin?date=${day}&visit=${visit.id}`}
                      data-status={visit.status}
                    >
                      <b>
                        {shortDate(day)},{" "}
                        {visit.startAt && visit.endAt
                          ? interval(visit.startAt, visit.endAt, zone)
                          : timeOf(visit.date, zone)}
                      </b>
                      <span>
                        {doctor?.fullName ?? visit.specialist},{" "}
                        {WORDS[visit.status].toLowerCase()}
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p class="quiet">No visits yet.</p>
          )}
        </>
      )}
    </div>
  );
}

export function NewPatient({
  token,
  name = "",
  onDone,
  onLeave,
}: {
  token: string;
  name?: string;
  onDone: (patient: Patient) => void;
  onLeave: () => void;
}) {
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current
      ?.querySelector<HTMLInputElement>('[aria-invalid="true"]')
      ?.focus();
  }, [wrong]);
  const send = async (event: Event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form.current!)) as Record<
      string,
      string
    >;
    const missing: Record<string, string> = {};
    if (values.fullName.trim().length < 2)
      missing.fullName = "Enter a name of at least two letters.";
    if (!/^\S+@\S+\.\S+$/.test(values.email.trim()))
      missing.email = "Enter an email address, like name@example.com.";
    setWrong(missing);
    if (Object.keys(missing).length || busy) return;
    setBusy(true);
    try {
      onDone(await api.addPatient(values, token));
    } catch (error) {
      const fields =
        error instanceof ApiError ? Object.keys(error.fields).join(" ") : "";
      setWrong(
        error instanceof ApiError && error.status === 409
          ? { email: "Another patient already has this email." }
          : /email/.test(fields)
            ? { email: "The clinic didn’t accept this email address." }
            : /dateOfBirth/.test(fields)
              ? { dateOfBirth: "The clinic didn’t accept this date." }
              : { form: plainly(error) },
      );
    } finally {
      setBusy(false);
    }
  };
  const field = (
    id: string,
    label: string,
    props: Record<string, unknown> = {},
  ) => (
    <div class="field">
      <label for={`person-${id}`}>{label}</label>
      <input
        id={`person-${id}`}
        name={id}
        autocomplete="off"
        aria-invalid={wrong[id] ? "true" : undefined}
        aria-describedby={wrong[id] ? `person-${id}-wrong` : undefined}
        {...props}
      />
      {wrong[id] && (
        <p class="wrong" id={`person-${id}-wrong`}>
          {wrong[id]}
        </p>
      )}
    </div>
  );
  return (
    <form class="form" ref={form} noValidate onSubmit={send}>
      <p class="small">Use invented details only. This is a demonstration.</p>
      {field("fullName", "Name", {
        defaultValue: name,
        autofocus: true,
        maxLength: 120,
      })}
      {field("email", "Email", { type: "email", maxLength: 254 })}
      {field("phone", "Phone (optional)", { type: "tel", maxLength: 40 })}
      {field("dateOfBirth", "Date of birth (optional)", { type: "date" })}
      {wrong.form && <Note bad alert title={wrong.form} />}
      <div class="card__more">
        <button
          class="act act--small"
          type="submit"
          data-busy={busy || undefined}
        >
          Add patient
        </button>
        <button class="link" type="button" onClick={onLeave}>
          Leave it
        </button>
      </div>
    </form>
  );
}

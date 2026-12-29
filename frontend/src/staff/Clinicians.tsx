import { useMemo, useRef, useState } from "preact/hooks";
import { api, ApiError, type Doctor, type HoursWindow } from "../lib/api.ts";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import { clock, zoneName } from "../lib/time.ts";
import { WeekHours } from "../patient/Team.tsx";
import { Arrow, Note, Portrait, Waiting } from "../ui/atoms.tsx";
import { clinicians, plainly, useClinicians, useLoad } from "../ui/data.ts";
import { hoursProblem, minutesOf, openOn, spanOf, timeText } from "./desk.ts";
import { Cross } from "./Inspector.tsx";
import { forgetHours, useGuard } from "./useDesk.ts";

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const open = (to: string | null) =>
  navigate(`/admin/clinicians${to ? `?${to}` : ""}`, { replace: true });

export function Clinicians({ token }: { token: string }) {
  useArrival("Clinicians");
  const { query } = usePlace();
  const [turn, setTurn] = useState(0);
  const doctors = useClinicians();
  const [added, setAdded] = useState<Doctor[]>([]);
  const team = [
    ...(doctors.data ?? []),
    ...added.filter(
      (item) => !doctors.data?.some((doctor) => doctor.id === item.id),
    ),
  ];
  const chosen =
    team.find((doctor) => doctor.id === Number(query.get("id"))) ?? null;
  const adding = query.has("new");
  return (
    <main id="content" class="room-for room-for--split">
      <div>
        <div class="room-for__head">
          <h1 class="sign sign--page" tabIndex={-1} data-arrive>
            Clinicians
          </h1>
          <button
            class="act act--small"
            type="button"
            onClick={() => open("new=1")}
          >
            Add a clinician <Arrow />
          </button>
        </div>
        {doctors.error ? (
          <Note bad alert title={plainly(doctors.error)}>
            <button class="link" type="button" onClick={doctors.reload}>
              Try again
            </button>
          </Note>
        ) : !doctors.data ? (
          <Waiting>Finding the team</Waiting>
        ) : (
          <ul class="staffing">
            {team.map((doctor) => (
              <li
                key={doctor.id}
                data-chosen={chosen?.id === doctor.id || undefined}
              >
                <Portrait doctor={doctor} />
                <div>
                  <h2 class="sign sign--name">{doctor.fullName}</h2>
                  <p class="quiet">{doctor.specialty}</p>
                  <p class="quiet">{doctor.location}</p>
                  <div class="card__more">
                    <a class="link" href={`/admin?view=week&who=${doctor.id}`}>
                      Week
                    </a>
                    <button
                      class="link"
                      type="button"
                      aria-pressed={chosen?.id === doctor.id}
                      onClick={() => open(`id=${doctor.id}`)}
                    >
                      Change hours
                    </button>
                  </div>
                </div>
                <Usual doctor={doctor} turn={turn} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {(chosen || adding) && (
        <aside
          class="panel"
          aria-label={adding ? "New clinician" : "Weekly hours"}
        >
          {adding ? (
            <AddClinician
              token={token}
              onDone={(doctor) => {
                setAdded([...added, doctor]);
                void clinicians(true);
                open(`id=${doctor.id}`);
              }}
            />
          ) : (
            <HoursEditor
              key={chosen!.id}
              doctor={chosen!}
              token={token}
              onSaved={() => {
                forgetHours();
                void clinicians(true).then(doctors.reload);
                setTurn(turn + 1);
              }}
            />
          )}
        </aside>
      )}
    </main>
  );
}

function Usual({ doctor, turn }: { doctor: Doctor; turn: number }) {
  const hours = useLoad(
    `usual:${doctor.id}:${turn}`,
    (signal) => api.hours(doctor.id, signal),
    { keep: true },
  );
  if (hours.error) return <p class="quiet">{plainly(hours.error)}</p>;
  if (!hours.data) return <Waiting>Finding hours</Waiting>;
  return hours.data.length ? (
    <WeekHours windows={hours.data} />
  ) : (
    <p class="quiet">No hours published, so nobody can book.</p>
  );
}

const quarters = Array.from({ length: 96 }, (_, index) => index * 15);
const zones = () => {
  const all =
    (
      Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf?.("timeZone") ?? [];
  return all.filter(
    (zone) => zone.startsWith("Australia/") || zone === "Pacific/Auckland",
  );
};
const same = (a: HoursWindow[], b: HoursWindow[]) => {
  const text = (list: HoursWindow[]) =>
    list
      .map((item) => `${item.dayOfWeek} ${item.startTime} ${item.endTime}`)
      .sort()
      .join();
  return text(a) === text(b);
};

function HoursEditor({
  doctor,
  token,
  onSaved,
}: {
  doctor: Doctor;
  token: string;
  onSaved: () => void;
}) {
  const [turn, setTurn] = useState(0);
  const read = useLoad(`edit:${doctor.id}:${turn}`, (signal) =>
    api.hours(doctor.id, signal),
  );
  const ahead = useLoad(`ahead:${doctor.id}`, (signal) =>
    api.visits(
      {
        doctorId: doctor.id,
        status: "Booked",
        from: new Date().toISOString(),
        pageSize: 100,
        sort: "scheduledAtAsc",
      },
      token,
      signal,
    ),
  );
  const [draft, setDraft] = useState<HoursWindow[] | null>(null);
  const [zone, setZone] = useState(doctor.timeZone);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<{
    bad?: boolean;
    title: string;
    body?: string;
  } | null>(null);
  useGuard(read.error, ahead.error);
  const windows = draft ?? read.data ?? [];
  const changed = Boolean(
    read.data && (!same(windows, read.data) || zone !== doctor.timeZone),
  );
  const problem = hoursProblem(windows);
  const outside = useMemo(
    () =>
      (ahead.data?.items ?? []).filter((visit) => {
        const span = spanOf(visit, zone);
        return !openOn(windows, span.date).some(
          (item) => item.from <= span.from && item.to >= span.to,
        );
      }).length,
    [ahead.data, windows, zone],
  );
  const edit = (next: HoursWindow[]) => {
    setTold(null);
    setDraft(next);
  };
  const save = async () => {
    if (!read.data || busy || problem || !changed) return;
    setBusy(true);
    setTold(null);
    try {
      // The service keeps whichever hours were saved last, so look once more before writing.
      const now = await api.hours(doctor.id);
      if (!same(now, read.data)) {
        setTold({
          bad: true,
          title: "Someone else changed these hours.",
          body: "Theirs are shown now. Make your change again if it’s still needed.",
        });
        setDraft(null);
        setTurn(turn + 1);
        return;
      }
      await api.saveHours(doctor.id, zone, windows, token);
      setDraft(windows);
      setTurn(turn + 1);
      setTold({
        title: "Hours saved.",
        body: "New bookings follow them from now on.",
      });
      onSaved();
    } catch (error) {
      setTold({
        bad: true,
        title: "The hours weren’t saved.",
        body: plainly(error),
      });
    } finally {
      setBusy(false);
    }
  };
  const pick = (
    value: string,
    label: string,
    onPick: (value: string) => void,
  ) => (
    <select
      value={value}
      aria-label={label}
      onChange={(event) => onPick(event.currentTarget.value)}
    >
      {quarters.map((minutes) => (
        <option key={minutes} value={timeText(minutes)}>
          {clock(minutes)}
        </option>
      ))}
    </select>
  );
  return (
    <div class="card">
      <div class="card__top">
        <p class="small">Weekly hours</p>
        <button
          class="close"
          type="button"
          aria-label="Close these hours"
          onClick={() => open(null)}
        >
          <Cross />
        </button>
      </div>
      <h2 class="sign card__name">{doctor.fullName}</h2>
      {read.error ? (
        <Note bad alert title={plainly(read.error)} />
      ) : !read.data && !draft ? (
        <Waiting>Finding hours</Waiting>
      ) : (
        <>
          <div class="field">
            <label for="hours-zone">Clinic clock</label>
            <select
              id="hours-zone"
              value={zone}
              onChange={(event) => setZone(event.currentTarget.value)}
            >
              {[...new Set([zone, doctor.timeZone, ...zones(), "UTC"])].map(
                (item) => (
                  <option key={item} value={item}>
                    {zoneName(item)}
                  </option>
                ),
              )}
            </select>
          </div>
          <div class="week-hours">
            {[1, 2, 3, 4, 5, 6, 0].map((day) => {
              const mine = windows
                .map((item, index) => ({ item, index }))
                .filter(({ item }) => item.dayOfWeek === day)
                .sort((a, b) =>
                  a.item.startTime.localeCompare(b.item.startTime),
                );
              const last = mine.at(-1)?.item;
              const end = last ? minutesOf(last.endTime) : 0;
              const change = (index: number, value: Partial<HoursWindow>) =>
                edit(
                  windows.map((item, at) =>
                    at === index ? { ...item, ...value } : item,
                  ),
                );
              return (
                <fieldset key={day}>
                  <legend>{DAYS[day]}</legend>
                  {mine.map(({ item, index }, at) => (
                    <div class="week-hours__row" key={index}>
                      {pick(item.startTime, `${DAYS[day]}, from`, (startTime) =>
                        change(index, { startTime }),
                      )}
                      <span aria-hidden="true">–</span>
                      {pick(item.endTime, `${DAYS[day]}, until`, (endTime) =>
                        change(index, { endTime }),
                      )}
                      <button
                        class="close"
                        type="button"
                        aria-label={`Remove ${DAYS[day]} ${clock(minutesOf(item.startTime))} to ${clock(minutesOf(item.endTime))}`}
                        onClick={() =>
                          edit(
                            windows.filter((_, position) => position !== index),
                          )
                        }
                      >
                        <Cross />
                      </button>
                      {at < mine.length - 1 && (
                        <small>
                          Break until{" "}
                          {clock(minutesOf(mine[at + 1].item.startTime))}
                        </small>
                      )}
                    </div>
                  ))}
                  {!mine.length && <span class="quiet">Not in</span>}
                  {end < 23 * 60 && (
                    <button
                      class="link small"
                      type="button"
                      onClick={() =>
                        edit([
                          ...windows,
                          last
                            ? {
                                dayOfWeek: day,
                                startTime: timeText(
                                  Math.min(end + 60, 22 * 60),
                                ),
                                endTime: timeText(
                                  Math.min(end + 240, 23 * 60 + 45),
                                ),
                              }
                            : {
                                dayOfWeek: day,
                                startTime: "09:00",
                                endTime: "17:00",
                              },
                        ])
                      }
                    >
                      {last ? "Add hours after a break" : "Add hours"}
                    </button>
                  )}
                </fieldset>
              );
            })}
          </div>
          {problem && <Note bad alert title={problem} />}
          {changed && !problem && outside > 0 && (
            <Note
              title={`${outside} confirmed ${outside === 1 ? "visit falls" : "visits fall"} outside these hours.`}
            >
              <span>
                {outside === 1 ? "It stays" : "They stay"} in the schedule until
                someone moves or cancels {outside === 1 ? "it" : "them"}.
              </span>
            </Note>
          )}
          {told && (
            <Note bad={told.bad} alert={told.bad} title={told.title}>
              {told.body && (
                <span role={told.bad ? undefined : "status"}>{told.body}</span>
              )}
            </Note>
          )}
          <div class="card__acts card__acts--stay">
            <button
              class="act act--wide"
              type="button"
              data-busy={busy || undefined}
              aria-disabled={!changed || Boolean(problem) || undefined}
              onClick={() => void save()}
            >
              Save hours <Arrow />
            </button>
            {changed && (
              <button
                class="link"
                type="button"
                onClick={() => {
                  setDraft(null);
                  setZone(doctor.timeZone);
                  setTold(null);
                }}
              >
                Undo changes
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function AddClinician({
  token,
  onDone,
}: {
  token: string;
  onDone: (doctor: Doctor) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState("");
  const send = async (event: Event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form.current!)) as Record<
      string,
      string
    >;
    if (Object.values(values).some((value) => value.trim().length < 2))
      return setWrong("Fill in all three, with at least two letters each.");
    setBusy(true);
    setWrong("");
    try {
      onDone(
        await api.addDoctor(
          {
            fullName: values.fullName,
            specialty: values.specialty,
            location: values.location,
            availableDays: DAYS.slice(1, 6),
            notes: "",
          },
          token,
        ),
      );
    } catch (error) {
      setWrong(
        error instanceof ApiError && error.status === 409
          ? "That clinician is already here."
          : plainly(error),
      );
      setBusy(false);
    }
  };
  return (
    <div class="card">
      <div class="card__top">
        <p class="status">New record</p>
        <button
          class="close"
          type="button"
          aria-label="Close"
          onClick={() => open(null)}
        >
          <Cross />
        </button>
      </div>
      <h2 class="sign card__name">
        New clinician
      </h2>
      <form class="form" ref={form} noValidate onSubmit={send}>
        <p class="small">
          Use an invented name. A clinician can’t be renamed or removed here
          later.
        </p>
        {[
          ["fullName", "Name", "Dr …"],
          ["specialty", "Specialty", ""],
          ["location", "Clinic", "Harbour Clinic"],
        ].map(([id, label, placeholder], index) => (
          <div class="field" key={id}>
            <label for={`doctor-${id}`}>{label}</label>
            <input
              id={`doctor-${id}`}
              name={id}
              autocomplete="off"
              maxLength={120}
              placeholder={placeholder}
              autofocus={!index}
            />
          </div>
        ))}
        {wrong && <Note bad alert title={wrong} />}
        <button
          class="act act--wide"
          type="submit"
          data-busy={busy || undefined}
        >
          Add and set hours <Arrow />
        </button>
      </form>
    </div>
  );
}

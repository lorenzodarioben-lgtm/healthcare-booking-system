import "../styles/pass.css";
import { useState } from "preact/hooks";
import { api, type Doctor, type HoursWindow } from "../lib/api.ts";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import { span, zoneName } from "../lib/time.ts";
import { Note, Waiting } from "../ui/atoms.tsx";
import { plainly, useClinicians, useLoad } from "../ui/data.ts";
import { Page } from "./Page.tsx";
import { DoctorRow, useNext } from "./parts.tsx";

export default function Team() {
  useArrival("Our team");
  const { query } = usePlace();
  const q = query.get("q") ?? "";
  const field = query.get("field") ?? "";
  const doctors = useClinicians();
  const next = useNext(doctors.data);
  const fields = [
    ...new Set(doctors.data?.map((doctor) => doctor.specialty) ?? []),
  ].sort();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = doctors.data?.filter(
    (doctor) =>
      (!field || doctor.specialty === field) &&
      words.every((word) =>
        `${doctor.fullName} ${doctor.specialty} ${doctor.location}`
          .toLowerCase()
          .includes(word),
      ),
  );
  const set = (name: string, value: string) => {
    const changed = new URLSearchParams(location.search);
    value ? changed.set(name, value) : changed.delete(name);
    navigate(`/team${changed.size ? `?${changed}` : ""}`, { replace: true });
  };
  return (
    <Page name="team" current="team">
      <div class="page__head">
        <h1 class="sign sign--page" tabIndex={-1} data-arrive>
          Our team
        </h1>
        <p class="page__lead">
          Everyone here sees patients in person, on the hours they publish themselves.
          Choose somebody to see their open times.
        </p>
      </div>
      <form
        class="finder"
        role="search"
        onSubmit={(event) => event.preventDefault()}
      >
        <div class="field">
          <label for="team-q">Name, specialty or clinic</label>
          <input
            id="team-q"
            type="search"
            value={q}
            autocomplete="off"
            onInput={(event) => set("q", event.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label for="team-field">Specialty</label>
          <select
            id="team-field"
            value={field}
            onChange={(event) => set("field", event.currentTarget.value)}
          >
            <option value="">All specialties</option>
            {fields.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </div>
      </form>
      <p class="reader" role="status">
        {found
          ? `${found.length} ${found.length === 1 ? "clinician" : "clinicians"}`
          : ""}
      </p>
      {doctors.error ? (
        <Note bad alert title={plainly(doctors.error)}>
          <button class="link" type="button" onClick={doctors.reload}>
            Try again
          </button>
        </Note>
      ) : !found ? (
        <Waiting>Finding the team</Waiting>
      ) : found.length ? (
        <ul class="rows people">
          {found.map((doctor) => (
            <DoctorRow
              key={doctor.id}
              doctor={doctor}
              next={next.data?.find((item) => item.doctorId === doctor.id)}
              waiting={next.loading}
            >
              <Hours doctor={doctor} />
            </DoctorRow>
          ))}
        </ul>
      ) : (
        <Note
          title={`Nobody here matches ${[q && `“${q}”`, field].filter(Boolean).join(" in ")}.`}
        >
          <button
            class="link"
            type="button"
            onClick={() => navigate("/team", { replace: true })}
          >
            Show everyone
          </button>
        </Note>
      )}
    </Page>
  );
}

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The bars run from 7 in the morning to 9 at night. */
const across = (minutes: number) =>
  Math.min(1, Math.max(0, (minutes - 420) / 840));

/** A working week on the clinic's own scale, dawn on the left and dusk on the right. */
export function WeekHours({ windows }: { windows: HoursWindow[] }) {
  return (
    <dl class="hours">
      {[1, 2, 3, 4, 5, 6, 0].map((day) => {
        const mine = windows
          .filter((item) => item.dayOfWeek === day)
          .sort((a, b) => a.startTime.localeCompare(b.startTime));
        return (
          <div key={day}>
            <dt>{DAYS[day]}</dt>
            <dd>
              <span class="hours__bar" aria-hidden="true">
                {mine.map((item) => {
                  const from = across(minutesOf(item.startTime));
                  const to = across(minutesOf(item.endTime));
                  return (
                    <i
                      key={item.startTime}
                      style={{
                        left: `${from * 100}%`,
                        width: `${(to - from) * 100}%`,
                      }}
                    />
                  );
                })}
              </span>
              <span class="small">
                {mine.length
                  ? mine
                      .map((item) =>
                        span(
                          minutesOf(item.startTime),
                          minutesOf(item.endTime),
                        ),
                      )
                      .join(", ")
                  : "Not in"}
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Hours({ doctor }: { doctor: Doctor }) {
  const [open, setOpen] = useState(false);
  const hours = useLoad(open ? `hours:${doctor.id}` : null, (signal) =>
    api.hours(doctor.id, signal),
  );
  return (
    <details
      class="people__hours"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        Usual hours<span class="reader"> for {doctor.fullName}</span>
      </summary>
      {hours.error ? (
        <Note bad title={plainly(hours.error)} />
      ) : hours.data ? (
        hours.data.length ? (
          <WeekHours windows={hours.data} />
        ) : (
          <p>No hours are published yet.</p>
        )
      ) : (
        <Waiting>Finding hours</Waiting>
      )}
      {hours.data && (
        <p class="small">
          {zoneName(doctor.timeZone)}. These are usual hours. The booking page shows
          what is actually free.
        </p>
      )}
    </details>
  );
}

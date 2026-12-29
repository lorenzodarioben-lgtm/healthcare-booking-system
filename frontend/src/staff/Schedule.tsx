import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Doctor, Visit, VisitStatus } from "../lib/api.ts";
import { api } from "../lib/api.ts";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import {
  addDays,
  CLINIC_ZONE,
  clock,
  dayName,
  dayNumber,
  isDate,
  longDate,
  monthName,
  startOfWeek,
  timeOf,
  wall,
  year,
} from "../lib/time.ts";
import { Arrow, Figures, Left, Note, Right } from "../ui/atoms.tsx";
import { plainly, useClinicians, useLoad } from "../ui/data.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Agenda } from "./Agenda.tsx";
import { Day, Said } from "./Day.tsx";
import { lanesOf, plain, sentence, type Lane } from "./facts.ts";
import {
  gaps,
  lengthText,
  openOn,
  spanOf,
  zoneOf,
  type Column,
} from "./desk.ts";
import { Grid, WORDS } from "./Grid.tsx";
import { glassOf } from "./Loupe.tsx";
import { dateField, NewVisit, VisitDetails } from "./Inspector.tsx";
import { useGuard, useHours, useMedia, useVisits } from "./useDesk.ts";
import { usePlacing, type Saved } from "./usePlacing.ts";

const NONE: Doctor[] = [];

export function Schedule({ token }: { token: string }) {
  const { query } = usePlace();
  const narrow = useMedia("(max-width: 899px)");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  const doctors = useClinicians();
  const team = doctors.data ?? NONE;
  const today = wall(now, CLINIC_ZONE).date;
  const asked = query.get("date");
  const date = isDate(asked) ? asked : today;
  const who =
    team.find((doctor) => doctor.id === Number(query.get("who")))?.id ?? null;
  const status =
    (["Booked", "Completed", "Cancelled"] as VisitStatus[]).find(
      (item) => item === query.get("status"),
    ) ?? null;
  // The day opens as tracks. The exact timetable and the week are one press away.
  // A week is one clinician's week. On a narrow screen the agenda is always one day.
  const asView = query.get("view");
  const view =
    !narrow && asView === "week" ? "week" : !narrow && asView === "times" ? "times" : "day";
  const from = startOfWeek(date);
  const to = addDays(from, 6);

  const go = (change: Record<string, string | number | null>, push = false) => {
    const next = new URLSearchParams(location.search);
    for (const [name, value] of Object.entries(change))
      value === null ? next.delete(name) : next.set(name, String(value));
    if (next.get("date") === today) next.delete("date");
    navigate(`/admin${next.size ? `?${next}` : ""}`, { replace: !push });
  };

  const week = useVisits({
    from,
    to,
    doctorId: null,
    status: null,
    doctors: doctors.data,
    token,
  });
  const hours = useHours(doctors.data);
  const [patches, setPatches] = useState<Map<number, Visit>>(new Map());
  const [saved, setSaved] = useState<Saved | null>(null);
  useGuard(week.error, hours.error);
  // What the service just confirmed is shown until the next full reading includes it.
  useEffect(() => setPatches(new Map()), [week.data]);
  const all = useMemo(() => {
    const byId = new Map((week.data ?? []).map((visit) => [visit.id, visit]));
    patches.forEach(
      (visit, id) =>
        (byId.get(id)?.version ?? 0) <= (visit.version ?? 0) &&
        byId.set(id, visit),
    );
    return [...byId.values()];
  }, [week.data, patches]);
  const visits = useMemo(
    () => (status ? all.filter((visit) => visit.status === status) : all),
    [all, status],
  );

  const chosenId = Number(query.get("visit")) || null;
  const known = all.find((visit) => visit.id === chosenId) ?? null;
  const fetched = useLoad(
    chosenId && week.data && !known ? `visit:${chosenId}` : null,
    (signal) => api.visit(chosenId!, token, signal),
  );
  const chosen = known ?? (fetched.data?.id === chosenId ? fetched.data : null);
  // A visit opened from the record may be on another day: turn to that day.
  useEffect(() => {
    const visit = fetched.data;
    if (visit && visit.id === chosenId && !query.get("date"))
      go({
        date: spanOf(
          visit,
          zoneOf(team.find((doctor) => doctor.id === visit.doctorId)),
        ).date,
      });
  }, [fetched.data]);

  const shown = useMemo(() => {
    if (view === "week")
      return team
        .filter(
          (doctor) => doctor.id === (who ?? chosen?.doctorId ?? team[0]?.id),
        )
        .slice(0, 1);
    return who && !narrow ? team.filter((doctor) => doctor.id === who) : team;
  }, [team, view, who, narrow, view === "week" ? chosen?.doctorId : 0]);
  const columns = useMemo<Column[]>(() => {
    const make = (doctor: Doctor, day: string) => ({
      key: `${doctor.id}:${day}`,
      doctor,
      date: day,
      open: openOn(hours.data?.get(doctor.id), day),
    });
    if (view === "week")
      return shown.flatMap((doctor) =>
        Array.from({ length: 7 }, (_, index) =>
          make(doctor, addDays(from, index)),
        ),
      );
    return shown.map((doctor) => make(doctor, date));
  }, [shown, view, date, from, hours.data]);

  const lanes = useMemo(
    () => (view === "week" ? [] : lanesOf(columns, all)),
    [view, columns, all],
  );

  const patch = (visit: Visit) =>
    setPatches((old) => new Map(old).set(visit.id, visit));
  const placing = usePlacing({
    token,
    doctors: team,
    shown,
    from: view === "week" ? from : date,
    // On the tracks, a visit that doesn't fit today is offered the days after it as well.
    to: view === "week" ? to : view === "times" ? date : addDays(date, 6),
    onChanged: patch,
    onSaved: (done) => {
      patch(done.visit);
      setSaved(done);
      const zone = zoneOf(
        team.find((doctor) => doctor.id === done.visit.doctorId),
      );
      go({
        visit: done.visit.id,
        date: spanOf(done.visit, zone).date,
        ...(who && who !== done.visit.doctorId
          ? { who: done.visit.doctorId! }
          : {}),
      });
      week.reload();
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>("[data-details]")
          ?.focus({ preventScroll: true }),
      );
    },
  });

  // Links from the directory and the palette arrive with an instruction in the address.
  const wanted = query.get("for");
  const making = query.get("new");
  useEffect(() => {
    if (!wanted && !making) return;
    if (!team.length) return;
    let gone = false;
    const start = async () => {
      const patient = wanted
        ? await api.patient(Number(wanted), token).catch(() => null)
        : null;
      if (gone) return;
      go({ for: null, new: null, visit: null });
      placing.make(patient);
    };
    void start();
    return () => void (gone = true);
  }, [wanted, making, team.length]);

  const choose = (visit: Visit) => {
    if (placing.saving) return;
    if (placing.plan) placing.clear();
    setSaved(null);
    go({ visit: visit.id });
  };
  const leave = () => {
    if (placing.plan) return placing.clear();
    const id = chosenId;
    go({ visit: null });
    setSaved(null);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-visit="${id}"]`)
        ?.focus({ preventScroll: true }),
    );
  };
  const latest = useRef({ leave, placing, chosenId });
  latest.current = { leave, placing, chosenId };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector("dialog[open]")
      )
        return;
      const { placing, chosenId, leave } = latest.current;
      if (placing.plan?.kind === "move") {
        const id = placing.plan.visit.id;
        placing.clear();
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`[data-visit="${id}"]`)?.focus(),
        );
      } else if (placing.plan || chosenId) leave();
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  // Starting a move from the panel hands the keyboard to the visit on the paper.
  const moving = placing.plan?.kind === "move" ? placing.plan.visit.id : null;
  useEffect(() => {
    if (moving && !narrow && !document.activeElement?.closest(".paper"))
      document
        .querySelector<HTMLElement>(`.paper [data-visit="${moving}"]`)
        ?.focus({ preventScroll: true });
  }, [moving]);
  // Opening another visit's address, or leaving, never carries a move along with it.
  useEffect(() => {
    if (moving && chosenId !== moving) placing.clear();
  }, [chosenId]);

  const openPanel = () =>
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>("[data-details]")
        ?.focus({ preventScroll: true }),
    );
  const loaded = Boolean(week.data && !week.loading && hours.data);
  const title = view === "week" ? `Week of ${longDate(from)}` : longDate(date);
  useArrival(`Schedule, ${title}`);
  const by = view === "week" ? 7 : 1;
  const day = (next: string) =>
    go({ date: next, ...(placing.plan ? {} : { visit: null }) }, true);
  const proposed = placing.proposal;
  const glass =
    view === "times" &&
    proposed &&
    glassOf(
      columns,
      all,
      proposed,
      placing.plan?.kind === "move" ? placing.plan.visit : null,
      true,
      placing.plan?.length,
    );
  const shared = {
    placing,
    doctors: team,
    narrow,
    date,
    today,
    glass: glass || null,
    onDate: day,
  };
  const panel =
    placing.plan?.kind === "new" ? (
      <NewVisit token={token} onClose={placing.clear} {...shared} />
    ) : chosen ? (
      <VisitDetails
        visit={chosen}
        saved={saved}
        token={token}
        onClose={leave}
        onChange={patch}
        onSettled={() => {}}
        {...shared}
      />
    ) : null;

  return (
    <main id="content" class="schedule" data-view={view}>
      <div class="schedule__main">
        <header class="schedule__head">
          <h1 class="sign schedule__date" tabIndex={-1} data-arrive>
            {view === "week" ? (
              <>
                <Figures>{dayNumber(from)}</Figures>
                {from.slice(0, 7) !== to.slice(0, 7) &&
                  ` ${monthName(from)}`} – <Figures>{dayNumber(to)}</Figures>{" "}
                {monthName(to)}
              </>
            ) : (
              <>
                {dayName(date)},{" "}
                
                  <Figures>{`${dayNumber(date)} ${monthName(date)}`}</Figures>
                
              </>
            )}
            <small>{year(view === "week" ? to : date)}</small>
          </h1>
          <div class="tools">
            <div class="tools__days">
              <button
                class="turner"
                type="button"
                aria-label={view === "week" ? "Previous week" : "Previous day"}
                onClick={() => day(addDays(date, -by))}
              >
                <Left />
              </button>
              <button
                class="tool"
                type="button"
                aria-pressed={
                  view === "week"
                    ? from <= today && today <= to
                    : date === today
                }
                onClick={() => day(today)}
              >
                Today
              </button>
              <button
                class="turner"
                type="button"
                aria-label={view === "week" ? "Next week" : "Next day"}
                onClick={() => day(addDays(date, by))}
              >
                <Right />
              </button>
              {dateField(date, day)}
            </div>
            {!narrow && (
              <>
                <div class="tools__view" role="group" aria-label="View">
                  <button
                    class="tool"
                    type="button"
                    aria-pressed={view === "day"}
                    onClick={() => go({ view: null })}
                  >
                    Day
                  </button>
                  <button
                    class="tool"
                    type="button"
                    aria-pressed={view === "times"}
                    onClick={() => go({ view: "times" })}
                  >
                    Timetable
                  </button>
                  <button
                    class="tool"
                    type="button"
                    aria-pressed={view === "week"}
                    onClick={() => go({ view: "week" })}
                  >
                    Week
                  </button>
                </div>
                <label class="pick">
                  <span class="reader">Clinician</span>
                  <select
                    value={view === "week" ? (shown[0]?.id ?? "") : (who ?? "")}
                    onChange={(event) =>
                      go({ who: event.currentTarget.value || null })
                    }
                  >
                    {view !== "week" && <option value="">All clinicians</option>}
                    {team.map((doctor) => (
                      <option key={doctor.id} value={doctor.id}>
                        {doctor.fullName}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label class="pick">
              <span class="reader">Status</span>
              <select
                value={status ?? ""}
                onChange={(event) =>
                  go({ status: event.currentTarget.value || null })
                }
              >
                <option value="">Every status</option>
                {Object.entries(WORDS).map(([value, word]) => (
                  <option key={value} value={value}>
                    {word}
                  </option>
                ))}
              </select>
            </label>
            <button
              class="act act--small tools__new"
              type="button"
              onClick={() => {
                go({ visit: null });
                placing.make(null);
              }}
            >
              New visit <Arrow />
            </button>
          </div>
        </header>
        {week.error || doctors.error || hours.error ? (
          <Note
            bad
            alert
            title={plainly(week.error ?? doctors.error ?? hours.error)}
          >
            {week.data && (
              <span>
                This is the schedule as it was at{" "}
                {clock(wall(week.at ?? now, CLINIC_ZONE).minutes)}.
              </span>
            )}
            <button
              class="link"
              type="button"
              onClick={() => {
                week.reload();
                doctors.reload();
                hours.reload();
              }}
            >
              Try again
            </button>
          </Note>
        ) : null}
        <div
          class="schedule__sweep"
          data-on={!loaded && !week.error ? "" : undefined}
          role="status"
        >
          <span class="reader">
            {loaded ? "Schedule up to date" : "Reading the schedule"}
          </span>
        </div>
        {narrow ? (
          <>
            {loaded && (
              <Said
                phrases={sentence(
                  lanes,
                  date < today ? "past" : date === today ? "today" : "ahead",
                  wall(now, CLINIC_ZONE).minutes,
                )}
                onGo={(spot) => {
                  const visit = all.find((item) => item.id === spot.visitId);
                  if (visit) choose(visit);
                  else if (spot.doctorId && spot.free)
                    placing.make(null, { doctorId: spot.doctorId, date, from: spot.from });
                }}
              />
            )}
          <Agenda
            columns={
              who
                ? columns.filter((column) => column.doctor.id === who)
                : columns
            }
            doctors={team}
            visits={visits}
            who={who}
            today={today}
            now={now}
            chosen={chosen}
            loaded={loaded}
            onWho={(id) => go({ who: id })}
            onChoose={choose}
            onFree={(at) => placing.make(null, at)}
          />
          </>
        ) : view === "day" ? (
          <Day
            lanes={lanes}
            doctors={team}
            chosen={chosen}
            placing={placing}
            saved={saved}
            date={date}
            today={today}
            now={now}
            loaded={loaded}
            dimmed={(visit) => status !== null && visit.status !== status}
            onChoose={choose}
            onOpen={openPanel}
            onDate={(next) => go({ date: next })}
          />
        ) : (
          <Grid
            columns={columns}
            view={view === "week" ? "week" : "day"}
            visits={visits}
            chosen={chosen}
            placing={placing}
            saved={saved}
            today={today}
            now={now}
            place={`${view}:${view === "week" ? from : date}:${view === "week" ? shown[0]?.id : ""}`}
            loaded={loaded}
            onChoose={choose}
            onOpen={openPanel}
            onDay={(next) => go({ view: "times", date: next }, true)}
          />
        )}
      </div>
      {!narrow ? (
        <aside class="panel" aria-label="Details">
          {panel ?? (
            <Glance
              columns={columns}
              visits={all}
              view={view}
              date={date}
              today={today}
              now={now}
              loaded={loaded}
              onChoose={choose}
              onFree={(at) => placing.make(null, at)}
            />
          )}
          {week.at && (
            <p class="panel__read small">
              Updated at {timeOf(new Date(week.at).toISOString())}.{" "}
              <button type="button" onClick={week.reload}>
                Refresh
              </button>
            </p>
          )}
        </aside>
      ) : (
        panel && (
          <Dialog
            title={chosen?.patientName ?? "New visit"}
            kind="sheet"
            onClose={leave}
          >
            {panel}
          </Dialog>
        )
      )}
    </main>
  );
}

/** How long until something, the way it is said across a desk. */
const until = (minutes: number) =>
  minutes < 1 ? "now" : minutes < 60 ? `in ${minutes} min` : `in ${lengthText(minutes)}`;

/** With nothing chosen, the panel is the list somebody at the desk keeps glancing at. */
function Glance({
  columns,
  visits,
  view,
  date,
  today,
  now,
  loaded,
  onChoose,
  onFree,
}: {
  columns: Column[];
  visits: Visit[];
  view: string;
  date: string;
  today: string;
  now: number;
  loaded: boolean;
  onChoose: (visit: Visit) => void;
  onFree: (at: { doctorId: number; date: string; from: number }) => void;
}) {
  const lanes = useMemo<Lane[]>(() => lanesOf(columns, visits), [columns, visits]);
  const minutes = wall(now, CLINIC_ZONE).minutes;
  const live = view !== "week" && date === today;
  const order = lanes
    .flatMap((lane) => lane.visits.map((item) => ({ ...item, lane })))
    .sort((a, b) => a.lane.date.localeCompare(b.lane.date) || a.span.from - b.span.from);
  const ahead = live
    ? order.filter((item) => item.visit.status === "Booked" && item.span.to > minutes)
    : order;
  const list = view === "week" ? [] : ahead;
  return (
    <div class="card card--glance">
      <h2 class="sign card__name">
        {!loaded
          ? "One moment"
          : live
            ? list.length
              ? "Coming up"
              : "All done"
            : `${order.length} ${order.length === 1 ? "visit" : "visits"}`}
      </h2>
      {loaded && live && !list.length && (
        <p class="quiet">Nobody else is due today.</p>
      )}
      {loaded && list.length > 0 && (
        <ol class="upnext">
          {list.map(({ visit, span, lane }) => (
            <li key={visit.id} data-on={(live && span.from <= minutes) || undefined}>
              <button type="button" onClick={() => onChoose(visit)}>
                <b class="sign time">{clock(span.from).replace(/ [ap]m$/, "")}</b>
                <span>
                  {visit.patientName}
                  <span class="quiet">
                    {plain(lane.doctor)}
                    {live &&
                      `, ${span.from <= minutes ? `until ${clock(span.to)}` : until(span.from - minutes)}`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {loaded && view !== "day" && (
        <>
          <h3>{date < today && view === "times" ? "This day has passed" : "Free time"}</h3>
          <ul class="free">
            {columns.map((column, index) => {
              const from = column.date === today ? Math.ceil((minutes + 1) / 15) * 15 : 0;
              const left =
                column.date < today
                  ? []
                  : gaps(
                      column.open,
                      lanes[index].visits.map((item) => item.span),
                    )
                      .map((gap) => ({ from: Math.max(gap.from, from), to: gap.to }))
                      .filter((gap) => gap.to - gap.from >= 15);
              return (
                <li key={column.key}>
                  <span>
                    {view === "week" ? longDate(column.date) : column.doctor.fullName}
                  </span>
                  {left.length ? (
                    <button
                      type="button"
                      onClick={() =>
                        onFree({
                          doctorId: column.doctor.id,
                          date: column.date,
                          from: left[0].from,
                        })
                      }
                    >
                      {clock(left[0].from)}
                      <span class="quiet">
                        {lengthText(left.reduce((sum, gap) => sum + gap.to - gap.from, 0))}
                      </span>
                    </button>
                  ) : (
                    <span class="quiet">
                      {column.date < today ? "" : column.open.length ? "None left" : "Not in"}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

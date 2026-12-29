import "../styles/pass.css";
import { useEffect, useMemo, useState } from "preact/hooks";
import { api, type Doctor, type Visit } from "../lib/api.ts";
import { calendarFile, saveFile } from "../lib/ics.ts";
import { troubleOf } from "../lib/intent.ts";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import { patientSession, useSession } from "../lib/session.ts";
import {
  CLINIC_ZONE,
  addDays,
  clock,
  dayName,
  dayNumber,
  daysBetween,
  interval,
  minutesLong,
  monthName,
  shortDate,
  wall,
  year,
} from "../lib/time.ts";
import { useLight } from "../room/light.ts";
import { nearest, offerOf, type Choice } from "../lib/openings.ts";
import { Arrow, Figures, Left, Note, Waiting } from "../ui/atoms.tsx";
import { plainly, useClinicians, useLoad } from "../ui/data.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Account } from "./Account.tsx";
import { remember, remembered } from "./memory.ts";
import { Page } from "./Page.tsx";
import { DoctorRow, Photo, reviewHref, useNext } from "./parts.tsx";
import { STANDING, Ticket, standingOf } from "./Ticket.tsx";
import { forgetOpenings } from "./useOffer.ts";

export default function Visits() {
  const place = usePlace();
  const id = Number(/^\/visits\/(\d+)$/.exec(place.path)?.[1]) || null;
  const { status, session } = useSession(patientSession);
  useEffect(() => void patientSession.resume(), []);
  if (status === "checking")
    return (
      <Page name="visits" current="visits">
        <Waiting>Checking your account</Waiting>
      </Page>
    );
  if (!session) return <SignIn pass={id !== null} />;
  return id ? (
    <Pass key={id} id={id} token={session.token} />
  ) : (
    <List token={session.token} name={session.me.fullName} />
  );
}

const expired = (error: unknown) => {
  if (troubleOf(error) === "signin") patientSession.expire();
};

function SignIn({ pass }: { pass: boolean }) {
  useArrival("Sign in");
  // This picture was taken in two lights: one for the day, one for after it.
  const now = useLight();
  const light = now === "early" || now === "noon" ? "early" : "dusk";
  return (
    <Page name="signin" current="visits">
      <div class="signin">
        <div>
          <h1 class="sign sign--page" tabIndex={-1} data-arrive>
            Your visits
          </h1>
          <p class="page__lead">
            {pass
              ? "Sign in to see this visit."
              : "Sign in to see what’s next, move it, or keep it in your calendar."}
          </p>
          <Account />
          <p class="small signin__note">
            This is a fictional clinic. Use a made-up name and a password you use nowhere
            else.
          </p>
        </div>
        <figure class="signin__view" aria-hidden="true">
          <Photo name={`${light}-tall-in`} alt="" width={1100} height={2020} />
        </figure>
      </div>
    </Page>
  );
}

function List({ token, name }: { token: string; name: string | null }) {
  useArrival("Your visits");
  const doctors = useClinicians();
  const [pages, setPages] = useState(1);
  const [since] = useState(() => new Date().toISOString());
  const ahead = useLoad(`ahead:${token}`, (signal) =>
    api.visits(
      { status: "Booked", from: since, sort: "scheduledAtAsc", pageSize: 50 },
      token,
      signal,
    ),
  );
  const all = useLoad(
    `all:${token}:${pages}`,
    (signal) =>
      api.visits(
        { sort: "scheduledAtDesc", pageSize: 20 * pages },
        token,
        signal,
      ),
    { keep: true },
  );
  useEffect(() => expired(ahead.error ?? all.error), [ahead.error, all.error]);

  const doctorOf = (visit: Visit) =>
    doctors.data?.find((doctor) => doctor.id === visit.doctorId) ?? null;
  const coming = ahead.data?.items ?? [];
  const earlier = (all.data?.items ?? []).filter(
    (visit) => !coming.some((item) => item.id === visit.id),
  );
  const [next, ...later] = coming;
  const known = useMemo(() => {
    const ids = [
      ...new Set(
        earlier
          .filter((visit) => visit.status !== "Cancelled")
          .map((visit) => visit.doctorId),
      ),
    ].slice(0, 2);
    const seen =
      doctors.data?.filter((doctor) => ids.includes(doctor.id)) ?? [];
    return seen.length
      ? seen
      : (doctors.data
          ?.filter((doctor) => /general practice/i.test(doctor.specialty))
          .slice(0, 2) ?? []);
  }, [all.data, doctors.data]);
  const openings = useNext(ahead.data && !next ? known : null);
  const failed = ahead.error ?? all.error;

  return (
    <Page name="visits" current="visits">
      <div class="page__head">
        <h1 class="sign sign--page" tabIndex={-1} data-arrive>
          Your visits
        </h1>
        <p class="small page__me">
          {name}
          <button
            class="link"
            type="button"
            onClick={() => void patientSession.signOut()}
          >
            Sign out
          </button>
        </p>
      </div>

      {failed ? (
        <Note bad alert title={plainly(failed)}>
          <button
            class="link"
            type="button"
            onClick={() => {
              ahead.reload();
              all.reload();
            }}
          >
            Try again
          </button>
        </Note>
      ) : !ahead.data || !doctors.data ? (
        <Waiting>Finding your visits</Waiting>
      ) : (
        <>
          {next ? (
            <section aria-labelledby="next-title">
              <h2 class="sign sign--part" id="next-title">
                {until(next, doctorOf(next))}
              </h2>
              <Ticket visit={next} doctor={doctorOf(next)} standing="booked" />
              <div class="acts">
                <a class="act act--line" href={`/book?move=${next.id}`}>
                  Change time <Arrow />
                </a>
                <a class="link" href={`/visits/${next.id}`}>
                  Open this pass
                </a>
                <a class="link" href="/book">
                  Book another visit
                </a>
              </div>
            </section>
          ) : (
            <section>
              <Ticket standing="blank">
                <p class="sign pass__day">
                  {earlier.length ? "Nothing coming up" : "Your first pass"}
                </p>
                <p>
                  {earlier.length
                    ? "The window is clear. Your next visit will light it."
                    : "Book a visit, and this window will be lit for its hour."}
                </p>
              </Ticket>
              <div class="acts">
                <a class="act" href="/book">
                  Find a time <Arrow />
                </a>
              </div>
            </section>
          )}

          {later.length > 0 && (
            <Rows title="After that" visits={later} doctorOf={doctorOf} />
          )}
          {earlier.length > 0 && (
            <Rows
              title={
                next || later.length ? "Earlier and cancelled" : "Before now"
              }
              visits={earlier}
              doctorOf={doctorOf}
            />
          )}
          {all.data && all.data.total > all.data.items.length && (
            <button
              class="link"
              type="button"
              onClick={() => setPages(pages + 1)}
            >
              {all.loading ? "Loading" : "Show earlier visits"}
            </button>
          )}

          {!next && known.length > 0 && (
            <section class="visits__known">
              <h2 class="sign sign--part">
                {earlier.length
                  ? "People you’ve seen"
                  : "Start with general practice"}
              </h2>
              <ul class="rows">
                {known.map((doctor) => (
                  <DoctorRow
                    key={doctor.id}
                    doctor={doctor}
                    next={openings.data?.find(
                      (item) => item.doctorId === doctor.id,
                    )}
                    waiting={openings.loading}
                  />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Page>
  );
}

function until(visit: Visit, doctor: Doctor | null) {
  const zone = doctor?.timeZone ?? CLINIC_ZONE;
  const { date } = wall(visit.startAt!, zone);
  const days = daysBetween(wall(Date.now(), zone).date, date);
  return days <= 0
    ? "Today"
    : days === 1
      ? "Tomorrow"
      : days < 7
        ? `This ${dayName(date)}`
        : `In ${days} days`;
}

const Rows = ({
  title,
  visits,
  doctorOf,
}: {
  title: string;
  visits: Visit[];
  doctorOf: (visit: Visit) => Doctor | null;
}) => (
  <section class="visits__group">
    <h2 class="sign sign--part">{title}</h2>
    <ul class="visits">
      {visits.map((visit) => {
        const doctor = doctorOf(visit);
        const zone = doctor?.timeZone ?? CLINIC_ZONE;
        const { date } = wall(visit.startAt ?? visit.date, zone);
        const standing = standingOf(visit);
        return (
          <li key={visit.id}>
            <a
              class="row visit"
              href={`/visits/${visit.id}`}
              data-standing={standing}
            >
              <span class="visit__date">
                <span class="sign">
                  <Figures>{dayNumber(date)}</Figures>
                </span>
                <span>
                  {monthName(date)}
                  <span class="small">
                    {dayName(date)}
                    {year(date) !== String(new Date().getFullYear())
                      ? `, ${year(date)}`
                      : ""}
                  </span>
                </span>
              </span>
              <span class="row__who">
                <span class="time">
                  {visit.startAt
                    ? interval(visit.startAt, visit.endAt!, zone)
                    : ""}
                </span>
                <span class="small">
                  {doctor?.fullName ?? visit.specialist} · {visit.specialist}
                </span>
              </span>
              <span class="visit__standing">{STANDING[standing]}</span>
              <Arrow />
            </a>
          </li>
        );
      })}
    </ul>
  </section>
);

function Pass({ id, token }: { id: number; token: string }) {
  const place = usePlace();
  const [printed] = useState(() =>
    place.via === "push" || place.via === "replace"
      ? (place.state.printed as "new" | "moved" | undefined)
      : undefined,
  );
  const [before] = useState(() =>
    typeof place.state.before === "number" ? place.state.before : null,
  );
  const loaded = useLoad<Visit>(`visit:${id}`, (signal) =>
    api.visit(id, token, signal),
  );
  const [saved, setSaved] = useState<Visit | null>(() => remembered(id));
  const [asking, setAsking] = useState(false);
  const [kept, setKept] = useState(false);
  const doctors = useClinicians();
  const visit =
    saved &&
    (!loaded.data || (saved.version ?? 0) >= (loaded.data.version ?? 0))
      ? saved
      : loaded.data;
  const doctor =
    doctors.data?.find((item) => item.id === visit?.doctorId) ?? null;
  const name = useSession(patientSession).session?.me.fullName?.split(" ")[0];
  useEffect(() => expired(loaded.error), [loaded.error]);
  useArrival("Appointment pass", Boolean(visit));

  if (!visit)
    return (
      <Page name="pass" current="visits">
        <h1 class="sign sign--page" tabIndex={-1} data-arrive>
          Your visit
        </h1>
        {loaded.error ? (
          <Note bad alert title={plainly(loaded.error)}>
            <button class="link" type="button" onClick={loaded.reload}>
              Try again
            </button>
            <a class="link" href="/visits">
              All your visits
            </a>
          </Note>
        ) : (
          <Waiting>Finding this visit</Waiting>
        )}
      </Page>
    );

  const zone = doctor?.timeZone ?? CLINIC_ZONE;
  const { date } = wall(visit.startAt ?? visit.date, zone);
  const standing = standingOf(visit);
  const heading =
    standing === "cancelled" ? (
      <>
        This visit is cancelled
      </>
    ) : standing === "completed" ? (
      <>
        Thank you for coming in
      </>
    ) : standing === "passed" ? (
      <>
        This time has passed
      </>
    ) : printed ? (
      <>
        See you then{name && name.length < 14 ? `, ${name}` : ""}
      </>
    ) : (
      <>
        See you{" "}
        
          {daysBetween(wall(Date.now(), zone).date, date) < 7
            ? dayName(date)
            : `in ${monthName(date)}`}
        
      </>
    );
  const active = standing === "booked" && visit.startAt;

  return (
    <Page name="pass" current="visits">
      {/* The clinic's wall, with the window's light where it would fall at that hour. */}
      <i
        class="hung"
        data-off={!active || undefined}
        style={{ "--lean": (780 - wall(visit.startAt ?? visit.date, zone).minutes) / 300 }}
      />
      <a class="link pass__back" href="/visits">
        <Left /> All your visits
      </a>
      <h1 class="sign sign--page" tabIndex={-1} data-arrive>
        {heading}
      </h1>
      <p class="page__lead" role="status">
        {standing === "cancelled"
          ? "The time is open for someone else. Your other visits haven’t changed."
          : printed === "moved"
            ? "Your new time is confirmed, and the old one has been given back."
            : printed === "new"
              ? "Your appointment is confirmed."
              : ""}
      </p>
      <Ticket
        visit={visit}
        doctor={doctor}
        standing={active && printed === "moved" ? "moved" : standing}
        printing={Boolean(printed) && Boolean(active)}
        before={before}
      />
      {active ? (
        <>
          <div class="acts">
            <a class="act act--line" href={`/book?move=${visit.id}`}>
              Change time <Arrow />
            </a>
            <button
              class="link"
              type="button"
              onClick={() => {
                saveFile(
                  `harbour-health-${date}.ics`,
                  "text/calendar;charset=utf-8",
                  calendarFile(visit, doctor),
                );
                setKept(true);
              }}
            >
              Add to calendar
            </button>
            <button class="link" type="button" onClick={() => print()}>
              Print
            </button>
            <button
              class="link link--rust acts__last"
              type="button"
              onClick={() => setAsking(true)}
            >
              Cancel appointment
            </button>
          </div>
          <p class="small pass__kept" role="status">
            {kept
              ? "The calendar file is a snapshot. If you change this visit, add it again."
              : ""}
          </p>
        </>
      ) : (
        <div class="acts">
          <a
            class="act"
            href={visit.doctorId ? `/book?doctor=${visit.doctorId}` : "/book"}
          >
            {doctor
              ? `Find another time with ${doctor.fullName}`
              : "Find another time"}{" "}
            <Arrow />
          </a>
        </div>
      )}
      {active && <Nudge visit={visit} zone={zone} token={token} />}
      {asking && (
        <Cancel
          visit={visit}
          zone={zone}
          doctor={doctor}
          token={token}
          onKeep={() => setAsking(false)}
          onDone={(now) => {
            remember(now);
            setSaved(now);
            setAsking(false);
            forgetOpenings();
            if (place.state.printed) navigate(place.path, { replace: true });
            requestAnimationFrame(() =>
              document.querySelector<HTMLElement>("[data-arrive]")?.focus(),
            );
          }}
        />
      )}
    </Page>
  );
}

/**
 * Most changes are small ones. The hours just either side of this visit, and the same hour
 * on other days, are offered here directly, from what is open now.
 */
function Nudge({ visit, zone, token }: { visit: Visit; zone: string; token: string }) {
  const at = wall(visit.startAt!, zone);
  const length = minutesLong(visit.startAt!, visit.endAt!);
  const near = useLoad(`nudge:${visit.id}:${visit.version}`, async (signal) => {
    const found = await api.openings(
      visit.doctorId!,
      {
        from: at.date,
        to: addDays(at.date, 13),
        duration: length,
        excludeAppointmentId: visit.id,
      },
      token,
      signal,
    );
    const days = offerOf([found]);
    const day = days.find((item) => item.date === at.date);
    const before = day && { ...day, times: day.times.filter((time) => time.minutes < at.minutes) };
    const after = day && { ...day, times: day.times.filter((time) => time.minutes > at.minutes) };
    const same = days
      .filter((item) => item.date > at.date)
      .flatMap((item) => item.times.filter((time) => time.minutes === at.minutes))
      .map((time) => time.choices[0]);
    const week = same.find((item) => wall(item.startAt, zone).date === addDays(at.date, 7));
    const list: { say: string; choice: Choice }[] = [];
    const add = (say: string, choice?: Choice) =>
      choice &&
      !list.some((item) => item.choice.startAt === choice.startAt) &&
      list.push({ say, choice });
    add("A little earlier", nearest(before, at.minutes, 1)[0]);
    add("A little later", nearest(after, at.minutes, 1)[0]);
    add("Same time, next free day", same[0]);
    add("Same time, a week on", week);
    return list;
  });
  if (!near.data?.length) return null;
  return (
    <section class="nudge" aria-labelledby="nudge-title">
      <h2 class="sign sign--part" id="nudge-title">
        Nearly right?
      </h2>
      <p>These are open now. Nothing changes until you confirm it on the next page.</p>
      <ul>
        {near.data.map(({ say, choice }) => (
          <li key={choice.startAt}>
            <a href={reviewHref(choice, { move: visit.id })}>
              <span class="small">{say}</span>
              <b class="sign">{clock(choice.minutes)}</b>
              <span>{shortDate(wall(choice.startAt, zone).date)}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Cancelling is a decision of its own: what goes, what stays, and an easy way out. */
function Cancel({
  visit,
  doctor,
  zone,
  token,
  onKeep,
  onDone,
}: {
  visit: Visit;
  doctor: Doctor | null;
  zone: string;
  token: string;
  onKeep: () => void;
  onDone: (visit: Visit) => void;
}) {
  const [now, setNow] = useState(visit);
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState<string | null>(null);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    setSay(null);
    try {
      onDone(
        await api.change(
          now.id,
          { status: "Cancelled", version: now.version },
          token,
        ),
      );
    } catch (error) {
      const trouble = troubleOf(error);
      if (trouble === "signin") return patientSession.expire();
      // Without a clear answer, look at the visit itself before saying anything about it.
      const fresh =
        trouble === "wait"
          ? null
          : await api.visit(now.id, token).catch(() => null);
      if (fresh && fresh.status !== "Booked") return onDone(fresh);
      if (fresh && fresh.version !== now.version) {
        setNow(fresh);
        setSay(
          "This visit was changed somewhere else a moment ago. It hasn’t been cancelled. Check the time and choose again.",
        );
      } else
        setSay(
          trouble === "unknown" && !fresh
            ? "We didn’t hear back, so we can’t say whether it was cancelled. Trying again is safe."
            : `${plainly(error)} The visit is still booked.`,
        );
      setBusy(false);
    }
  };
  return (
    <Dialog title="Cancel this appointment?" onClose={onKeep}>
      <h2 class="sign sign--page">
        Cancel this visit?
      </h2>
      <div class="dialog__facts">
        <span class="half" />
        <p>
          <strong>
            {shortDate(wall(now.startAt!, zone).date)},{" "}
            {interval(now.startAt!, now.endAt!, zone)}
          </strong>
        </p>
        <p>{doctor?.fullName ?? now.specialist}</p>
      </div>
      <p>
        The time opens to other people straight away, and a cancelled visit
        can’t be restored.
      </p>
      {say && <Note bad alert title={say} />}
      <div class="dialog__acts">
        <button class="act" type="button" onClick={onKeep}>
          Keep current appointment
        </button>
        <button
          class="link link--rust"
          type="button"
          onClick={go}
          aria-disabled={busy}
        >
          {busy ? "Cancelling" : "Cancel appointment"}
        </button>
      </div>
    </Dialog>
  );
}

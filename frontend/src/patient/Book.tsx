import "../styles/patient.css";
import "../styles/booking.css";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import { api, type Doctor, type Visit } from "../lib/api.ts";
import {
  carry,
  glide,
  isNarrow,
  reducedMotion,
  settle,
} from "../lib/motion.ts";
import {
  closestEver,
  earliest,
  firstAt,
  nearest,
  partsOfDay,
  weekOf,
  type Choice,
  type DayOffer,
} from "../lib/openings.ts";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import { patientSession, useSession } from "../lib/session.ts";
import {
  CLINIC_ZONE,
  addDays,
  clock,
  clockParts,
  dayName,
  dayNumber,
  dayShort,
  daysBetween,
  interval,
  isDate,
  longDate,
  monthSpan,
  shortDate,
  startOfWeek,
  wall,
  zoneName,
} from "../lib/time.ts";
import { cues, stage } from "../room/stage.ts";
import {
  Arrow,
  Figures,
  Left,
  Mark,
  Note,
  Portrait,
  Right,
  Waiting,
  Wordmark,
} from "../ui/atoms.tsx";
import { plainly, useClinicians, useLoad } from "../ui/data.ts";
import { reviewHref } from "./parts.tsx";
import { Review } from "./Review.tsx";
import { Bay, lightBay } from "./Ticket.tsx";
import { useOffer, warmOffer } from "./useOffer.ts";

export { warmOffer };

const parseTime = (text: string | null) => {
  const found = /^(\d{2}):(\d{2})$/.exec(text ?? "");
  const minutes = found ? Number(found[1]) * 60 + Number(found[2]) : NaN;
  return minutes >= 0 && minutes < 1440 && minutes % 15 === 0 ? minutes : null;
};
export default function Book() {
  const place = usePlace();
  const reviewing = place.path === "/book/review";
  const session = useSession(patientSession);
  useEffect(() => void patientSession.resume(), []);
  const [shown, setShown] = useState<Shown>(null);

  return (
    <main id="content" class="book" data-step={reviewing ? "review" : "choose"}>
      <Sheet>
        <header class="book__top">
          <Wordmark />
          <a class="link" href={reviewing ? backToTimes(place.query) : "/"}>
            <Left /> {reviewing ? "Change time" : "The clinic"}
          </a>
        </header>
        {reviewing ? (
          <Review key={place.query.toString()} onShow={setShown} />
        ) : (
          <Choose
            key={place.query.get("move") ?? "new"}
            token={session.session?.token ?? null}
            checking={session.status === "checking"}
            onShow={setShown}
          />
        )}
      </Sheet>
      <Draft shown={shown} />
    </main>
  );
}

/** The times page for a review: it reopens on the same person, day, hour and length. */
function backToTimes(query: URLSearchParams) {
  const next = new URLSearchParams();
  const start = query.get("start");
  if (query.get("doctor"))
    next.set(query.get("any") ? "with" : "doctor", query.get("doctor")!);
  if (query.get("move")) next.set("move", query.get("move")!);
  if (start) {
    const at = wall(start);
    next.set("date", at.date);
    next.set(
      "near",
      `${String(Math.floor(at.minutes / 60)).padStart(2, "0")}:${String(at.minutes % 60).padStart(2, "0")}`,
    );
    const length = Math.round(
      (Date.parse(query.get("end") ?? "") - Date.parse(start)) / 60_000,
    );
    if (length && length !== 30) next.set("length", String(length));
  }
  return `/book?${next}`;
}

/** Warm paper that comes in from the left over a room that holds still. */
function Sheet({ children }: { children: preact.ComponentChildren }) {
  const paper = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () =>
      stage.watch((progress) => {
        const { sheet } = cues(progress);
        const node = paper.current;
        if (!node) return;
        node.style.transform =
          progress >= 1
            ? ""
            : isNarrow()
              ? `translateY(${(1 - sheet) * (innerHeight - 208)}px)`
              : `translateX(${(sheet - 1) * 101}%)`;
      }),
    [],
  );
  return (
    <div class="sheet" ref={paper}>
      {children}
    </div>
  );
}

/** What is being chosen: enough to draw the pass it would become. */
export type Shown = {
  minutes: number;
  date: string | null;
  length: number;
  who: string | null;
} | null;

/**
 * The pass takes shape beside the room while it is being chosen. It says plainly that it
 * isn't one yet: the same picture, with no cover and nothing confirmed.
 */
function Draft({ shown }: { shown: Shown }) {
  const box = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const sun = useMemo(
    () => glide(540, (value) => picture.current && lightBay(picture.current, value)),
    [],
  );
  useEffect(() => () => sun.stop(), []);
  useLayoutEffect(() => {
    if (!shown) return;
    if (reducedMotion()) sun.set(shown.minutes);
    else sun.to(shown.minutes, 620, undefined, settle);
  }, [shown?.minutes, !shown]);
  useLayoutEffect(
    () =>
      stage.watch((progress) => {
        const { card } = cues(progress);
        if (!box.current) return;
        box.current.style.opacity = progress >= 1 ? "" : String(card);
        box.current.style.transform =
          progress >= 1 ? "" : `translateY(${(1 - card) * 24}px)`;
      }),
    [],
  );
  return (
    <div class="draft" ref={box} aria-hidden="true" data-empty={!shown || undefined}>
      <div class="draft__bay" ref={picture}>
        <Bay date={shown?.date ?? null} length={shown?.length ?? 30} />
      </div>
      {shown && (
        <div class="draft__words">
          <p class="small">Not booked yet</p>
          <p class="sign draft__hour">{clock(shown.minutes)}</p>
          <p>
            {shown.date ? longDate(shown.date) : "Finding a day"}
            {shown.who && (
              <>
                <br />
                {shown.who}
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

function Choose({
  token,
  checking,
  onShow,
}: {
  token: string | null;
  checking: boolean;
  onShow: (value: Shown) => void;
}) {
  const { query } = usePlace();
  const doctors = useClinicians();
  const move = Number(query.get("move")) || null;
  const doctorId = Number(query.get("doctor")) || null;
  const near = parseTime(query.get("near"));
  const length = [15, 30, 45, 60, 75, 90, 105, 120].includes(
    Number(query.get("length")),
  )
    ? Number(query.get("length"))
    : 30;
  const asked = isDate(query.get("date")) ? query.get("date") : null;

  // Moving a visit starts from the visit itself, which stays booked throughout.
  const moving = useLoad<Visit>(
    move && token ? `visit:${move}` : null,
    (signal) => api.visit(move!, token!, signal),
  );
  const old = moving.data;
  const oldEnds = old?.status !== undefined && old.status !== "Booked";

  const chosen = useMemo(() => {
    if (!doctors.data) return [];
    if (move)
      return doctors.data.filter((doctor) => doctor.id === old?.doctorId);
    if (!doctorId) return doctors.data;
    return doctors.data.filter((doctor) => doctor.id === doctorId);
  }, [doctors.data, doctorId, move, old]);
  const one = chosen.length === 1 ? chosen[0] : null;
  const zone = one?.timeZone ?? CLINIC_ZONE;
  const today = wall(Date.now(), zone).date;

  const withId = Number(query.get("with")) || null;
  const [week, setWeek] = useState(() =>
    startOfWeek(asked && asked >= today ? asked : today),
  );
  const [day, setDay] = useState<string | null>(asked);
  const [pick, setPick] = useState<Choice | null>(null);
  const [finding, setFinding] = useState(!asked);
  const offer = useOffer({
    doctors: chosen,
    today,
    week,
    duration: length,
    move,
    token,
  });
  const start = startOfWeek(today);

  // When the times arrive, open the first day that suits, and say which day that is.
  const settledFor = useRef("");
  useEffect(() => {
    if (!offer.offer) return;
    const key = `${chosen.map((doctor) => doctor.id)}:${length}:${offer.from}:${finding}`;
    if (settledFor.current === key) return;
    settledFor.current = key;
    if (finding) {
      const match =
        near !== null
          ? firstAt(offer.offer, near, today)
          : earliest(offer.offer, today);
      const landing =
        match ??
        (near !== null ? (closestEver(offer.offer, near, 1)[0] ?? null) : null);
      if (landing) {
        const { date } = wall(landing.startAt, zone);
        setWeek(startOfWeek(date));
        setDay(date);
        setPick(match); // only an hour that was asked for is ever chosen for someone
        return;
      }
      setDay(today);
      return;
    }
    const open = offer.offer.find((item) => item.date === day);
    const same = pick ?? null;
    const wanted = same?.minutes ?? near;
    const still = open?.times.find((time) => time.minutes === wanted);
    const person = same?.doctorId ?? withId;
    setPick(
      still
        ? (still.choices.find((choice) => choice.doctorId === person) ??
            still.choices[0])
        : null,
    );
  }, [offer.offer, length, finding]);

  const open = offer.offer?.find((item) => item.date === day);
  const wants =
    near !== null &&
    !pick &&
    open &&
    !open.times.some((time) => time.minutes === near);
  const suggestions = wants ? nearest(open, near!, 3) : [];
  const exactLater =
    wants && offer.offer ? firstAt(offer.offer, near!, day ?? today) : null;

  useEffect(() => {
    const minutes = pick?.minutes ?? near;
    const person = doctors.data?.find(
      (doctor) => doctor.id === (pick?.doctorId ?? one?.id),
    );
    onShow(
      minutes === null
        ? null
        : {
            minutes,
            date: pick || day ? day : null,
            length,
            who: person?.fullName ?? null,
          },
    );
  }, [pick, day, near, length, doctors.data, one]);
  // Pointing at an hour asks a question of the whole week: when else is it free?
  const [glance, setGlance] = useState<number | null>(null);
  const asking = glance ?? pick?.minutes ?? null;
  const also =
    asking === null
      ? []
      : (offer.offer ?? []).filter(
          (item) =>
            item.date !== day &&
            weekOf(week).includes(item.date) &&
            item.times.some((time) => time.minutes === asking),
        );

  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(query);
    for (const [name, value] of Object.entries(changes))
      value === null ? next.delete(name) : next.set(name, value);
    navigate(`/book${next.size ? `?${next}` : ""}`, {
      replace: true,
      state: { ...(history.state ?? {}) },
    });
  };
  const chooseDay = (date: string) => {
    setFinding(false);
    setDay(date);
    const times = offer.offer?.find((item) => item.date === date)?.times ?? [];
    const wanted = pick?.minutes ?? near;
    const same = times.find((time) => time.minutes === wanted);
    setPick(
      same
        ? (same.choices.find((choice) => choice.doctorId === pick?.doctorId) ??
            same.choices[0])
        : null,
    );
  };
  const turn = (days: number) => {
    const next = addDays(week, days);
    setFinding(false);
    setWeek(next);
    const same = day ? addDays(day, days) : next;
    setDay(same < today ? today : same);
    setPick(null);
    settledFor.current = "";
  };
  const goTo = (choice: Choice) => {
    const { date } = wall(choice.startAt, zone);
    setFinding(false);
    setWeek(startOfWeek(date));
    setDay(date);
    setPick(choice);
  };

  useArrival(move ? "Change time" : "Choose a time");
  const heading = move ? (
    <>
      Change the time
    </>
  ) : (
    <>
      Choose a time
    </>
  );

  if (move && !token && !checking)
    return (
      <Body title={heading}>
        <Note title="Sign in to change this visit.">
          <a class="act act--small" href={`/visits/${move}`}>
            Sign in <Arrow />
          </a>
        </Note>
      </Body>
    );
  if (move && (moving.error || oldEnds))
    return (
      <Body title={heading}>
        <Note
          bad
          title={
            oldEnds
              ? `This visit is ${old!.status.toLowerCase()}, so its time can’t change.`
              : plainly(moving.error)
          }
        >
          <a class="link" href="/visits">
            Your visits <Arrow />
          </a>
        </Note>
      </Body>
    );

  return (
    <Body title={heading}>
      {old && old.startAt && (
        <p class="keeping">
          <span class="half" /> Booked for{" "}
          <strong>
            {shortDate(wall(old.startAt, zone).date)},{" "}
            {interval(old.startAt, old.endAt!, zone)}
          </strong>
          . That stays yours until you confirm a new time.
        </p>
      )}

      {move ? (
        <div class="who">
          <Portrait doctor={one} />
          <div class="who__name">
            <p class="sign sign--name">{one?.fullName ?? "Finding the clinician"}</p>
            <p class="small">{one && `${one.specialty} · ${one.location}`}</p>
          </div>
        </div>
      ) : (
        <Who
          doctors={doctors.data}
          value={doctorId}
          onChange={(id) => {
            setPick(null);
            setFinding(!asked && finding);
            settledFor.current = "";
            set({ doctor: id ? String(id) : null });
          }}
        />
      )}

      {doctorId && doctors.data && !chosen.length && (
        <Note bad title="That clinician isn’t listed.">
          <button
            class="link"
            type="button"
            onClick={() => set({ doctor: null })}
          >
            See everyone’s times
          </button>
        </Note>
      )}

      <div class="when">
        <div class="when__month">
          <h2 class="sign sign--part">{monthSpan(week, addDays(week, 6))}</h2>
          <div class="when__turn">
            <button
              type="button"
              class="turner"
              onClick={() => turn(-7)}
              disabled={week <= start}
              aria-label="Previous week"
            >
              <Left />
            </button>
            <button
              type="button"
              class="turner"
              onClick={() => turn(7)}
              disabled={daysBetween(start, week) >= 357}
              aria-label="Next week"
            >
              <Right />
            </button>
          </div>
        </div>
        <Week
          days={weekOf(week)}
          offer={offer.offer}
          today={today}
          day={day}
          asking={asking}
          onPick={chooseDay}
        />
        <p class="when__also small">
          {asking === null
            ? "Point at a time to see which other days have it too."
            : also.length
              ? `${clock(asking)} is also open on ${listOf(also.map((item) => dayName(item.date)))}.`
              : `${clock(asking)} isn’t open on another day this week.`}
        </p>
      </div>

      <div class="times" aria-busy={offer.loading}>
        <div class="times__head">
          <h2 class="sign sign--part">
            {day ? (
              <Figures>{`${dayName(day)} ${dayNumber(day)}`}</Figures>
            ) : (
              "Times"
            )}
          </h2>
          <label class="length">
            <span class="reader">Length of visit</span>
            <select
              value={String(length)}
              onChange={(event) => {
                settledFor.current = "";
                set({
                  length:
                    event.currentTarget.value === "30"
                      ? null
                      : event.currentTarget.value,
                });
              }}
            >
              {[15, 30, 45, 60, 75, 90, 105, 120].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} minutes
                </option>
              ))}
            </select>
          </label>
        </div>
        <p class="small">
          {zoneName(zone, day ? `${day}T02:00:00Z` : null)}
          {near !== null && pick?.minutes === near && finding && open
            ? `. The first ${clock(near)}${one ? ` with ${one.fullName}` : ""} is ${longDate(day!)}.`
            : ""}
        </p>

        {offer.error ? (
          <Note
            bad
            title={`${plainly(offer.error)} Your choices are still here.`}
            alert
          >
            <button class="link" type="button" onClick={offer.refresh}>
              Try again
            </button>
          </Note>
        ) : offer.loading ||
          doctors.loading ||
          (move !== null && (moving.loading || checking)) ? (
          <Waiting>Looking for open times</Waiting>
        ) : doctors.error ? (
          <Note bad title={plainly(doctors.error)} alert>
            <button class="link" type="button" onClick={doctors.reload}>
              Try again
            </button>
          </Note>
        ) : (
          <>
            {wants && (
              <Note
                title={
                  suggestions.length
                    ? `${clock(near!)} isn’t open on ${dayName(day!)}. These are closest.`
                    : `${clock(near!)} isn’t open on ${dayName(day!)}.`
                }
              >
                <div class="near">
                  {suggestions.map((choice) => (
                    <button
                      key={choice.startAt}
                      type="button"
                      class="slot"
                      onClick={() => goTo(choice)}
                    >
                      {clock(choice.minutes)}
                    </button>
                  ))}
                  {exactLater && (
                    <button
                      type="button"
                      class="link"
                      onClick={() => goTo(exactLater)}
                    >
                      {clock(near!)} on{" "}
                      {shortDate(wall(exactLater.startAt, zone).date)}
                    </button>
                  )}
                </div>
              </Note>
            )}
            <DayTimes
              open={open}
              day={day}
              pick={pick}
              onPick={setPick}
              published={offer.published}
              offer={offer.offer}
              onGo={goTo}
              zone={zone}
              one={one}
              wanted={near}
              onGlance={setGlance}
            />
          </>
        )}
      </div>

      {pick && !one && (
        <With
          choices={
            open?.times.find((time) => time.minutes === pick.minutes)
              ?.choices ?? []
          }
          doctors={doctors.data ?? []}
          pick={pick}
          onPick={setPick}
        />
      )}

      <div class="book__act" data-ready={pick ? "" : undefined}>
        <button
          type="button"
          class="act act--wide"
          disabled={!pick}
          onClick={() => {
            if (!pick) return;
            carry.take(document.querySelector(".slot[aria-pressed=true]"));
            const review = reviewHref(pick, { any: !doctorId && !move, move });
            // Leave this page as it is now, so Back returns to the same day and hour.
            navigate(
              backToTimes(new URL(review, location.origin).searchParams),
              { replace: true },
            );
            navigate(review);
          }}
        >
          <span>
            {pick ? (
              <>
                Review appointment
                <span class="book__pick time">
                  {shortDate(day!)}, {clock(pick.minutes)}
                </span>
              </>
            ) : (
              "Choose a time to continue"
            )}
          </span>
          <Arrow />
        </button>
      </div>
    </Body>
  );
}

function Body({
  title,
  children,
}: {
  title: preact.ComponentChildren;
  children: preact.ComponentChildren;
}) {
  return (
    <div class="book__body">
      <h1 class="sign sign--page" tabIndex={-1} data-arrive>
        {title}
      </h1>
      {children}
    </div>
  );
}

const listOf = (words: string[]) =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** Everyone at once, each in their own arch. A plain set of radio buttons underneath. */
function Who({
  doctors,
  value,
  onChange,
}: {
  doctors: Doctor[] | null;
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // On a phone the row slides, so the person already chosen is brought into it.
  useLayoutEffect(() => {
    const node = row.current?.querySelector<HTMLElement>("label:has(input:checked)");
    if (node && row.current)
      row.current.scrollLeft = node.offsetLeft - row.current.clientWidth / 2 + node.offsetWidth / 2;
  }, [doctors, value]);
  return (
    <fieldset class="pickwho">
      <legend class="reader">Clinician</legend>
      <div class="pickwho__row" ref={row}>
        <label>
          <input type="radio" name="who" checked={!value} onChange={() => onChange(null)} />
          <span class="portrait pickwho__any" aria-hidden="true">
            <Mark />
          </span>
          <b>Anyone</b>
          <small>First free</small>
        </label>
        {doctors?.map((doctor) => (
          <label key={doctor.id}>
            <input
              type="radio"
              name="who"
              checked={value === doctor.id}
              onChange={() => onChange(doctor.id)}
            />
            <Portrait doctor={doctor} />
            <b>
              <span class="reader">{doctor.fullName}</span>
              <span aria-hidden="true">{doctor.fullName.replace(/^Dr /, "")}</span>
            </b>
            <small>{doctor.specialty}</small>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const SAY: Record<string, string> = {
  open: "",
  full: "Full",
  closed: "Closed",
  past: "Past",
};
function Week({
  days,
  offer,
  today,
  day,
  asking,
  onPick,
}: {
  days: string[];
  offer: DayOffer[] | null;
  today: string;
  day: string | null;
  /** The hour being looked at, in clinic minutes. */
  asking: number | null;
  onPick: (date: string) => void;
}) {
  const most = Math.max(12, ...(offer ?? []).map((item) => item.times.length));
  return (
    <div class="week" role="group" aria-label="Day">
      {days.map((date) => {
        const found = offer?.find((item) => item.date === date);
        const past = date < today;
        const status = past ? "past" : (found?.status ?? "");
        const count = found?.times.length ?? 0;
        return (
          <button
            key={date}
            type="button"
            class="day"
            data-status={status}
            data-also={
              (asking !== null &&
                found?.times.some((time) => time.minutes === asking)) ||
              undefined
            }
            style={{ "--level": past ? 0 : count / most }}
            aria-pressed={date === day}
            disabled={past}
            onClick={() => onPick(date)}
          >
            <i class="day__water" aria-hidden="true" />
            <i class="day__sun" aria-hidden="true" />
            <span aria-hidden="true">{dayShort(date)}</span>
            <span class="sign" aria-hidden="true">
              {dayNumber(date)}
            </span>
            <span class="day__say" aria-hidden="true">
              {status === "open" && date === today
                ? "Today"
                : SAY[status] || (date === today && !status ? "Today" : "")}
            </span>
            <span class="reader">
              {longDate(date)}
              {date === today ? ", today" : ""}
              {status === "open"
                ? `, ${count} ${count === 1 ? "time" : "times"}`
                : status
                  ? `, ${SAY[status].toLowerCase()}`
                  : ""}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function DayTimes({
  open,
  day,
  pick,
  onPick,
  published,
  offer,
  onGo,
  zone,
  one,
  wanted,
  onGlance,
}: {
  open: DayOffer | undefined;
  day: string | null;
  pick: Choice | null;
  onPick: (choice: Choice) => void;
  published: boolean;
  offer: DayOffer[] | null;
  onGo: (choice: Choice) => void;
  zone: string;
  one: Doctor | null;
  wanted: number | null;
  onGlance: (minutes: number | null) => void;
}) {
  if (!open || !day) return null;
  if (!open.times.length) {
    const next = offer ? earliest(offer, addDays(day, 1)) : null;
    const why = !published
      ? "No hours are published yet."
      : open.status === "full"
        ? "Every time of this length is taken."
        : open.status === "past"
          ? "Today’s times have passed."
          : one
            ? `${one.fullName} isn’t in on ${dayName(day)}s.`
            : "The clinic is closed.";
    return (
      <Note title={why}>
        {next ? (
          <button type="button" class="link" onClick={() => onGo(next)}>
            Next opening: {shortDate(wall(next.startAt, zone).date)},{" "}
            {clock(next.minutes)} <Arrow />
          </button>
        ) : (
          <p>
            Nothing is open in these two weeks. Try a shorter visit or look
            further ahead.
          </p>
        )}
      </Note>
    );
  }
  return (
    <>
      {partsOfDay.map((part) => {
        const times = open.times.filter(
          (time) => time.minutes >= part.from && time.minutes < part.to,
        );
        if (!times.length) return null;
        return (
          <fieldset key={part.name} class="part">
            <legend class="small">{part.name}</legend>
            <div class="slots" onPointerLeave={() => onGlance(null)}>
              {times.map((time) => (
                <button
                  key={time.minutes}
                  type="button"
                  class="slot time"
                  data-near={
                    (wanted !== null &&
                      Math.abs(time.minutes - wanted) <= 30) ||
                    undefined
                  }
                  aria-pressed={pick?.minutes === time.minutes}
                  onPointerEnter={(event) =>
                    event.pointerType === "mouse" && onGlance(time.minutes)
                  }
                  onFocus={() => onGlance(time.minutes)}
                  onBlur={() => onGlance(null)}
                  onClick={() =>
                    onPick(
                      time.choices.find(
                        (choice) => choice.doctorId === pick?.doctorId,
                      ) ?? time.choices[0],
                    )
                  }
                >
                  {clockParts(time.minutes).digits}
                  <span class="reader"> {clockParts(time.minutes).half}</span>
                </button>
              ))}
            </div>
          </fieldset>
        );
      })}
    </>
  );
}

/** With "first available", the hour comes first and the person second. */
function With({
  choices,
  doctors,
  pick,
  onPick,
}: {
  choices: Choice[];
  doctors: Doctor[];
  pick: Choice;
  onPick: (choice: Choice) => void;
}) {
  return (
    <fieldset class="with">
      <legend class="sign sign--part">
        Who is free at <Figures>{clock(pick.minutes)}</Figures>
      </legend>
      {choices.map((choice) => {
        const doctor = doctors.find((item) => item.id === choice.doctorId);
        if (!doctor) return null;
        return (
          <label key={doctor.id} class="person">
            <input
              type="radio"
              name="with"
              checked={pick.doctorId === doctor.id}
              onChange={() => onPick(choice)}
            />
            <Portrait doctor={doctor} small />
            <span>
              {doctor.fullName}
              <span class="small">
                {doctor.specialty} · {doctor.location}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

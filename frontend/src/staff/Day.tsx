// The shape of the day: one channel of water for each clinician, from opening to close.
// A visit sits in it for as long as it lasts, and whatever is still water is still free.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Doctor, Visit } from "../lib/api.ts";
import { clamp } from "../lib/motion.ts";
import { clock, clockParts, dayShort, interval, wall } from "../lib/time.ts";
import { Check, Portrait } from "../ui/atoms.tsx";
import {
  fitOf,
  lengthText,
  runs,
  snap,
  spanOf,
  step,
  zoneOf,
  type Span,
  type Target,
} from "./desk.ts";
import {
  counted,
  nearestPlaces,
  plain,
  roomIn,
  sentence,
  type Lane,
  type Phrase,
  type Spot,
} from "./facts.ts";
import { WORDS } from "./Grid.tsx";
import type { Placing, Saved, Wish } from "./usePlacing.ts";

const LENGTHS = [15, 30, 45, 60, 90, 120];

/** The sentence. Pointing at a phrase lights the hours it is about; pressing it goes there. */
export function Said({
  phrases,
  onLight,
  onGo,
}: {
  phrases: Phrase[];
  onLight?: (spot: Spot | null) => void;
  onGo: (spot: Spot) => void;
}) {
  return (
    <p class="sign said">
      {phrases.map((phrase, index) =>
        typeof phrase === "string" ? (
          phrase
        ) : (
          <button
            key={index}
            type="button"
            onPointerEnter={(event) =>
              event.pointerType === "mouse" && onLight?.(phrase.spot)
            }
            onPointerLeave={() => onLight?.(null)}
            onFocus={() => onLight?.(phrase.spot)}
            onBlur={() => onLight?.(null)}
            onClick={() => onGo(phrase.spot)}
          >
            {phrase.text}
          </button>
        ),
      )}
    </p>
  );
}

interface Hold {
  id: number;
  visit: Visit;
  x: number;
  y: number;
  dx: number;
  started: boolean;
  over: Wish | null;
}

export function Day({
  lanes,
  doctors,
  chosen,
  placing,
  saved,
  date,
  today,
  now,
  loaded,
  dimmed,
  onChoose,
  onOpen,
  onDate,
}: {
  lanes: Lane[];
  doctors: Doctor[];
  chosen: Visit | null;
  placing: Placing;
  saved: Saved | null;
  date: string;
  today: string;
  now: number;
  loaded: boolean;
  /** A status being looked for: everything else steps back. */
  dimmed: (visit: Visit) => boolean;
  onChoose: (visit: Visit) => void;
  onOpen: () => void;
  onDate: (date: string) => void;
}) {
  const { plan, proposal, targets } = placing;
  const zone = zoneOf(lanes[0]?.doctor);
  const minutes = wall(now, zone).minutes;
  const when = date < today ? "past" : date === today ? "today" : "ahead";
  const after = when === "past" ? 1440 : when === "today" ? Math.ceil((minutes + 1) / 15) * 15 : 0;
  const [spot, setSpot] = useState<Spot | null>(null);
  const [want, setWant] = useState(0);
  const phrases = useMemo(
    () => sentence(lanes, when, minutes),
    [lanes, when, minutes],
  );

  const range = useMemo(() => {
    const all = lanes.flatMap((lane) => [
      ...lane.open,
      ...[...lane.visits, ...lane.gone].map((item) => item.span),
    ]);
    if (!all.length) return { from: 480, to: 1080 };
    return {
      from: Math.floor(Math.min(...all.map((span) => span.from)) / 60) * 60,
      to: Math.ceil(Math.max(...all.map((span) => span.to)) / 60) * 60,
    };
  }, [lanes]);
  const whole = range.to - range.from;
  const x = (at: number) => `${((at - range.from) / whole) * 100}%`;
  const box = (span: Span) => ({
    left: x(span.from),
    width: `${((span.to - span.from) / whole) * 100}%`,
  });
  const hours: number[] = [];
  for (let at = range.from; at < range.to; at += 60) hours.push(at);

  // Names are written out in full wherever the water after them is clear.
  const tracks = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(0);
  useLayoutEffect(() => {
    const node = tracks.current?.querySelector<HTMLElement>(".track__water");
    if (!node) return;
    const measure = () => setWide(node.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [lanes.length > 0]);
  const called = (name: string, room: number) => {
    const space = (room / whole) * wide - 6;
    const [first, ...rest] = name.split(" ");
    return name.length * 7.3 < space
      ? name
      : first.length * 7.6 < space
        ? first
        : `${first[0]}${rest.at(-1)?.[0] ?? ""}`;
  };

  // The words above change as a visit is placed, and the day beneath must not move under the
  // hand when they do, so they keep the room they had when the placing began.
  const words = useRef<HTMLDivElement>(null);
  const roomy = useRef({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const node = words.current!;
    if (!plan) {
      node.style.minHeight = "";
      roomy.current = { width: innerWidth, height: loaded ? node.getBoundingClientRect().height : 0 };
    } else if (roomy.current.width === innerWidth && roomy.current.height)
      node.style.minHeight = `${roomy.current.height}px`;
  });

  // --- Carrying a visit. The bar stays where it is and a copy asks the question.
  const hold = useRef<Hold | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const swallow = useRef(false);
  const [held, setHeld] = useState<Visit | null>(null);
  const latest = useRef({ targets, placing, lanes, range });
  latest.current = { targets, placing, lanes, range };
  const under = (clientX: number, clientY: number): Wish | null => {
    const { lanes, range } = latest.current;
    const rows = [...tracks.current!.querySelectorAll<HTMLElement>(".track__water")];
    const index = rows.findIndex((row) => {
      const at = row.parentElement!.getBoundingClientRect();
      return clientY >= at.top && clientY < at.bottom;
    });
    if (index < 0) return null;
    const at = rows[index].getBoundingClientRect();
    if (clientX < at.left - 40 || clientX > at.right + 10) return null;
    return {
      doctorId: lanes[index].doctor.id,
      date: lanes[index].date,
      from: range.from + ((clientX - at.left) / at.width) * (range.to - range.from),
    };
  };
  const letGo = (keep: boolean) => {
    const at = hold.current;
    hold.current = null;
    setHeld(null);
    if (!at?.started) return;
    swallow.current = true;
    setTimeout(() => (swallow.current = false), 0);
    const { targets, placing } = latest.current;
    if (!keep) return placing.clear();
    if (!at.over) return placing.propose(null);
    const found = snap(targets, at.over.doctorId, at.over.date, at.over.from);
    if (found) placing.propose(found);
    else if (targets.length) {
      placing.propose(null);
      placing.miss(at.over);
    } else placing.move(at.visit, at.over);
  };
  const track = () => {
    const at = hold.current;
    const node = ghost.current;
    if (!at?.started) return;
    const { targets, placing, lanes } = latest.current;
    if (node)
      node.style.transform = `translate(${at.x - at.dx}px, ${at.y - 14}px)`;
    at.over = under(at.x - at.dx, at.y);
    const found =
      at.over && snap(targets, at.over.doctorId, at.over.date, at.over.from);
    if (node) {
      const lane = lanes.find((item) => item.doctor.id === at.over?.doctorId);
      const span = spanOf(at.visit, zone);
      const from = Math.round((at.over?.from ?? 0) / 5) * 5;
      node.toggleAttribute("data-fits", Boolean(found));
      node.lastElementChild!.textContent = found
        ? interval(found.startAt, found.endAt, zoneOf(lane?.doctor))
        : !targets.length
          ? "Finding free times"
          : !lane
            ? "Let go to keep the time"
            : !placing.able.some((doctor) => doctor.id === lane.doctor.id)
              ? `${plain(lane.doctor)} doesn’t see ${at.visit.specialist.toLowerCase()} visits`
              : (fitOf(
                  { from, to: from + span.to - span.from },
                  lane.open,
                  lane.visits
                    .filter((item) => item.visit.id !== at.visit.id)
                    .map((item) => ({ ...item.span, name: item.visit.patientName })),
                ).problem ?? "Not offered here");
    }
    const shown = placing.proposal;
    if (
      (found?.startAt ?? null) !== (shown?.startAt ?? null) ||
      (found?.doctorId ?? null) !== (shown?.doctorId ?? null)
    )
      placing.propose(found ?? null);
  };
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const at = hold.current;
      if (!at || event.pointerId !== at.id) return;
      if (!at.started) {
        if (Math.hypot(event.clientX - at.x, event.clientY - at.y) < 5) return;
        at.started = true;
        setHeld(at.visit);
        const current = latest.current.placing.plan;
        if (current?.kind !== "move" || current.visit.id !== at.visit.id) {
          onChoose(at.visit);
          latest.current.placing.move(at.visit);
        }
      }
      at.x = event.clientX;
      at.y = event.clientY;
      track();
    };
    const end = (keep: boolean) => (event: PointerEvent) =>
      event.pointerId === hold.current?.id && letGo(keep);
    const up = end(true);
    const cancel = end(false);
    const drop = () => hold.current && letGo(false);
    const hidden = () => document.hidden && drop();
    const keys = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !hold.current?.started) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      letGo(false);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    addEventListener("blur", drop);
    document.addEventListener("visibilitychange", hidden);
    addEventListener("keydown", keys, true);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      removeEventListener("blur", drop);
      document.removeEventListener("visibilitychange", hidden);
      removeEventListener("keydown", keys, true);
    };
  }, []);
  useLayoutEffect(() => track(), [targets, held]);
  // Another day under the hand is not the one the visit was picked up from.
  const shown = useRef(date);
  useLayoutEffect(() => {
    if (shown.current !== date && hold.current) letGo(false);
    shown.current = date;
  }, [date]);
  const pick = (event: PointerEvent, visit: Visit) => {
    if (
      event.button ||
      event.pointerType === "touch" ||
      visit.status !== "Booked" ||
      !visit.startAt ||
      placing.saving
    )
      return;
    const at = (event.currentTarget as HTMLElement).getBoundingClientRect();
    hold.current = {
      id: event.pointerId,
      visit,
      x: event.clientX,
      y: event.clientY,
      dx: event.clientX - at.left,
      started: false,
      over: null,
    };
  };

  // --- The keyboard. Across is time and up or down is another person, as it is drawn.
  const TURN: Record<string, string> = {
    ArrowRight: "ArrowDown",
    ArrowLeft: "ArrowUp",
    ArrowDown: "ArrowRight",
    ArrowUp: "ArrowLeft",
  };
  const moving = plan?.kind === "move" ? plan.visit : null;
  const keys = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const arrow = TURN[event.key];
    const node = (event.target as HTMLElement).closest<HTMLElement>("[data-visit]");
    if (plan) {
      if (arrow && targets.length) {
        event.preventDefault();
        const order = lanes.map((lane) => ({ doctorId: lane.doctor.id, date: lane.date }));
        const own = moving && spanOf(moving, zone);
        const from =
          proposal ??
          (own && own.date === date
            ? { doctorId: moving.doctorId!, date, from: own.from }
            : { doctorId: order[0].doctorId, date, from: range.from - 1 });
        const found =
          step(targets, from, arrow, order) ??
          (proposal ? null : (targets.find((target) => target.date === date) ?? null));
        if (found) placing.propose(found);
      } else if (event.key === "Enter" && proposal && node) {
        event.preventDefault();
        document.querySelector<HTMLElement>("[data-save]")?.focus();
      }
      return;
    }
    if (!node) return;
    const row = lanes.findIndex((lane) =>
      [...lane.visits, ...lane.gone].some((item) => item.visit.id === Number(node.dataset.visit)),
    );
    const all = (index: number) =>
      lanes[index]
        ? [...lanes[index].visits, ...lanes[index].gone].sort((a, b) => a.span.from - b.span.from)
        : [];
    const mine = all(row);
    const here = mine.findIndex((item) => item.visit.id === Number(node.dataset.visit));
    const item = mine[here];
    if (!item) return;
    let next: number | undefined;
    if (event.key === "ArrowRight") next = mine[here + 1]?.visit.id;
    else if (event.key === "ArrowLeft") next = mine[here - 1]?.visit.id;
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const by = event.key === "ArrowDown" ? 1 : -1;
      for (let index = row + by; lanes[index] && next === undefined; index += by)
        next = all(index).sort(
          (a, b) =>
            Math.abs(a.span.from - item.span.from) - Math.abs(b.span.from - item.span.from),
        )[0]?.visit.id;
    } else if (event.key === "Enter") {
      event.preventDefault();
      onChoose(item.visit);
      return onOpen();
    } else if (event.key.toLowerCase() === "m") {
      if (item.visit.status === "Booked" && item.visit.startAt) {
        onChoose(item.visit);
        placing.move(item.visit);
      }
      return;
    } else return;
    event.preventDefault();
    if (next !== undefined)
      tracks.current!.querySelector<HTMLElement>(`[data-visit="${next}"]`)?.focus();
  };

  // --- Room for a visit of a certain length, worked out from the same hours.
  const rooms = want
    ? lanes.flatMap((lane) =>
        roomIn(lane, want, after).map((span) => ({ ...span, lane })),
      )
    : [];
  const first = rooms.toSorted((a, b) => a.from - b.from)[0];
  const start = (doctorId: number, from: number, length = want || 30) =>
    placing.make(null, { doctorId, date, from }, length);
  const go = (to: Spot) => {
    const visit =
      to.visitId &&
      lanes.flatMap((lane) => lane.visits).find((item) => item.visit.id === to.visitId)?.visit;
    if (visit) {
      onChoose(visit);
      onOpen();
    } else if (to.free && to.doctorId) start(to.doctorId, to.from);
    else setSpot((old) => (old?.from === to.from ? null : to));
  };

  const own = moving && spanOf(moving, zoneOf(doctors.find((item) => item.id === moving.doctorId)));
  const near = useMemo(
    () => {
      if (!plan || held) return [];
      const from = own
        ? { doctorId: moving!.doctorId!, date: own.date, from: own.from }
        : { doctorId: lanes[0]?.doctor.id, date, from: after || range.from };
      const here = targets.filter((target) => target.date === date);
      const other = targets.filter((target) => target.date > date);
      return [...nearestPlaces(here, from, 3), ...nearestPlaces(other, from, 1)];
    },
    [targets, plan, held],
  );
  // How the proposed place sits beside its neighbours, in words.
  const beside = proposal && lanes.find((lane) => lane.doctor.id === proposal.doctorId);
  const proposedFit =
    proposal && beside && proposal.date === beside.date
      ? {
          who: plain(beside.doctor),
          beside: fitOf(
            proposal,
            beside.open,
            beside.visits
              .filter((item) => item.visit.id !== moving?.id)
              .map((item) => ({ ...item.span, name: item.visit.patientName })),
          ).beside || "Offered by the clinic",
        }
      : null;
  const tabbed =
    chosen && lanes.some((lane) => [...lane.visits, ...lane.gone].some((item) => item.visit.id === chosen.id))
      ? chosen.id
      : lanes.flatMap((lane) => lane.visits)[0]?.visit.id;

  return (
    <div
      class="day-view"
      data-placing={plan ? "" : undefined}
      data-holding={held ? "" : undefined}
      onKeyDown={keys}
    >
      <div class="day-view__said" ref={words}>
        {!loaded ? (
          <p class="sign said said--waiting">Reading the day</p>
        ) : plan ? (
          <p class="sign said" role="status">
            {proposal && proposedFit
              ? `${moving ? moving.patientName : lengthText(plan.length)}, ${moving && own ? `${clock(own.from)} to ` : ""}${clock(proposal.from)} with ${proposedFit.who}. ${proposedFit.beside}.`
              : placing.waiting
              ? `Looking for ${lengthText(plan.length)}`
              : `${moving ? moving.patientName : `${lengthText(plan.length)[0].toUpperCase()}${lengthText(plan.length).slice(1)}`} could go to ${targets.filter((target) => target.date === date).length || "no"} ${targets.filter((target) => target.date === date).length === 1 ? "place" : "places"} on this day.`}
          </p>
        ) : (
          <Said phrases={phrases} onLight={setSpot} onGo={go} />
        )}
        {plan && !placing.waiting ? (
          <div class="nearest">
            {near.length > 0 && (
              <span class="small">{moving ? "Closest to its time" : "First free"}</span>
            )}
            {near.map((target) => (
              <button
                key={`${target.doctorId}:${target.startAt}`}
                type="button"
                class="slot"
                aria-pressed={
                  proposal?.startAt === target.startAt && proposal.doctorId === target.doctorId
                }
                onClick={() => {
                  placing.propose(target);
                  if (target.date !== date) onDate(target.date);
                }}
              >
                <b>{clock(target.from)}</b>{" "}
                <span>
                  {target.date !== date && `${dayShort(target.date)}, `}
                  {plain(doctors.find((item) => item.id === target.doctorId)!)}
                </span>
              </button>
            ))}
          </div>
        ) : (
          when !== "past" && (
            <div class="room-for-a">
              <label>
                <span>Find room for</span>
                <select
                  value={String(want)}
                  disabled={!loaded}
                  onChange={(event) => setWant(Number(event.currentTarget.value))}
                >
                  <option value="0">any length</option>
                  {LENGTHS.map((length) => (
                    <option key={length} value={length}>
                      {lengthText(length)}
                    </option>
                  ))}
                </select>
              </label>
              {loaded && want > 0 && (
                <p role="status">
                  {first ? (
                    <>
                      {counted(rooms.length, "stretch", "stretches")} long enough.{" "}
                      <button
                        type="button"
                        class="link"
                        onClick={() => start(first.lane.doctor.id, first.from)}
                      >
                        First: {clock(first.from)}, {plain(first.lane.doctor)}
                      </button>
                    </>
                  ) : (
                    `Nobody has ${lengthText(want)} clear on this day.`
                  )}
                </p>
              )}
            </div>
          )
        )}
      </div>

      <div
        class="tracks"
        ref={tracks}
        data-lit={spot ? "" : undefined}
        aria-busy={!loaded}
        style={{ "--hours": whole / 60 }}
      >
        <div class="tracks__axis" aria-hidden="true">
          <span />
          <div>
            {hours.map((at) => (
              <span key={at} style={{ left: x(at) }}>
                {clockParts(at).digits.split(":")[0]}
                {(at === range.from || at === 720) && <i> {clockParts(at).half}</i>}
              </span>
            ))}
            {when === "today" && minutes >= range.from && minutes <= range.to && (
              <b class="tracks__now" style={{ left: x(minutes) }}>
                <svg viewBox="-14 -12 28 14">
                  <path d="M-8 0a8 8 0 0 1 16 0Z" />
                  <path d="M-12 0H12" />
                </svg>
                {clockParts(minutes).digits}
              </b>
            )}
          </div>
        </div>
        {lanes.map((lane) => {
          const mine = targets.filter(
            (target) => target.doctorId === lane.doctor.id && target.date === date,
          );
          const at =
            proposal?.doctorId === lane.doctor.id && proposal.date === date ? proposal : null;
          const able = !plan || placing.able.some((doctor) => doctor.id === lane.doctor.id);
          const lit = spot && (!spot.doctorId || spot.doctorId === lane.doctor.id) ? spot : null;
          const starts = lane.visits.map((item) => item.span.from);
          const refused =
            placing.refusal && !proposal && placing.refusal.at?.doctorId === lane.doctor.id
              ? placing.refusal.at
              : null;
          return (
            <div
              class="track"
              key={lane.doctor.id}
              role="group"
              aria-label={`${lane.doctor.fullName}, ${lane.visits.length} ${lane.visits.length === 1 ? "visit" : "visits"}`}
              data-away={(loaded && !lane.open.length && !lane.visits.length) || undefined}
              data-able={able || undefined}
            >
              <div class="track__who">
                <Portrait doctor={lane.doctor} small />
                <p>
                  <b>{plain(lane.doctor)}</b>
                  {loaded && !lane.open.length && !lane.visits.length ? null : (
                    <span>{lane.doctor.specialty}</span>
                  )}
                </p>
              </div>
              <div class="track__water">
                {loaded && !lane.open.length && !lane.visits.length && (
                  <span class="track__out">Not in</span>
                )}
                {lane.open.map((span) => (
                  <i class="open-water" key={span.from} style={box(span)} />
                ))}
                {lit && <i class="lit" style={box(lit)} />}
                {!plan &&
                  roomIn(lane, 15, after).map((span) => {
                    const fits = want > 0 && span.to - span.from >= want;
                    const size = ((span.to - span.from) / whole) * wide;
                    // Too thin to press on this screen: plain water. New visit still offers it.
                    if (size < 24) return null;
                    return (
                      <button
                        key={`gap${span.from}`}
                        class="gap"
                        type="button"
                        data-fits={fits || undefined}
                        style={box(span)}
                        aria-label={`${lengthText(span.to - span.from)} free with ${lane.doctor.fullName} from ${clock(span.from)}. Book here`}
                        onPointerMove={(event) => {
                          const node = event.currentTarget;
                          const rect = node.getBoundingClientRect();
                          const quarter = clamp(
                            Math.floor(((event.clientX - rect.left) / rect.width) * (span.to - span.from) / 15) * 15,
                            0,
                            span.to - span.from - 15,
                          );
                          node.style.setProperty("--at", `${(quarter / (span.to - span.from)) * 100}%`);
                          node.dataset.at = clock(span.from + quarter);
                        }}
                        onClick={(event) => {
                          if (swallow.current) return;
                          const rect = event.currentTarget.getBoundingClientRect();
                          // A key press has no place of its own, so it means the start.
                          const part = event.detail ? (event.clientX - rect.left) / rect.width : 0;
                          const length = want || 30;
                          start(
                            lane.doctor.id,
                            clamp(
                              span.from + Math.floor((part * (span.to - span.from)) / 15) * 15,
                              span.from,
                              Math.max(span.from, span.to - length),
                            ),
                            Math.min(length, span.to - span.from),
                          );
                        }}
                      >
                        {size > 58 && <span>{lengthText(span.to - span.from)}</span>}
                      </button>
                    );
                  })}
                {plan &&
                  runs(mine).map((run) => (
                    <i class="reach" key={`run${run.from}`} style={box(run)} />
                  ))}
                {lane.gone.map(({ visit, span }) => (
                  <button
                    key={visit.id}
                    type="button"
                    class="bar bar--gone"
                    data-visit={visit.id}
                    data-status={visit.status}
                    data-dim={dimmed(visit) || undefined}
                    aria-pressed={chosen?.id === visit.id}
                    tabIndex={visit.id === tabbed ? 0 : -1}
                    style={box(span)}
                    onClick={() => onChoose(visit)}
                    title={`${visit.patientName}, ${clock(span.from)}, cancelled`}
                  >
                    <span class="reader">
                      {visit.patientName}, {clock(span.from)}, Cancelled
                    </span>
                  </button>
                ))}
                {lane.visits.map(({ visit, span }) => {
                  const next = Math.min(range.to, ...starts.filter((from) => from > span.from));
                  const fresh = saved?.visit.id === visit.id ? saved.turn : 0;
                  return (
                    <button
                      key={`${visit.id}:${fresh}`}
                      type="button"
                      class="bar"
                      data-visit={visit.id}
                      data-status={visit.status}
                      data-on={
                        (when === "today" && span.from <= minutes && span.to > minutes) || undefined
                      }
                      data-dim={dimmed(visit) || undefined}
                      data-fresh={fresh ? "" : undefined}
                      data-held={held?.id === visit.id || undefined}
                      data-lit={
                        (spot && span.from < spot.to && span.to > spot.from && lit) ? "" : undefined
                      }
                      aria-pressed={chosen?.id === visit.id}
                      tabIndex={visit.id === tabbed ? 0 : -1}
                      style={box(span)}
                      title={`${visit.patientName}\n${clock(span.from)}, ${lengthText(span.to - span.from)}`}
                      onPointerDown={(event) => pick(event, visit)}
                      onClick={() =>
                        !swallow.current && moving?.id !== visit.id && onChoose(visit)
                      }
                    >
                      <b aria-hidden="true">{called(visit.patientName, next - span.from)}</b>
                      <span aria-hidden="true">
                        {visit.status === "Completed" ? (
                          <Check />
                        ) : ((span.to - span.from) / whole) * wide >
                          clockParts(span.from).digits.length * 6.4 + 9 ? (
                          clockParts(span.from).digits
                        ) : null}
                      </span>
                      <span class="reader">
                        {visit.patientName}, {clock(span.from)}, {lengthText(span.to - span.from)},{" "}
                        {WORDS[visit.status]}
                      </span>
                    </button>
                  );
                })}
                {plan &&
                  !held &&
                  mine.map((target) => (
                    <button
                      key={target.startAt}
                      class="place"
                      type="button"
                      tabIndex={-1}
                      style={box({ from: target.from, to: target.from + 15 })}
                      aria-label={`Propose ${clock(target.from)}, ${lane.doctor.fullName}`}
                      data-at={clock(target.from)}
                      onClick={() => placing.propose(target)}
                    />
                  ))}
                {at && (
                  <div class="proposed-bar" style={box(at)} data-busy={placing.saving || undefined}>
                    <b>{placing.saving ? "Saving" : clock(at.from)}</b>
                  </div>
                )}
                {refused && refused.date === date && (
                  <div class="refused-bar" style={box(refused)}>
                    <b>Not saved</b>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {when === "today" && minutes >= range.from && minutes <= range.to && (
          <div class="tracks__line" aria-hidden="true">
            <i style={{ left: x(minutes) }} />
          </div>
        )}
      </div>
      {held && hold.current && (
        <div
          class="carry"
          ref={ghost}
          aria-hidden="true"
          style={{
            transform: `translate(${hold.current.x - hold.current.dx}px, ${hold.current.y - 14}px)`,
          }}
        >
          <i
            style={{
              width: `${((spanOf(held, zone).to - spanOf(held, zone).from) / whole) * wide}px`,
            }}
          />
          <b>{held.patientName}</b>
          <span />
        </div>
      )}
    </div>
  );
}
export type { Target };

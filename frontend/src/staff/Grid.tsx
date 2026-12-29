import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import type { Visit } from "../lib/api.ts";
import {
  clock,
  clockParts,
  dayNumber,
  dayShort,
  interval,
  longDate,
  monthName,
  timeOf,
  wall,
  zoneName,
} from "../lib/time.ts";
import { Check, Figures, Portrait } from "../ui/atoms.tsx";
import {
  gaps,
  lanes,
  rangeOf,
  runs,
  SCALE,
  snap,
  spanOf,
  step,
  zoneOf,
  type Column,
  type Span,
  type Target,
} from "./desk.ts";
import { CarriedLoupe, glassOf, type Glass } from "./Loupe.tsx";
import type { Placing, Saved, Wish } from "./usePlacing.ts";

export const WORDS = {
  Booked: "Confirmed",
  Completed: "Completed",
  Cancelled: "Cancelled",
} as const;

interface Props {
  columns: Column[];
  view: "day" | "week";
  visits: Visit[];
  chosen: Visit | null;
  placing: Placing;
  saved: Saved | null;
  today: string;
  now: number;
  /** The day or the clinicians changed, so the paper returns to a sensible hour. */
  place: string;
  loaded: boolean;
  onChoose: (visit: Visit) => void;
  onOpen: () => void;
  onDay: (date: string) => void;
}
interface Hold {
  id: number;
  visit: Visit;
  x: number;
  y: number;
  dx: number;
  dy: number;
  started: boolean;
  over: Wish | null;
}

export function Grid({
  columns,
  view,
  visits,
  chosen,
  placing,
  saved,
  today,
  now,
  place,
  loaded,
  onChoose,
  onOpen,
  onDay,
}: Props) {
  const paper = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLDivElement>(null);
  const hold = useRef<Hold | null>(null);
  const swallow = useRef(false);
  const [held, setHeld] = useState<Visit | null>(null);
  const { plan, proposal, targets } = placing;

  const sorted = useMemo(
    () =>
      columns.map((column) => {
        const zone = zoneOf(column.doctor);
        const mine = visits
          .filter((visit) => visit.doctorId === column.doctor.id)
          .map((visit) => ({ visit, span: spanOf(visit, zone) }))
          .filter(({ span }) => span.date === column.date);
        return {
          ...column,
          active: lanes(
            mine.filter((item) => item.visit.status !== "Cancelled"),
          ),
          gone: lanes(mine.filter((item) => item.visit.status === "Cancelled")),
        };
      }),
    [columns, visits],
  );
  const range = useMemo(
    () =>
      rangeOf(
        columns,
        sorted.flatMap((column) =>
          [...column.active, ...column.gone].map((item) => item.span),
        ),
      ),
    [sorted],
  );
  const y = (minutes: number) => (minutes - range.from) * SCALE;
  const height = y(range.to);
  // Somebody who isn’t in needs a name on the paper, not a sixth of it.
  const away = sorted.map(
    (column) =>
      loaded &&
      !column.open.length &&
      !column.active.length &&
      !column.gone.length,
  );
  const template = `var(--gutter) ${away.map((out) => (out ? "minmax(3.5rem, 0.3fr)" : "minmax(0, 1fr)")).join(" ")}`;
  const order = columns.map((column) => ({
    doctorId: column.doctor.id,
    date: column.date,
  }));

  // Everything that marks the gutter: the record in hand, and where it might go.
  const zone = zoneOf(columns[0]?.doctor);
  const chosenAt =
    chosen &&
    columns.some(
      (column) =>
        column.doctor.id === chosen.doctorId &&
        column.date === spanOf(chosen, zoneOf(column.doctor)).date,
    )
      ? spanOf(chosen, zone)
      : null;
  const marks: (Span & { tone: string })[] = [];
  if (chosenAt) marks.push({ ...chosenAt, tone: "saved" });
  if (proposal)
    marks.push({ from: proposal.from, to: proposal.to, tone: "proposed" });
  const covered = (minutes: number) =>
    marks.some((mark) => Math.abs(mark.from - minutes) < 13);

  const reach = (from: number, to: number, smooth = false) => {
    const box = paper.current;
    if (!box) return;
    const head = 72;
    const top = y(from);
    const bottom = y(to) + head;
    if (top < box.scrollTop)
      box.scrollTo({
        top: Math.max(0, top - 24),
        behavior: smooth ? "smooth" : "auto",
      });
    else if (bottom > box.scrollTop + box.clientHeight)
      box.scrollTo({
        top: bottom - box.clientHeight + 24,
        behavior: smooth ? "smooth" : "auto",
      });
  };
  const settled = useRef("");
  useLayoutEffect(() => {
    if (!paper.current || settled.current === `${place}:${loaded}` || !loaded)
      return;
    settled.current = `${place}:${loaded}`;
    const box = paper.current;
    if (chosenAt)
      box.scrollTop = Math.max(0, y(chosenAt.from) - box.clientHeight * 0.45);
    else if (columns.some((column) => column.date === today))
      box.scrollTop = Math.max(
        0,
        y(wall(now, zone).minutes) - box.clientHeight * 0.35,
      );
    else {
      const first = Math.min(
        ...sorted.flatMap((column) =>
          [...column.open, ...column.active.map((item) => item.span)].map(
            (span) => span.from,
          ),
        ),
      );
      box.scrollTop = Number.isFinite(first) ? Math.max(0, y(first) - 12) : 0;
    }
  }, [place, loaded]);
  useEffect(() => {
    if (proposal && !hold.current) reach(proposal.from, proposal.to);
  }, [proposal?.startAt, proposal?.doctorId]);
  useEffect(() => {
    if (chosenAt && !hold.current) reach(chosenAt.from, chosenAt.to);
  }, [chosen?.id, chosen?.startAt]);


  const glassAt = (at: Wish, offered: boolean, visit: Visit | null) =>
    glassOf(columns, visits, at, visit, offered);
  const carried = useRef<(glass: Glass | null, x: number, y: number) => void>(
    () => {},
  );

  /** The place on the paper under a point, as a clinician, a day and a minute. */
  const under = (x: number, clientY: number): Wish | null => {
    const box = body.current!.getBoundingClientRect();
    const cols = [...body.current!.querySelectorAll<HTMLElement>(".col")];
    const index = cols.findIndex((col) => {
      const at = col.getBoundingClientRect();
      return x >= at.left && x < at.right;
    });
    if (index < 0) return null;
    return {
      doctorId: columns[index].doctor.id,
      date: columns[index].date,
      from: range.from + (clientY - box.top) / SCALE,
    };
  };

  // Dragging. The block itself never leaves its place: a copy travels, and the copy is
  // only ever a question. Letting go proposes; nothing is saved from here.
  const latest = useRef({ targets, placing, glassAt });
  latest.current = { targets, placing, glassAt };
  const follow = useRef(() => {});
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
  useEffect(() => {
    let frame = 0;
    const track = () => {
      const at = hold.current;
      if (!at?.started) return;
      const { targets, placing } = latest.current;
      if (ghost.current)
        ghost.current.style.transform = `translate(${at.x - at.dx}px, ${at.y - at.dy}px)`;
      at.over = under(at.x, at.y - at.dy);
      const found =
        at.over && snap(targets, at.over.doctorId, at.over.date, at.over.from);
      if (ghost.current) {
        const own =
          found &&
          zoneOf(
            columns.find((column) => column.doctor.id === found.doctorId)
              ?.doctor,
          );
        ghost.current.toggleAttribute("data-fits", Boolean(found));
        ghost.current.lastElementChild!.textContent = found
          ? interval(found.startAt, found.endAt, own!)
          : targets.length
            ? "Doesn’t fit here"
            : "Finding free times";
        // The glass is held to whichever side has room, clear of the hand.
        const wide = ghost.current.offsetWidth;
        const left = at.x - at.dx;
        const side =
          left + wide + 268 < innerWidth ? left + wide + 18 : left - 250;
        const glass =
          at.over &&
          latest.current.glassAt(
            found ?? { ...at.over, from: Math.round(at.over.from / 5) * 5 },
            Boolean(found),
            at.visit,
          );
        if (glass) glass.waiting = !targets.length;
        carried.current(
          glass,
          side,
          Math.min(innerHeight - 316, Math.max(76, at.y - at.dy - 96)),
        );
      }
      const shown = latest.current.placing.proposal;
      if (
        (found?.startAt ?? null) !== (shown?.startAt ?? null) ||
        (found?.doctorId ?? null) !== (shown?.doctorId ?? null)
      )
        placing.propose(found ?? null);
    };
    follow.current = track;
    const roll = () => {
      const box = paper.current;
      const at = hold.current;
      if (!box || !at?.started) return void (frame = 0);
      const edge = box.getBoundingClientRect();
      const above = edge.top + 110 - at.y;
      const below = at.y - (edge.bottom - 48);
      const by =
        above > 0
          ? -Math.min(14, above / 5)
          : below > 0
            ? Math.min(14, below / 5)
            : 0;
      if (by) {
        box.scrollTop += by;
        track();
      }
      frame = requestAnimationFrame(roll);
    };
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
        frame ||= requestAnimationFrame(roll);
      }
      at.x = event.clientX;
      at.y = event.clientY;
      track();
    };
    const up = (event: PointerEvent) =>
      event.pointerId === hold.current?.id && letGo(true);
    const cancel = (event: PointerEvent) =>
      event.pointerId === hold.current?.id && letGo(false);
    const drop = () => hold.current && letGo(false);
    const hidden = () => document.hidden && drop();
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape" && hold.current?.started) {
        event.preventDefault();
        event.stopImmediatePropagation();
        letGo(false);
      }
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    addEventListener("blur", drop);
    document.addEventListener("visibilitychange", hidden);
    addEventListener("keydown", keys, true);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      removeEventListener("blur", drop);
      document.removeEventListener("visibilitychange", hidden);
      removeEventListener("keydown", keys, true);
    };
  }, [columns, range.from]);
  // Free times can arrive while the pointer is being held still.
  useEffect(() => follow.current(), [targets]);
  // A new day under the pointer is not what was picked up.
  const shownPlace = useRef(place);
  useLayoutEffect(() => {
    if (shownPlace.current !== place && hold.current) letGo(false);
    shownPlace.current = place;
  }, [place]);

  const pick = (event: PointerEvent, visit: Visit) => {
    if (
      event.button ||
      event.pointerType === "touch" ||
      visit.status !== "Booked" ||
      !visit.startAt ||
      placing.saving
    )
      return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    hold.current = {
      id: event.pointerId,
      visit,
      x: event.clientX,
      y: event.clientY,
      dx: event.clientX - box.left,
      dy: event.clientY - box.top,
      started: false,
      over: null,
    };
  };

  const focusBlock = (from: HTMLElement, key: string) => {
    const all = [
      ...body.current!.querySelectorAll<HTMLElement>("[data-visit]"),
    ].map((node) => ({ node, box: node.getBoundingClientRect() }));
    const here = from.getBoundingClientRect();
    const mid = here.left + here.width / 2;
    const column = (box: DOMRect) =>
      Math.abs(box.left + box.width / 2 - mid) < 60;
    const best = all
      .filter(
        ({ node, box }) =>
          node !== from &&
          (key === "ArrowDown"
            ? column(box) && box.top > here.top
            : key === "ArrowUp"
              ? column(box) && box.top < here.top
              : key === "ArrowRight"
                ? box.left - here.left > 60
                : here.left - box.left > 60),
      )
      .sort((a, b) =>
        key === "ArrowUp" || key === "ArrowDown"
          ? Math.abs(a.box.top - here.top) - Math.abs(b.box.top - here.top)
          : Math.abs(a.box.left - here.left) * 3 +
            Math.abs(a.box.top - here.top) -
            (Math.abs(b.box.left - here.left) * 3 +
              Math.abs(b.box.top - here.top)),
      )[0];
    best?.node.focus();
  };
  const keys = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const arrow = /^Arrow/.test(event.key);
    if (plan) {
      if (arrow && targets.length) {
        event.preventDefault();
        const from =
          proposal ??
          (plan.kind === "move" && chosenAt
            ? {
                doctorId: plan.visit.doctorId!,
                date: spanOf(plan.visit, zone).date,
                from: chosenAt.from,
              }
            : {
                doctorId: order[0].doctorId,
                date: order[0].date,
                from: range.from - 1,
              });
        const found =
          step(targets, from, event.key, order) ??
          (!proposal
            ? (targets.find((target) =>
                order.some((column) => column.date === target.date),
              ) ?? null)
            : null);
        if (found) placing.propose(found);
      } else if (event.key === "Enter" && proposal) {
        event.preventDefault();
        document.querySelector<HTMLElement>("[data-save]")?.focus();
      }
      return;
    }
    const block = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-visit]",
    );
    if (!block) return;
    if (arrow) {
      event.preventDefault();
      focusBlock(block, event.key);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const visit = visits.find(
        (item) => item.id === Number(block.dataset.visit),
      );
      if (visit) onChoose(visit);
      onOpen();
    } else if (event.key.toLowerCase() === "m") {
      const visit = visits.find(
        (item) => item.id === Number(block.dataset.visit),
      );
      if (visit?.status === "Booked" && visit.startAt) {
        onChoose(visit);
        placing.move(visit);
      }
    }
  };

  // Free paper answers to the pointer: it says which quarter hour is under it.
  const freeAt = (event: MouseEvent): (Wish & { index: number }) | null => {
    if (plan || (event.target as HTMLElement).closest("[data-visit]"))
      return null;
    const at = under(event.clientX, event.clientY);
    if (!at) return null;
    const index = columns.findIndex(
      (column) => column.doctor.id === at.doctorId && column.date === at.date,
    );
    const from = Math.floor(at.from / 15) * 15;
    const column = sorted[index];
    if (
      at.date < today ||
      (at.date === today && from <= wall(now, zoneOf(column.doctor)).minutes)
    )
      return null;
    const free = gaps(
      column.open,
      column.active.map((item) => item.span),
    ).some((gap) => from >= gap.from && from + 15 <= gap.to);
    return free ? { ...at, from, index } : null;
  };
  const point = (event: PointerEvent) => {
    const node = hint.current!;
    const at =
      event.pointerType === "mouse" && !hold.current ? freeAt(event) : null;
    node.hidden = !at;
    if (!at) return;
    const col = body.current!.querySelectorAll<HTMLElement>(".col")[at.index];
    node.style.cssText = `left:${col.offsetLeft}px;width:${col.offsetWidth}px;top:${y(at.from)}px;height:${15 * SCALE}px`;
    node.textContent = `+ ${clock(at.from)}`;
  };

  const first =
    sorted.flatMap((column) => column.active)[0]?.visit.id ??
    sorted.flatMap((column) => column.gone)[0]?.visit.id;
  const tabbed = chosen && chosenAt ? chosen.id : first;
  const hours: number[] = [];
  for (let at = range.from; at <= range.to; at += 60) hours.push(at);
  const moving = plan?.kind === "move" ? plan.visit : null;
  const refused = placing.refusal && !proposal ? placing.refusal.at : null;

  // The line from where a visit is to where it might go, square to the paper.
  const route = useRef<SVGPathElement>(null);
  const origin = useRef<SVGCircleElement>(null);
  useLayoutEffect(() => {
    const line = route.current!;
    const dot = origin.current!;
    const cols = [...body.current!.querySelectorAll<HTMLElement>(".col")];
    const at = (doctorId: number | null | undefined, date: string) =>
      cols[
        columns.findIndex(
          (column) => column.doctor.id === doctorId && column.date === date,
        )
      ];
    const from = moving && spanOf(moving, zone);
    const a = from && at(moving.doctorId, from.date);
    const b = proposal && at(proposal.doctorId, proposal.date);
    line.parentElement!.toggleAttribute("data-on", Boolean(a && b));
    if (!a || !b || !from || !proposal) return;
    const ya = y((from.from + from.to) / 2);
    const yb = y((proposal.from + proposal.to) / 2);
    const forward = b.offsetLeft > a.offsetLeft;
    const xa = forward ? a.offsetLeft + a.offsetWidth - 4 : a.offsetLeft + 4;
    const xb = forward
      ? b.offsetLeft + 4
      : a === b
        ? b.offsetLeft + 4
        : b.offsetLeft + b.offsetWidth - 4;
    const lane = a === b ? a.offsetLeft - 9 : forward ? xb - 9 : xb + 9;
    const turn = Math.sign(yb - ya) * Math.min(6, Math.abs(yb - ya) / 2);
    const out = Math.sign(lane - xa) * 6;
    const back = Math.sign(xb - lane) * 6;
    line.setAttribute(
      "d",
      `M${xa} ${ya}H${lane - out}Q${lane} ${ya} ${lane} ${ya + turn}V${yb - turn}Q${lane} ${yb} ${lane + back} ${yb}H${xb}`,
    );
    dot.setAttribute("cx", String(xa));
    dot.setAttribute("cy", String(ya));
  }, [proposal, moving, columns, range.from, held]);

  const block = (
    visit: Visit,
    span: Span,
    style: Record<string, string>,
    extra = "",
  ) => {
    const own = zoneOf(
      columns.find((column) => column.doctor.id === visit.doctorId)?.doctor,
    );
    const time =
      visit.startAt && visit.endAt
        ? interval(visit.startAt, visit.endAt, own)
        : timeOf(visit.date, own);
    const fresh = saved?.visit.id === visit.id ? saved.turn : undefined;
    return (
      <button
        key={`${visit.id}:${fresh ?? 0}`}
        class={`block${extra}`}
        type="button"
        data-visit={visit.id}
        data-status={visit.status}
        data-size={
          span.to - span.from < 25
            ? "short"
            : span.to - span.from > 40
              ? "long"
              : undefined
        }
        data-fresh={fresh ? "" : undefined}
        data-held={held?.id === visit.id || undefined}
        aria-pressed={chosen?.id === visit.id}
        title={`${visit.patientName}\n${time}`}
        tabIndex={visit.id === tabbed ? 0 : -1}
        style={{
          top: `${y(span.from) + 1}px`,
          height: `${(span.to - span.from) * SCALE - 2}px`,
          ...style,
        }}
        onPointerDown={(event) => pick(event, visit)}
        onClick={() =>
          !swallow.current &&
          !(plan && moving?.id === visit.id) &&
          onChoose(visit)
        }
      >
        <b>
          {visit.status === "Completed" && <Check />}
          {visit.patientName}
        </b>{" "}
        <span>
          {span.to - span.from < 25 ? clockParts(span.from).digits : time}
        </span>
        <span class="reader">, {WORDS[visit.status]}</span>
      </button>
    );
  };

  return (
    <div
      class="paper"
      ref={paper}
      data-view={view}
      data-reading={loaded ? undefined : ""}
      data-placing={plan ? "" : undefined}
      data-holding={held ? "" : undefined}
      style={{ "--columns": template }}
    >
      <div class="paper__heads">
        <span class="paper__zone">
          {zoneName(zone)}
        </span>
        {columns.map((column, index) =>
          view === "day" ? (
            <div
              class="head"
              key={column.key}
              data-away={away[index] || undefined}
              title={
                away[index] ? `${column.doctor.fullName} isn’t in` : undefined
              }
            >
              <Portrait doctor={column.doctor} small />
              <p>
                <b>{column.doctor.fullName}</b>
                <span>{away[index] ? "Not in" : column.doctor.specialty}</span>
              </p>
            </div>
          ) : (
            <button
              class="head head--day"
              key={column.key}
              data-away={away[index] || undefined}
              type="button"
              onClick={() => onDay(column.date)}
              aria-current={column.date === today ? "date" : undefined}
              aria-label={`${dayShort(column.date)} ${dayNumber(column.date)} ${monthName(column.date)}, open this day`}
            >
              <span>{dayShort(column.date)}</span>{" "}
              <b class="sign">
                <Figures>{dayNumber(column.date)}</Figures>
              </b>
            </button>
          ),
        )}
      </div>
      <div
        class="paper__body"
        ref={body}
        style={{ height: `${height}px`, "--hour": `${60 * SCALE}px` }}
        onKeyDown={keys}
        onPointerMove={point}
        onPointerLeave={() => (hint.current!.hidden = true)}
        onClick={(event) => {
          const at = swallow.current ? null : freeAt(event);
          if (at) placing.make(null, at);
        }}
      >
        <div class="gutter" aria-hidden="true">
          {hours.slice(0, -1).map(
            (at) =>
              !covered(at) && (
                <span key={at} style={{ top: `${y(at)}px` }}>
                  {clockParts(at).digits.split(":")[0]}{" "}
                  <i>{clockParts(at).half}</i>
                </span>
              ),
          )}
          {marks.map((mark) => (
            <span
              key={mark.tone}
              class="gutter__mark"
              data-tone={mark.tone}
              style={{
                top: `${y(mark.from)}px`,
                height: `${(mark.to - mark.from) * SCALE}px`,
              }}
            >
              <b class="sign time">
                <Figures>{clockParts(mark.from).digits}</Figures>
              </b>
            </span>
          ))}
        </div>
        {sorted.map((column) => {
          const mine = targets.filter(
            (target) =>
              target.doctorId === column.doctor.id &&
              target.date === column.date,
          );
          const at =
            proposal &&
            proposal.doctorId === column.doctor.id &&
            proposal.date === column.date
              ? proposal
              : null;
          const was =
            saved?.before && saved.before.doctorId === column.doctor.id
              ? spanOf(saved.before, zoneOf(column.doctor))
              : null;
          const minutes =
            column.date === today
              ? wall(now, zoneOf(column.doctor)).minutes
              : -1;
          return (
            <div
              class="col"
              key={column.key}
              data-tone={column.doctor.id % 6}
              data-able={plan ? Boolean(mine.length) : undefined}
              role="group"
              aria-label={`${view === "day" ? column.doctor.fullName : longDate(column.date)}, ${column.active.length} ${column.active.length === 1 ? "visit" : "visits"}`}
            >
              {column.open.map((span) => (
                <i
                  class="open"
                  key={span.from}
                  style={{
                    top: `${y(span.from)}px`,
                    height: `${(span.to - span.from) * SCALE}px`,
                    "--from": `${-y(span.from)}px`,
                  }}
                />
              ))}
              {column.gone.map(({ visit, span }) => {
                const shared = column.active.some(
                  (item) =>
                    item.span.from < span.to && item.span.to > span.from,
                );
                return block(
                  visit,
                  span,
                  shared ? { left: "76%", right: "3px" } : {},
                  shared ? " block--slip" : "",
                );
              })}
              {column.active.map(({ visit, span, lane, lanes }) => {
                const shared = column.gone.some(
                  (item) =>
                    item.span.from < span.to && item.span.to > span.from,
                );
                const width = shared ? 75 : 100;
                return block(
                  visit,
                  span,
                  lanes > 1 || shared
                    ? {
                        left: `calc(${(lane / lanes) * width}% + 3px)`,
                        right: `calc(${100 - ((lane + 1) / lanes) * width}% + ${lane + 1 === lanes && !shared ? 3 : 1}px)`,
                      }
                    : {},
                );
              })}
              {was && was.date === column.date && (
                <i
                  class="was"
                  key={`was${saved!.turn}`}
                  style={{
                    top: `${y(was.from) + 1}px`,
                    height: `${(was.to - was.from) * SCALE - 2}px`,
                  }}
                />
              )}
              {plan &&
                runs(mine).map((run) => (
                  <i
                    class="run"
                    key={`run${run.from}`}
                    style={{
                      top: `${y(run.from) + 1}px`,
                      height: `${(run.to - run.from) * SCALE - 2}px`,
                    }}
                  />
                ))}
              {plan &&
                !held &&
                mine.map((target) => (
                  <button
                    key={target.startAt}
                    class="start"
                    type="button"
                    tabIndex={-1}
                    style={{
                      top: `${y(target.from)}px`,
                      height: `${15 * SCALE}px`,
                    }}
                    data-light={target.from % 30 ? "" : undefined}
                    aria-label={`Propose ${clock(target.from)}, ${column.doctor.fullName}, ${longDate(column.date)}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      placing.propose(target);
                    }}
                  >
                    + {clock(target.from)}
                  </button>
                ))}
              {at && (
                <div
                  class="proposed"
                  data-busy={placing.saving || undefined}
                  data-size={at.to - at.from < 25 ? "short" : undefined}
                  style={{
                    top: `${y(at.from) + 1}px`,
                    height: `${(at.to - at.from) * SCALE - 2}px`,
                  }}
                >
                  <b>
                    <Check />{" "}
                    {interval(at.startAt, at.endAt, zoneOf(column.doctor))}
                  </b>
                  <span>{placing.saving ? "Saving" : "Proposed"}</span>
                </div>
              )}
              {refused?.doctorId === column.doctor.id &&
                refused.date === column.date && (
                  <div
                    class="refused"
                    style={{
                      top: `${y(refused.from) + 1}px`,
                      height: `${(refused.to - refused.from) * SCALE - 2}px`,
                    }}
                  >
                    <b>{clock(refused.from)}</b> <span>Not saved</span>
                  </div>
                )}
              {minutes >= range.from && minutes <= range.to && (
                <i class="now" style={{ top: `${y(minutes)}px` }} />
              )}
            </div>
          );
        })}
        {columns.some((column) => column.date === today) &&
          wall(now, zone).minutes >= range.from &&
          wall(now, zone).minutes <= range.to &&
          !covered(wall(now, zone).minutes) && (
            <span
              class="now__time"
              aria-hidden="true"
              style={{ top: `${y(wall(now, zone).minutes)}px` }}
            >
              {clockParts(wall(now, zone).minutes).digits}
            </span>
          )}
        <svg class="route" aria-hidden="true">
          <path ref={route} />
          <circle ref={origin} r="3.5" />
        </svg>
        <div class="hint" ref={hint} hidden aria-hidden="true" />
      </div>
      {held && hold.current && (
        <div
          class="ghost"
          ref={ghost}
          aria-hidden="true"
          style={{
            width: `${body.current!.querySelector<HTMLElement>(".col")!.offsetWidth - 6}px`,
            height: `${(spanOf(held).to - spanOf(held).from) * SCALE - 2}px`,
            transform: `translate(${hold.current.x - hold.current.dx}px, ${hold.current.y - hold.current.dy}px)`,
          }}
        >
          <b>{held.patientName}</b>
          <span />
        </div>
      )}
      {held && <CarriedLoupe bind={(show) => (carried.current = show)} />}
    </div>
  );
}
export type { Target };

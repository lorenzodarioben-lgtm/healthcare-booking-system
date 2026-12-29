// A reading glass for the hour scale. It shows the paper around one place at more than
// twice its size: what is there already, what is being put down, and exactly how the two
// meet. It never stands in for the schedule, and it never decides anything.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { clock, clockParts } from "../lib/time.ts";
import type { Visit } from "../lib/api.ts";
import {
  fitOf,
  lengthText,
  spanOf,
  zoneOf,
  type Column,
  type Span,
} from "./desk.ts";
import type { Wish } from "./usePlacing.ts";

const DEEP = 3.7; // pixels to a minute, under the glass
const SIZE = 232;

export interface Glass {
  /** The minute the visit would start. */
  from: number;
  length: number;
  open: Span[];
  taken: (Span & { name: string })[];
  /** Where a visit being moved is now, if it is on this same paper. */
  was: Span | null;
  /** When it starts now, wherever that is. */
  before: number | null;
  /** True once the service has offered this place. */
  offered: boolean;
  waiting?: boolean;
}

/** Everything the glass needs to know about one place on the paper. */
export function glassOf(
  columns: Column[],
  visits: Visit[],
  at: Wish,
  visit: Visit | null,
  offered: boolean,
  length = 30,
): Glass | null {
  const column = columns.find(
    (item) => item.doctor.id === at.doctorId && item.date === at.date,
  );
  if (!column) return null;
  const zone = zoneOf(column.doctor);
  const own = visit ? spanOf(visit, zone) : null;
  return {
    from: at.from,
    length: own ? own.to - own.from : length,
    open: column.open,
    taken: visits
      .filter(
        (item) =>
          item.doctorId === at.doctorId &&
          item.id !== visit?.id &&
          item.status !== "Cancelled",
      )
      .map((item) => ({ ...spanOf(item, zone), name: item.patientName }))
      .filter((span) => span.date === at.date),
    was:
      own && visit?.doctorId === at.doctorId && own.date === at.date
        ? own
        : null,
    before: own?.from ?? null,
    offered,
  };
}

export function Loupe({ glass }: { glass: Glass }) {
  const { from, length, open, taken, was, before, offered, waiting } = glass;
  const to = from + length;
  const middle = from + length / 2;
  const y = (minutes: number) => SIZE / 2 + (minutes - middle) * DEEP;
  const box = (span: Span) => ({
    top: `${y(span.from)}px`,
    height: `${(span.to - span.from) * DEEP}px`,
  });
  const reach = SIZE / 2 / DEEP + 6;
  const near = (span: Span) =>
    span.to > middle - reach && span.from < middle + reach;
  const ticks: number[] = [];
  for (
    let at = Math.ceil((middle - reach) / 5) * 5;
    at <= middle + reach;
    at += 5
  )
    ticks.push(at);
  const fit = fitOf({ from, to }, open, taken);
  const clash = !offered && !waiting ? fit.clash : null;
  return (
    <div
      class="loupe"
      data-fits={offered || undefined}
      data-clash={clash ? "" : undefined}
      aria-hidden="true"
    >
      <div class="loupe__glass">
        <div class="loupe__paper">
          {open.filter(near).map((span) => (
            <i class="loupe__open" key={`o${span.from}`} style={box(span)} />
          ))}
          {taken.filter(near).map((span) => (
            <p class="loupe__visit" key={`v${span.from}`} style={box(span)}>
              <b>{span.name}</b>
              <span>{clockParts(span.from).digits}</span>
            </p>
          ))}
          {was && near(was) && <i class="loupe__was" style={box(was)} />}
          {clash && <i class="loupe__clash" style={box(clash)} />}
          <p class="loupe__this" style={box({ from, to })}>
            <b>{clock(from)}</b>
            <span>{lengthText(length)}</span>
          </p>
        </div>
        <div class="loupe__scale">
          {ticks.map((at) => (
            <i
              key={at}
              data-step={at % 60 === 0 ? "hour" : at % 15 === 0 ? "part" : ""}
              style={{ top: `${y(at)}px` }}
            >
              {at % 15 === 0 && <span>{clockParts(at).digits}</span>}
            </i>
          ))}
        </div>
        <i class="loupe__hair" style={{ top: `${y(from)}px` }} />
      </div>
      <p class="loupe__say">
        <b class="sign time">
          {before !== null && before !== from && (
            <>
              <s>{clockParts(before).digits}</s>{" "}
            </>
          )}
          {clock(from)}
        </b>
        <span>
          {waiting
            ? "Finding free times"
            : offered
              ? fit.beside
              : (fit.problem ?? "Not offered here")}
        </span>
      </p>
    </div>
  );
}

/** The same glass, held beside the pointer while a visit is carried across the paper. */
export function CarriedLoupe({
  bind,
}: {
  bind: (show: (glass: Glass | null, x: number, y: number) => void) => void;
}) {
  const [glass, setGlass] = useState<Glass | null>(null);
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    bind((next, x, y) => {
      setGlass(next);
      if (node.current)
        node.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    });
  }, []);
  return (
    <div class="carried" ref={node}>
      {glass && <Loupe glass={glass} />}
    </div>
  );
}

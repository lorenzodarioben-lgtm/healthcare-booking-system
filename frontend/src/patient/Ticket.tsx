import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Doctor, Visit } from "../lib/api.ts";
import {
  CLINIC_ZONE,
  clock,
  dayName,
  dayNumber,
  interval,
  minutesLong,
  monthName,
  wall,
  year,
  zoneName,
} from "../lib/time.ts";
import { clamp, glide, reducedMotion, reveal, settle, sideways } from "../lib/motion.ts";
import { Mark } from "../ui/atoms.tsx";
import {
  HORIZON,
  boatAt,
  gullWords,
  gullsFor,
  inksAt,
  sunAt,
  type Ink,
} from "./bay.ts";

export type Standing =
  | "booked"
  | "moved"
  | "completed"
  | "cancelled"
  | "passed"
  | "blank";
export const standingOf = (visit: Visit, now = Date.now()): Standing =>
  visit.status === "Cancelled"
    ? "cancelled"
    : visit.status === "Completed"
      ? "completed"
      : Date.parse(visit.endAt ?? visit.date) < now
        ? "passed"
        : "booked";
export const STANDING: Record<Standing, string> = {
  booked: "Confirmed",
  moved: "Moved",
  completed: "Completed",
  cancelled: "Cancelled",
  passed: "Passed",
  blank: "",
};

const ARCH = "M52 294V170A98 98 0 0 1 248 170V294Z";
/** Cut marks for the water: short and close at the horizon, long and wide by the shore. */
const CUTS = Array.from({ length: 15 }, (_, row) => {
  const near = (row / 14) ** 1.7;
  const y = HORIZON + 5 + near * 168;
  const long = 8 + near * 44;
  return Array.from({ length: Math.round(9 - near * 4) }, (_, k) => {
    const x = ((k * 71 + row * 47) % 330) - 14;
    return `M${x} ${y.toFixed(1)}q${(long / 2).toFixed(1)} ${(-1.2 - near * 3).toFixed(1)} ${long.toFixed(1)} 0`;
  }).join("");
}).join("");
const GLINTS = Array.from({ length: 13 }, (_, k) => {
  const down = (k / 12) ** 1.4;
  const wide = 5 + down * 21 - (k % 3) * 2.4;
  const x = ((k * 29) % 13) - 6 - wide / 2;
  return `M${x.toFixed(1)} ${(HORIZON + 4 + down * 122).toFixed(1)}h${wide.toFixed(1)}`;
}).join("");
const leaf = (x: number, y: number, turn: number, size: number) =>
  `M${x} ${y}q${(Math.cos(turn - 0.5) * size * 0.62).toFixed(1)} ${(Math.sin(turn - 0.5) * size * 0.62).toFixed(1)} ${(Math.cos(turn) * size).toFixed(1)} ${(Math.sin(turn) * size).toFixed(1)}q${(-Math.cos(turn - 0.5) * size * 0.42).toFixed(1)} ${(-Math.sin(turn - 0.5) * size * 0.42 + 2).toFixed(1)} ${(-Math.cos(turn) * size).toFixed(1)} ${(-Math.sin(turn) * size).toFixed(1)}Z`;
/** One branch leaning in from the garden, with leaves in uneven pairs. */
const LEAVES = [
  [306, 62, 214, 96, 13],
  [306, 30, 242, 22, 9],
  [306, 116, 252, 140, 8],
]
  .flatMap(([x0, y0, x1, y1, count]) =>
    Array.from({ length: count }, (_, k) => {
      const t = (k + 0.6) / count;
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t - Math.sin(Math.PI * t) * 12;
      const up = k % 2 ? -1 : 1;
      return leaf(+x.toFixed(1), +y.toFixed(1), Math.PI + up * (0.75 + ((k * 7) % 5) * 0.12), 13 + ((k * 5) % 7) * 1.5);
    }),
  )
  .join("");

const ink = (name: Ink) => `var(--${name})`;

/** The view, as a print in flat inks. Its layers part a little as the pass is turned. */
export function Bay({ date, length }: { date: string | null; length: number }) {
  return (
    <svg class="bay" viewBox="0 0 300 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="bay-sky" x2="0" y2="1">
          <stop offset="0" stop-color={ink("high")} />
          <stop offset=".62" stop-color={ink("low")} />
        </linearGradient>
        <linearGradient id="bay-sea" x2="0" y2="1">
          <stop offset="0" stop-color={ink("shine")} />
          <stop offset=".5" stop-color={ink("deep")} />
          <stop offset="1" stop-color={ink("deep")} />
        </linearGradient>
      </defs>
      <rect class="bay__sky" x="-20" y="-20" width="340" height="300" fill="url(#bay-sky)" />
      <g class="bay__sun">
        <g data-sun>
          <circle r="25" fill={ink("sun")} opacity=".25" />
          <circle r="17" fill={ink("sun")} />
          <circle class="bay__bite" r="15.5" cx="8" cy="-5" fill={ink("high")} />
        </g>
      </g>
      <g class="bay__far">
        <path d="M-30 250V222L-6 210 15 204 35 210 57 191 70 186 93 197 117 205 141 194 165 172 181 178 198 170 223 187 243 200 263 195 286 204 330 215V250Z" fill={ink("far")} stroke={ink("far")} stroke-width="5" stroke-linejoin="round" />
        <path d="M-30 247V230L2 225 31 228 52 224 84 233 113 236 142 243 156 247Z" fill={ink("hill")} stroke={ink("hill")} stroke-width="3" stroke-linejoin="round" />
      </g>
      <rect x="-20" y={HORIZON} width="340" height="200" fill="url(#bay-sea)" />
      <path d={CUTS} fill="none" stroke={ink("low")} stroke-width="1.3" stroke-linecap="round" opacity=".5" />
      <g class="bay__sun">
        <path data-glint d={GLINTS} fill="none" stroke={ink("sun")} stroke-width="2.1" stroke-linecap="round" />
      </g>
      <g class="bay__mid">
        {date && (
          <g data-boat transform={`translate(${boatAt(date)} 0)`}>
            <path d="M-1 249V222Q13 236 14 247Z" fill="#fbf8ef" />
            <path d="M-3 248V228Q-10 240-11 247Z" fill={ink("sand")} />
            <path d="M-13 249H16Q13 255 9 255H-8Q-12 253-13 249Z" fill={ink("leaf")} />
          </g>
        )}
        <path d="M320 262q-46-6-78 1t-54 8q30 9 66 9t66 6Z" fill={ink("sand")} />
        <path d="M208 268q-3-7 5-9 1-8 10-7 4-6 12-3 8-3 11 4 8-1 8 6 7 1 6 6 5 2 3 4-30 5-55-1Z" fill={ink("leaf")} opacity=".84" />
        {date &&
          gullsFor(length).map((gull) => (
            <path
              key={gull.x}
              d={`M${gull.x - gull.size * 1.5} ${gull.y}q${gull.size * 0.8} ${-gull.size} ${gull.size * 1.5} 0q${gull.size * 0.7} ${-gull.size} ${gull.size * 1.5} 0`}
              fill="none"
              stroke={ink("leaf")}
              stroke-width="1.7"
              stroke-linecap="round"
            />
          ))}
      </g>
      <g class="bay__near">
        <path d="M330 52Q262 48 206 100M330 22Q276 10 238 24M330 108Q286 112 246 144" fill="none" stroke={ink("leaf")} stroke-width="3.4" stroke-linecap="round" />
        <path d={LEAVES} fill={ink("leaf")} />
        <path d="M-20 440V404q30-15 74-11t86 9 92-9 88 7V440Z" fill={ink("leaf")} />
      </g>
    </svg>
  );
}

/** Sets every ink, and puts the sun where the hour is. */
export function lightBay(node: HTMLElement, minutes: number) {
  for (const [name, colour] of Object.entries(inksAt(minutes)))
    node.style.setProperty(`--${name}`, colour);
  const { x, y, moon } = sunAt(minutes);
  node.querySelector("[data-sun]")?.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  node.querySelector("[data-glint]")?.setAttribute("transform", `translate(${x.toFixed(1)} 0)`);
  node.toggleAttribute("data-moon", moon);
}

/**
 * The pass: a card with an arch cut through it, folded over a small picture of the bay.
 * Everything it says is written beside it as ordinary text, complete before it moves.
 */
export function Ticket({
  visit,
  doctor,
  standing,
  printing = false,
  before = null,
  example = false,
  ajar,
  children,
}: {
  visit?: Visit | null;
  doctor?: Doctor | null;
  standing: Standing;
  /** Just confirmed: the pass opens by itself, once. */
  printing?: boolean;
  /** Where the sun stood before a move, in clinic minutes. */
  before?: number | null;
  example?: boolean;
  /** Held open or closed by the page around it, where there is one. */
  ajar?: boolean;
  children?: ComponentChildren;
}) {
  const zone = doctor?.timeZone ?? CLINIC_ZONE;
  const at = visit ? wall(visit.startAt ?? visit.date, zone) : null;
  const minutes = visit?.startAt ? at!.minutes : 540;
  const length =
    visit?.startAt && visit.endAt ? minutesLong(visit.startAt, visit.endAt) : 30;
  const object = useRef<HTMLDivElement>(null);
  const shut = standing === "cancelled";
  const opens = Boolean(visit) && !shut;
  const [open, setOpen] = useState(false);

  // One number for how far the cover is turned, shared by the button, a hand and the start.
  const turn = useMemo(
    () => glide(0, (value) => object.current?.style.setProperty("--a", value.toFixed(4))),
    [],
  );
  const sun = useMemo(
    () => glide(minutes, (value) => object.current && lightBay(object.current, value)),
    [],
  );
  useLayoutEffect(() => {
    if (sun.value() === minutes || reducedMotion()) sun.set(minutes);
    else sun.to(minutes, 1500, undefined, reveal);
  }, [minutes]);
  const swing = (to: boolean, ms = 900) => {
    setOpen(to);
    turn.to(to ? 1 : 0, reducedMotion() ? 0 : ms * Math.max(0.25, Math.abs(Number(to) - turn.value())), undefined, settle);
  };
  useEffect(() => {
    if (!printing || !opens) return;
    const moved = before !== null && !reducedMotion();
    if (moved) sun.set(before);
    if (reducedMotion()) return swing(true);
    const timers = [
      setTimeout(() => {
        setOpen(true);
        turn.to(1, 1250, undefined, reveal);
      }, 420),
      setTimeout(() => moved && sun.to(minutes, 1700, undefined, reveal), 700),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);
  useEffect(() => {
    if (shut || !visit) swing(false);
  }, [shut, !visit]);
  useEffect(() => {
    if (ajar !== undefined && ajar !== open) swing(ajar && opens, 1200);
  }, [ajar]);
  useEffect(
    () => () => {
      turn.stop();
      sun.stop();
    },
    [],
  );

  // A hand can turn the cover itself, and tips the card so the layers and the foil move.
  useEffect(() => {
    const node = object.current!;
    let grip: { x: number; from: number; moved: boolean } | null = null;
    let frame = 0;
    const want = { x: 0, y: 0 };
    const now = { x: 0, y: 0 };
    const step = () => {
      now.x += (want.x - now.x) * 0.16;
      now.y += (want.y - now.y) * 0.16;
      node.style.setProperty("--tx", now.x.toFixed(3));
      node.style.setProperty("--ty", now.y.toFixed(3));
      frame =
        Math.abs(want.x - now.x) + Math.abs(want.y - now.y) > 0.003
          ? requestAnimationFrame(step)
          : 0;
    };
    const tip = (x: number, y: number) => {
      if (reducedMotion()) return;
      [want.x, want.y] = [x, y];
      if (!frame) frame = requestAnimationFrame(step);
    };
    const move = (event: PointerEvent) => {
      const box = node.getBoundingClientRect();
      tip(
        clamp(((event.clientX - box.left) / box.width) * 2 - 1, -1, 1),
        clamp(((event.clientY - box.top) / box.height) * 2 - 1, -1, 1),
      );
      if (!grip) return;
      const far = (grip.x - event.clientX) / (box.width * 0.95);
      if (Math.abs(grip.x - event.clientX) > 6) grip.moved = true;
      if (grip.moved) turn.set(clamp(grip.from + far, 0, 1));
    };
    const down = (event: PointerEvent) => {
      if (event.button || !node.hasAttribute("data-opens")) return;
      grip = { x: event.clientX, from: turn.value(), moved: false };
      node.setPointerCapture(event.pointerId);
    };
    const up = () => {
      if (!grip) return;
      const { moved, from } = grip;
      grip = null;
      swing(moved ? (from > 0.5 ? turn.value() > 0.82 : turn.value() > 0.18) : from < 0.5, 700);
    };
    const drop = () => {
      if (grip) swing(turn.value() > 0.5, 500);
      grip = null;
    };
    const away = () => tip(0, 0);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerdown", down);
    const free = sideways(node);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", drop);
    node.addEventListener("pointerleave", away);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerdown", down);
      free();
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", drop);
      node.removeEventListener("pointerleave", away);
    };
  }, []);

  const hours = visit?.startAt ? interval(visit.startAt, visit.endAt!, zone) : null;
  const [digits, half] = clock(minutes).split(" ");
  return (
    <article
      class="pass"
      data-standing={standing}
      data-open={open || undefined}
      aria-label={
        visit ? (example ? "Example appointment pass" : "Appointment pass") : undefined
      }
    >
      <div class="pass__facts">
        {visit && at ? (
          <>
            {example ? (
              <p class="pass__standing">An example</p>
            ) : (
              <p class="pass__standing" data-of={standing}>
                {STANDING[standing]}
              </p>
            )}
            <p class="sign pass__day">
              {dayName(at.date)} {dayNumber(at.date)} {monthName(at.date)}
              <span class="reader"> {year(at.date)}</span>
            </p>
            <p class="sign pass__time">{hours ?? "Time not recorded"}</p>
            <dl class="pass__who">
              <div>
                <dt>With</dt>
                <dd>{doctor?.fullName ?? visit.specialist}</dd>
              </div>
              <div>
                <dt>For</dt>
                <dd>{visit.specialist}</dd>
              </div>
              {doctor && (
                <div>
                  <dt>At</dt>
                  <dd>{doctor.location}</dd>
                </div>
              )}
              <div>
                <dt>Shown in</dt>
                <dd>{zoneName(zone, visit.startAt)}</dd>
              </div>
            </dl>
          </>
        ) : (
          children
        )}
      </div>
      <div class="pass__stand">
        <div class="pass__object" ref={object} data-opens={opens || undefined} aria-hidden="true">
          <div class="pass__leaf">
            <Bay date={at?.date ?? null} length={length} />
            <svg class="pass__drop" viewBox="0 0 300 420">
              <path d={`M-40-40H340V460H-40Z${ARCH}`} fill-rule="evenodd" />
            </svg>
            <i class="pass__crease" />
            {at && (
              <p class="pass__inner sign">
                <span>
                  {digits} <small>{half}</small>
                </span>
                <span>
                  {dayName(at.date)} {dayNumber(at.date)} {monthName(at.date)}
                </span>
              </p>
            )}
          </div>
          <div class="pass__cover">
            <div class="pass__front">
              <i class="pass__plaster" />
              <svg class="pass__lip" viewBox="0 0 300 420">
                <path d={ARCH} />
                <path d="M40 294V170A110 110 0 0 1 260 170V294" />
              </svg>
              <i class="pass__foil" />
              <div class="pass__shutters">
                <i />
                <i />
              </div>
              {at ? (
                <p class="pass__lock sign">
                  <span>
                    {dayName(at.date)} {dayNumber(at.date)} {monthName(at.date)}
                  </span>
                  <span class="pass__big">
                    {digits} <small>{half}</small>
                  </span>
                </p>
              ) : (
                <p class="pass__lock sign">
                  <Mark />
                </p>
              )}
              {shut && <b class="pass__shut">Cancelled</b>}
            </div>
            <div class="pass__inside">
              <p class="sign">How to read your window</p>
              <ul>
                <li>The {sunAt(minutes).moon ? "moon is up" : "sun stands"} at {clock(minutes)}</li>
                <li>{gullWords(length)}</li>
                {at && <li>The boat crosses with the week, and is at {dayName(at.date)}</li>}
              </ul>
              <Mark />
            </div>
          </div>
        </div>
        {opens && (
          <button
            class="link pass__turn"
            type="button"
            aria-expanded={open}
            onClick={() => swing(!open, 1100)}
          >
            {open ? "Close the window" : "Open the window"}
          </button>
        )}
        {opens && (
          <p class="reader" role="status">
            {open
              ? `The picture shows the bay at ${clock(minutes)}. ${gullWords(length)}.`
              : ""}
          </p>
        )}
      </div>
    </article>
  );
}

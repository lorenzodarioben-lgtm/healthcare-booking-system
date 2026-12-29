import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { DayOffer } from "../lib/openings.ts";
import { clamp, reducedMotion, sideways } from "../lib/motion.ts";
import { clock, dayName, dayNumber, dayShort, longDate, monthName } from "../lib/time.ts";
import { Door } from "../ui/atoms.tsx";
import { dayAt, shoreline, surface, wave } from "./water.ts";

const W = 1120;
const TOP = 58;
const FLOOR = 176;
const DEEP = FLOOR + 14;

/**
 * The fortnight as a tide. High water is a day with many open times. The sun on it can be
 * picked up and carried along, or the water pointed at anywhere, and it keeps the day it
 * is left on. Every day below is still a real link, and the words say what the drawing shows.
 */
export function Tide({ days, today }: { days: DayOffer[] | null; today: string }) {
  const [kept, setKept] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [touched, setTouched] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const ball = useRef<HTMLDivElement>(null);
  const list = useMemo(() => days?.slice(0, 14) ?? [], [days]);
  const counts = useMemo(() => list.map((day) => day.times.length), [list]);
  const points = useMemo(() => {
    const most = Math.max(1, ...counts);
    return shoreline(
      counts.length
        ? counts.map((count) => FLOOR - (count / most) * (FLOOR - TOP))
        : Array.from({ length: 14 }, () => FLOOR),
      W,
    );
  }, [counts]);
  const at = Math.max(
    list.findIndex((day) => day.date === kept && day.times.length),
    kept ? -1 : counts.indexOf(Math.max(1, ...counts)),
  );
  const day = list[at];
  const line = wave(points);

  // The ball has one place along the water and is always on the surface there.
  const place = useRef({ now: 0.5, to: 0.5, speed: 0, frame: 0, last: 0, set: false });
  const grip = useRef<number | null>(null);
  const float = () => {
    const [node, sea] = [ball.current, box.current];
    if (!node || !sea) return;
    const { now, speed } = place.current;
    const x = now * sea.clientWidth;
    const y = (surface(points, now * W) / DEEP) * sea.clientHeight;
    node.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
    node.style.setProperty("--roll", `${clamp(speed * 10, -6, 6).toFixed(1)}deg`);
    // Near a shore its words lean back over the water instead of off the page.
    const half = 84;
    node.style.setProperty("--back", `${(clamp(x, half, sea.clientWidth - half) - x).toFixed(1)}px`);
  };
  const go = (to: number) => {
    const p = place.current;
    p.to = clamp(to, 0.012, 0.988);
    if (reducedMotion() || !p.set) {
      Object.assign(p, { now: p.to, speed: 0, set: true });
      return float();
    }
    if (p.frame) return;
    p.last = performance.now();
    const step = (now: number) => {
      for (let left = Math.min(0.05, (now - p.last) / 1000); left > 0; left -= 0.008) {
        const dt = Math.min(0.008, left);
        // It sets off the moment the hand does and never overshoots. Held, it is in the hand.
        const pull = grip.current === null ? 15 : 26;
        p.speed += ((p.to - p.now) * pull * pull - 2 * pull * p.speed) * dt;
        p.now += p.speed * dt;
      }
      p.last = now;
      const still = Math.abs(p.to - p.now) + Math.abs(p.speed) * 0.05 < 0.0002;
      if (still) Object.assign(p, { now: p.to, speed: 0 });
      float();
      p.frame = still ? 0 : requestAnimationFrame(step);
    };
    p.frame = requestAnimationFrame(step);
  };
  const paint = useRef(float);
  paint.current = float;
  useLayoutEffect(() => {
    const size = new ResizeObserver(() => paint.current());
    size.observe(box.current!);
    return () => {
      size.disconnect();
      cancelAnimationFrame(place.current.frame);
      place.current.frame = 0;
    };
  }, []);
  const rest = at < 0 ? 0.5 : (at + 0.5) / counts.length;
  const over = useRef(false);
  useLayoutEffect(() => {
    if (at >= 0 && grip.current === null && !over.current) go(rest);
    else float();
  }, [rest, points]);

  const choose = (share: number) => {
    const next = list[dayAt(share, counts)];
    if (next) setKept(next.date);
  };
  /** Where a pointer is along the water, whichever part of the drawing it is on. */
  const along = (event: PointerEvent) => {
    const edge = box.current!.getBoundingClientRect();
    return clamp((event.clientX - edge.left) / edge.width);
  };
  const settle = () => {
    grip.current = null;
    over.current = false;
    setHeld(false);
    go(rest);
  };
  useEffect(() => sideways(box.current!), []);
  useEffect(() => {
    if (!held) return;
    // A hand that wanders off the water still has hold of it.
    const move = (event: PointerEvent) => {
      if (event.pointerId !== grip.current) return;
      go(along(event));
      choose(along(event));
    };
    const drop = (event: PointerEvent) => event.pointerId === grip.current && settle();
    addEventListener("pointermove", move);
    addEventListener("pointerup", drop);
    addEventListener("pointercancel", drop);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", drop);
      removeEventListener("pointercancel", drop);
    };
  }, [held, rest]);

  const step = (event: KeyboardEvent) => {
    const open = counts.flatMap((count, k) => (count ? [k] : []));
    const here = open.indexOf(at);
    const next =
      event.key === "ArrowRight" || event.key === "ArrowUp"
        ? open[here + 1]
        : event.key === "ArrowLeft" || event.key === "ArrowDown"
          ? open[here - 1]
          : event.key === "Home"
            ? open[0]
            : event.key === "End"
              ? open.at(-1)
              : -1;
    if (next === -1) return;
    event.preventDefault();
    if (next === undefined) return;
    setTouched(true);
    setKept(list[next].date);
  };

  const named = day && `${dayName(day.date)} ${dayNumber(day.date)} ${monthName(day.date)}`;
  const many = day && `${day.times.length} open ${day.times.length === 1 ? "time" : "times"}`;
  return (
    <div class="tide" data-ready={list.length ? "" : undefined} data-held={held || undefined}>
      <div
        class="tide__sea"
        ref={box}
        onPointerMove={(event) => {
          if (event.pointerType !== "mouse" || held || !list.length) return;
          over.current = true;
          go(along(event));
          choose(along(event));
        }}
        onPointerLeave={() => !held && settle()}
        onPointerDown={(event) => {
          if (event.button || !list.length) return;
          event.preventDefault();
          grip.current = event.pointerId;
          setTouched(true);
          setHeld(true);
          go(along(event));
          choose(along(event));
          ball.current?.focus({ preventScroll: true });
        }}
      >
        <svg viewBox={`0 0 ${W} ${DEEP}`} preserveAspectRatio="none" aria-hidden="true">
          <path class="tide__deep" d={`${line}V${DEEP}H0Z`} />
          <path class="tide__line" d={line} />
        </svg>
        <div
          class="tide__float"
          ref={ball}
          role="slider"
          tabIndex={day ? 0 : -1}
          hidden={!day}
          data-new={!touched || undefined}
          aria-label="Day"
          aria-valuemin={1}
          aria-valuemax={Math.max(1, list.length)}
          aria-valuenow={at + 1}
          aria-valuetext={day ? `${named}, ${many}` : undefined}
          onKeyDown={step}
        >
          <i class="tide__ball" />
          {day && (
            <span class="tide__tag" aria-hidden="true">
              <b class="sign">
                {dayShort(day.date)} {dayNumber(day.date)}
              </b>
              {many}
            </span>
          )}
        </div>
      </div>
      <ol>
        {list.map((item, k) => {
          const count = item.times.length;
          const label = (
            <>
              <span aria-hidden="true">{dayShort(item.date).slice(0, 1)}</span>
              <b aria-hidden="true">{dayNumber(item.date)}</b>
              <span class="reader">
                {longDate(item.date)}, {count ? `${count} open times` : "nothing open"}
              </span>
            </>
          );
          return (
            <li
              key={item.date}
              data-today={item.date === today || undefined}
              data-on={k === at || undefined}
            >
              {count ? (
                <a
                  href={`/book?date=${item.date}`}
                  onPointerEnter={(event) => event.pointerType === "mouse" && setKept(item.date)}
                  onFocus={() => setKept(item.date)}
                >
                  {label}
                </a>
              ) : (
                <span class="tide__dry">{label}</span>
              )}
            </li>
          );
        })}
      </ol>
      <div class="tide__say">
        <p>
          {day ? (
            <>
              <b>{named}</b> has {many}, the first at {clock(day.times[0].minutes)}.
            </>
          ) : days ? (
            "Nothing is open in the next two weeks. Later weeks are in the calendar."
          ) : (
            "Reading the fortnight"
          )}
        </p>
        {day && (
          <a class="act" href={`/book?date=${day.date}`}>
            <span>See {dayName(day.date)}’s times</span>
            <Door />
          </a>
        )}
      </div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { clamp, reducedMotion, sideways } from "../lib/motion.ts";
import { lean } from "../room/lean.ts";
import { LIGHTS, NAMES, light, useLight } from "../room/light.ts";

const LAST = LIGHTS.length - 1;
/** How much of the line is left open on either side of the middle of the sun, in pixels. */
const GAP = 17;
/** Marks between two names. */
const MARKS = 14;
/** The sun's own colour at each light; the last is the moon's. */
const INKS = [
  [243, 193, 47],
  [250, 206, 74],
  [247, 142, 78],
  [250, 244, 222],
];

/**
 * The day as a rule drawn along the foot of the wall, morning at the left and moonlight at the
 * right, and a small sun to slide along it. Wherever it stands, that is the light in the room;
 * between two names the room is lit by both. Let go and it settles on the nearest. Like the sun
 * in the headline it is a mood, and never picks a time.
 */
export function Dial() {
  const now = useLight();
  const box = useRef<HTMLDivElement>(null);
  const rule = useRef<HTMLDivElement>(null);
  /** Measured when it changes, so that nothing is measured while the sun moves. */
  const size = useRef({ left: 0, width: 0 });
  const place = useRef({
    now: LIGHTS.indexOf(light.now),
    to: LIGHTS.indexOf(light.now),
    speed: 0,
    frame: 0,
    last: 0,
    /** This is what is moving the light, rather than following it. */
    leads: false,
    grip: null as number | null,
    /** How far from the middle of the sun the hand took hold of it. */
    off: 0,
  });

  const draw = () => {
    const { width } = size.current;
    if (!rule.current || !width) return;
    const { now: at } = place.current;
    const x = (at / LAST) * width;
    const [before, after, sun, ...marks] = rule.current.children as unknown as HTMLElement[];
    // The line opens to let the sun through, rather than running behind it.
    before.style.transform = `scaleX(${Math.max(0, (x - GAP) / width).toFixed(5)})`;
    after.style.transform = `scaleX(${Math.max(0, 1 - (x + GAP) / width).toFixed(5)})`;
    sun.style.transform = `translateX(${x.toFixed(2)}px)`;
    const low = Math.min(LAST - 1, Math.floor(at));
    const ink = INKS[low].map((v, k) => Math.round(v + (INKS[low + 1][k] - v) * (at - low)));
    sun.style.setProperty("--disc", `rgb(${ink.join()})`);
    // The disc wanes as evening goes: a second one slides across it and leaves a crescent.
    sun.style.setProperty("--wane", clamp((at - 2.2) / 0.8, 0, 1).toFixed(3));
    marks.forEach((mark, k) => {
      const away = Math.abs((k / (LAST * MARKS)) * width - x);
      // The nearest marks stand a little taller, so it is felt to pass over them.
      const near = Math.max(0, 1 - away / 90);
      mark.style.transform = `scaleY(${(1 + near * near * 0.9).toFixed(3)})`;
      mark.style.visibility = away < GAP ? "hidden" : "";
    });
  };

  /** The hand's own light: the nearest, with a little give so it never flickers between two. */
  const tell = (at: number) => {
    light.slide(at);
    if (Math.abs(at - LIGHTS.indexOf(light.now)) > 0.54) light.set(LIGHTS[Math.round(at)]);
  };
  const go = (to: number) => {
    const p = place.current;
    p.to = clamp(to, 0, LAST);
    const arrive = () => {
      Object.assign(p, { now: p.to, speed: 0, frame: 0 });
      draw();
      if (!p.leads) return;
      tell(p.now);
      if (p.grip !== null) return;
      p.leads = false;
      light.set(LIGHTS[Math.round(p.to)]);
      light.slide(null);
    };
    if (reducedMotion()) {
      cancelAnimationFrame(p.frame);
      return arrive();
    }
    if (p.frame) return;
    p.last = performance.now();
    const step = (time: number) => {
      // Close behind the hand while it is held, and in no hurry once it is let go.
      const pull = p.grip === null ? 6.5 : 22;
      for (let left = clamp((time - p.last) / 1000, 0, 0.05); left > 0; left -= 0.008) {
        const dt = Math.min(0.008, left);
        p.speed += ((p.to - p.now) * pull * pull - 2 * pull * p.speed) * dt;
        p.now = clamp(p.now + p.speed * dt, 0, LAST);
      }
      p.last = time;
      if (Math.abs(p.to - p.now) + Math.abs(p.speed) * 0.1 < 0.003) return arrive();
      draw();
      if (p.leads) tell(p.now);
      p.frame = requestAnimationFrame(step);
    };
    p.frame = requestAnimationFrame(step);
  };
  const lead = (to: number) => {
    place.current.leads = true;
    go(to);
  };

  useLayoutEffect(() => {
    const measure = () => {
      size.current = { left: rule.current!.offsetLeft, width: rule.current!.clientWidth };
      draw();
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(rule.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => sideways(box.current!), []);
  // Whatever else changes the light, the sun goes with it.
  useEffect(
    () => light.watch((next) => place.current.leads || go(LIGHTS.indexOf(next))),
    [],
  );
  useEffect(
    () => () => {
      cancelAnimationFrame(place.current.frame);
      if (place.current.grip !== null) lean.hold(false);
      light.slide(null);
    },
    [],
  );

  const along = (event: PointerEvent) => {
    const { left, width } = size.current;
    const x = event.clientX - box.current!.getBoundingClientRect().left - place.current.off;
    return clamp(((x - left) / width) * LAST, 0, LAST);
  };
  const drop = (event: PointerEvent) => {
    const p = place.current;
    if (p.grip !== event.pointerId) return;
    p.grip = null;
    delete box.current!.dataset.held;
    lean.hold(false);
    lead(Math.round(event.type === "pointerup" ? along(event) : p.to));
  };
  return (
    <div
      class="dial"
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label="Light in the room"
      aria-valuemin={1}
      aria-valuemax={LIGHTS.length}
      aria-valuenow={LIGHTS.indexOf(now) + 1}
      aria-valuetext={NAMES[now]}
      onPointerEnter={() => {
        // The lights on either side start on their way before they are asked for.
        const at = LIGHTS.indexOf(light.now);
        [at + 1, at - 1].forEach((k) => LIGHTS[k] && light.expect(LIGHTS[k]));
      }}
      onPointerDown={(event) => {
        const p = place.current;
        if (event.button || p.grip !== null) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        p.grip = event.pointerId;
        p.off = 0;
        // Taken by its edge, the sun doesn't jump to put its middle under the hand.
        const off = ((along(event) - p.now) / LAST) * size.current.width;
        if (Math.abs(off) <= 24) p.off = off;
        event.currentTarget.dataset.held = "";
        lean.hold(true);
        LIGHTS.forEach((one) => light.expect(one));
        lead(along(event));
      }}
      onPointerMove={(event) =>
        place.current.grip === event.pointerId && lead(along(event))
      }
      onPointerUp={drop}
      onPointerCancel={drop}
      onLostPointerCapture={drop}
      onKeyDown={(event) => {
        const p = place.current;
        const from = Math.round(p.leads ? p.to : LIGHTS.indexOf(light.now));
        const to = {
          ArrowRight: from + 1,
          ArrowUp: from + 1,
          ArrowLeft: from - 1,
          ArrowDown: from - 1,
          Home: 0,
          End: LAST,
        }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        lead(clamp(to, 0, LAST));
      }}
    >
      <div class="dial__rule" ref={rule} aria-hidden="true">
        <i class="dial__line" />
        <i class="dial__line" />
        <i class="dial__sun">
          <i />
        </i>
        {Array.from({ length: LAST * MARKS + 1 }, (_, k) => (
          <i
            key={k}
            class="dial__mark"
            data-name={k % MARKS === 0 || undefined}
            style={{ left: `${(k / (LAST * MARKS)) * 100}%` }}
          />
        ))}
      </div>
      <div class="dial__names sign" aria-hidden="true">
        {LIGHTS.map((name) => (
          <span key={name} data-on={name === now || undefined}>
            {NAMES[name]}
          </span>
        ))}
      </div>
    </div>
  );
}

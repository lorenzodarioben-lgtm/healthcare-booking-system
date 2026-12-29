import { useSyncExternalStore } from "preact/compat";

const query = matchMedia("(prefers-reduced-motion: reduce)");
export const reducedMotion = () => query.matches;
export const useReducedMotion = () =>
  useSyncExternalStore(
    (listener) => {
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
    () => query.matches,
  );

const narrow = matchMedia(
  "(max-width: 1000px) and (orientation: portrait), (max-width: 479px)",
);
export const isNarrow = () => narrow.matches;
export const useNarrow = () =>
  useSyncExternalStore(
    (listener) => {
      narrow.addEventListener("change", listener);
      return () => narrow.removeEventListener("change", listener);
    },
    () => narrow.matches,
  );

/** The house curve, cubic-bezier(.19,.83,.24,1), solved for one value of time. */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, t: number) =>
    ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let low = 0;
    let high = 1;
    let t = x;
    for (let step = 0; step < 22; step += 1) {
      const shown = at(x1, x2, t);
      if (Math.abs(shown - x) < 1e-5) break;
      if (shown < x) low = t;
      else high = t;
      t = (low + high) / 2;
    }
    return at(y1, y2, t);
  };
}
export const settle = bezier(0.19, 0.83, 0.24, 1);
export const reveal = bezier(0.65, 0, 0.14, 1);
export const clamp = (value: number, low = 0, high = 1) =>
  Math.min(high, Math.max(low, value));
/** Progress of one cue inside a longer score, both in milliseconds. */
export const cue = (now: number, from: number, to: number) =>
  clamp((now - from) / (to - from));

/**
 * A single number that travels to a target and can be redirected at any moment. It
 * always arrives, even in a hidden tab where animation frames stop.
 */
export function glide(
  initial: number,
  paint: (value: number, moving: boolean) => void,
) {
  let value = initial;
  let target = initial;
  let frame = 0;
  let guard: ReturnType<typeof setTimeout> | undefined;
  let done: (() => void) | undefined;
  const finish = () => {
    cancelAnimationFrame(frame);
    clearTimeout(guard);
    frame = 0;
    value = target;
    paint(value, false);
    const call = done;
    done = undefined;
    call?.();
  };
  return {
    value: () => value,
    to(
      next: number,
      ms: number,
      arrived?: () => void,
      curve: (x: number) => number = (x) => x,
    ) {
      cancelAnimationFrame(frame);
      clearTimeout(guard);
      done = arrived;
      target = next;
      const from = value;
      if (ms <= 0 || from === next || document.hidden) return finish();
      const began = performance.now();
      const step = (now: number) => {
        const x = clamp((now - began) / ms);
        if (x >= 1) return finish();
        value = from + (next - from) * curve(x);
        paint(value, true);
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
      guard = setTimeout(finish, ms + 250);
    },
    set(next: number) {
      target = next;
      finish();
    },
    stop() {
      cancelAnimationFrame(frame);
      clearTimeout(guard);
      done = undefined;
    },
  };
}

/**
 * A finger that sets off sideways across `node` is carrying something, and the browser is told
 * so. Otherwise it takes a quick one for a flick of the page, and swallows the next tap while
 * it waits for that to run down. One that sets off up or down still scrolls.
 */
export function sideways(node: HTMLElement) {
  let from: Touch | null = null;
  let carrying = false;
  const start = (event: TouchEvent) => {
    from = event.touches.length === 1 ? event.touches[0] : null;
    carrying = false;
  };
  const move = (event: TouchEvent) => {
    if (!from) return;
    const { clientX, clientY } = event.touches[0];
    carrying ||= Math.abs(clientX - from.clientX) > Math.abs(clientY - from.clientY);
    if (carrying && event.cancelable) event.preventDefault();
  };
  node.addEventListener("touchstart", start, { passive: true });
  node.addEventListener("touchmove", move, { passive: false });
  return () => {
    node.removeEventListener("touchstart", start);
    node.removeEventListener("touchmove", move);
  };
}

/** The same time, from where it was pressed to where it is read next. */
let carried: { left: number; top: number; height: number; at: number } | null =
  null;
export const carry = {
  take(from: Element | null) {
    const box = from?.getBoundingClientRect();
    carried =
      box && box.bottom > 0 && box.top < innerHeight
        ? {
            left: box.left,
            top: box.top,
            height: box.height,
            at: performance.now(),
          }
        : null;
  },
  land(to: HTMLElement | null) {
    const from = carried;
    carried = null;
    if (!from || !to || reducedMotion() || performance.now() - from.at > 400)
      return;
    const box = to.getBoundingClientRect();
    to.style.transformOrigin = "0 0";
    to.animate(
      [
        {
          transform: `translate(${from.left - box.left}px, ${from.top - box.top}px) scale(${(from.height * 0.6) / box.height})`,
        },
        { transform: "none" },
      ],
      { duration: 280, easing: "cubic-bezier(0.19, 0.83, 0.24, 1)" },
    );
  },
};

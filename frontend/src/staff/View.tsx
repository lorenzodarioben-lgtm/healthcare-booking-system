// The desk from the staff side: the bay, the blue wall and the vessel, each photographed
// whole. They slide past one another as the pointer moves. No graphics card is asked for.
import { useEffect, useRef } from "preact/hooks";
import { clamp, useReducedMotion } from "../lib/motion.ts";
import { still } from "../room/stills.ts";

/** How far each one travels, as a share of the picture. The wall by the desk hardly moves. */
const LAYERS = [
  ["desk-far", 1.9],
  ["desk-wall", 0.7],
  ["desk-near", -1.5],
] as const;

export function View() {
  const box = useRef<HTMLDivElement>(null);
  const calm = useReducedMotion();
  useEffect(() => {
    if (calm) return;
    const layers = [...box.current!.querySelectorAll<HTMLElement>("picture")];
    let [x, y, tx, ty, last, frame] = [0, 0, 0, 0, 0, 0];
    const tick = (now: number) => {
      const ease = 1 - Math.exp(-Math.min(60, now - last) / 140);
      last = now;
      x += (tx - x) * ease;
      y += (ty - y) * ease;
      layers.forEach((layer, k) => {
        const by = LAYERS[k][1];
        layer.style.transform = `translate(${(x * by).toFixed(3)}%, ${(y * by * 0.5).toFixed(3)}%)`;
      });
      frame = Math.abs(tx - x) + Math.abs(ty - y) > 0.002 ? requestAnimationFrame(tick) : 0;
    };
    const go = (nextX: number, nextY: number) => {
      [tx, ty] = [clamp(nextX, -1, 1), clamp(nextY, -1, 1)];
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const move = (event: PointerEvent) =>
      go((event.clientX / innerWidth) * 2 - 1, (event.clientY / innerHeight) * 2 - 1);
    const rest = () => go(0, 0);
    addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", rest);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", rest);
    };
  }, [calm]);
  return (
    <div class="entrance__view" ref={box} aria-hidden="true">
      {LAYERS.map(([name]) => (
        <picture key={name}>
          <source type="image/avif" srcset={still(name, "avif")} />
          <img src={still(name)} alt="" width="1100" height="1375" />
        </picture>
      ))}
    </div>
  );
}

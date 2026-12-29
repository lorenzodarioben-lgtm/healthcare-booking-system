// The room answers. Four things in it can be pointed at, and the wall writes what each one
// has to do with a visit. They stand where the live camera sees them.
import { useLayoutEffect, useRef } from "preact/hooks";
import { sight } from "../room/lean.ts";
import { EYE, poseAt } from "../room/survey.ts";

export type Thing = "chair" | "table" | "branch" | "bay";
/** A point on each, in the room's own metres, and how wide a hand may miss by. */
const PLACES: Record<Thing, { at: [number, number, number]; wide: number; tall: number; name: string }> = {
  bay: { at: [8.4, 60, -1.1], wide: 0.3, tall: 0.26, name: "The bay" },
  branch: { at: [1.12, 3.05, 2.12], wide: 0.5, tall: 0.32, name: "The branches" },
  chair: { at: [1.03, 7.42, 0.62], wide: 0.42, tall: 0.42, name: "The chair" },
  table: { at: [1.88, 7.2, 0.52], wide: 0.24, tall: 0.24, name: "The table" },
};
export const THINGS = Object.keys(PLACES) as Thing[];

export function Asks({
  asked,
  onAsk,
}: {
  asked: Thing | null;
  onAsk: (thing: Thing | null, how: "point" | "press") => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current!;
    let [width, height] = [0, 0];
    const buttons = [...node.children] as HTMLElement[];
    const measure = () => {
      [width, height] = [node.clientWidth, node.clientHeight];
      const size = poseAt(width, height, 0, { x: 0, z: 0 }).focal / 4.2;
      for (const button of buttons) {
        const { wide, tall } = PLACES[button.dataset.thing as Thing];
        button.style.width = `${Math.max(44, wide * size)}px`;
        button.style.height = `${Math.max(44, tall * size)}px`;
      }
      put();
    };
    // Follows the eye every frame, so it only ever moves things and never measures them.
    const put = () => {
      const [ex, , ez] = sight.eye;
      const pose = poseAt(width, height, 0, { x: ex - EYE[0], z: ez - EYE[2] });
      for (const button of buttons) {
        const { at } = PLACES[button.dataset.thing as Thing];
        const near = pose.focal / (at[1] - pose.eye[1]);
        const x = pose.x + (at[0] - pose.eye[0]) * near;
        const y = pose.y - (at[2] - pose.eye[2]) * near;
        button.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      }
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(node);
    const off = sight.watch(put);
    return () => {
      size.disconnect();
      off();
    };
  }, []);
  // Before the answer is painted, so an Escape pressed the moment it shows is never missed.
  useLayoutEffect(() => {
    if (!asked) return;
    const leave = (event: KeyboardEvent) => event.key === "Escape" && onAsk(null, "press");
    addEventListener("keydown", leave);
    return () => removeEventListener("keydown", leave);
  }, [asked]);
  return (
    <div class="asks" ref={box} role="group" aria-label="Things in the room" data-look>
      {THINGS.map((thing) => (
        <button
          key={thing}
          type="button"
          class="ask"
          data-thing={thing}
          aria-pressed={asked === thing}
          aria-controls="hero-say"
          onPointerEnter={(event) => event.pointerType === "mouse" && onAsk(thing, "point")}
          onPointerLeave={(event) => event.pointerType === "mouse" && onAsk(null, "point")}
          onClick={() => onAsk(thing, "press")}
        >
          <span class="reader">{PLACES[thing].name}</span>
        </button>
      ))}
    </div>
  );
}

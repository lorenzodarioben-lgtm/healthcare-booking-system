// Where the visitor leans. The page reports it; the room does the moving.
import { clamp } from "../lib/motion.ts";

export interface Look {
  x: number;
  y: number;
}
let now: Look = { x: 0, y: 0 };
let held = false;
type Watcher = (look: Look) => void;
const watchers = new Set<Watcher>();
export const lean = {
  get now() {
    return now;
  },
  /** Both from -1 to 1: left to right, top to bottom. */
  to(x: number, y: number) {
    if (held) return;
    now = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
    watchers.forEach((watcher) => watcher(now));
  },
  /** Back to the place the room was composed for. */
  rest() {
    lean.to(0, 0);
  },
  /** Something else has the visitor's attention: stay exactly here. */
  hold(on: boolean) {
    held = on;
  },
  watch(watcher: Watcher) {
    watchers.add(watcher);
    return () => void watchers.delete(watcher);
  },
};

/** Where the live camera really is, for anything on the page that points into the room. */
type Eye = readonly [number, number, number];
let eye: Eye = [0, 0, 1.55];
const lookers = new Set<() => void>();
export const sight = {
  get eye() {
    return eye;
  },
  at(next: Eye) {
    eye = next;
    lookers.forEach((looker) => looker());
  },
  watch(looker: () => void) {
    lookers.add(looker);
    return () => void lookers.delete(looker);
  },
};

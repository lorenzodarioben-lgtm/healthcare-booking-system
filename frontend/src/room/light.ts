// Four lights the room was photographed in. A mood, chosen by hand. It never picks,
// moves or suggests an appointment.
import { useSyncExternalStore } from "preact/compat";

export const LIGHTS = ["early", "noon", "dusk", "night"] as const;
export type Light = (typeof LIGHTS)[number];
export const NAMES: Record<Light, string> = {
  early: "First light",
  noon: "Midday",
  dusk: "Evening",
  night: "Moonlight",
};
/** Whether words on the wall are written dark or pale. */
export const PALE: Record<Light, boolean> = {
  early: false,
  noon: false,
  dusk: true,
  night: true,
};
export const isLight = (value: unknown): value is Light =>
  LIGHTS.includes(value as Light);

const KEY = "harbour.light";
const read = (): Light => {
  const asked = new URLSearchParams(location.search).get("light");
  if (isLight(asked)) return asked;
  try {
    const kept = sessionStorage.getItem(KEY);
    if (isLight(kept)) return kept;
  } catch {
    /* Private browsing may refuse. */
  }
  return "early";
};
type Watcher = (light: Light) => void;
const watchers = new Set<Watcher>();
const hopeful = new Set<Watcher>();
const sliders = new Set<() => void>();
let now: Light | null = null;
let between: number | null = null;
export const light = {
  get now(): Light {
    return (now ??= read());
  },
  set(next: Light): void {
    if (next === light.now) return;
    now = next;
    try {
      sessionStorage.setItem(KEY, next);
    } catch {
      /* The room still changes; it is only not remembered. */
    }
    watchers.forEach((watcher) => watcher(next));
  },
  after(from?: Light): Light {
    return LIGHTS[(LIGHTS.indexOf(from ?? light.now) + 1) % LIGHTS.length];
  },
  /** Where a hand is holding the day, from 0 (first light) to 3 (moonlight). Null when let go. */
  get at(): number | null {
    return between;
  },
  slide(at: number | null): void {
    if (at === between) return;
    between = at;
    sliders.forEach((watcher) => watcher());
  },
  onSlide(watcher: () => void): () => void {
    sliders.add(watcher);
    return () => void sliders.delete(watcher);
  },
  /** Someone is reaching for this light, so it can start on its way. */
  expect(next: Light): void {
    hopeful.forEach((watcher) => watcher(next));
  },
  onExpect(watcher: Watcher): () => void {
    hopeful.add(watcher);
    return () => void hopeful.delete(watcher);
  },
  watch(watcher: Watcher): () => void {
    watchers.add(watcher);
    return () => void watchers.delete(watcher);
  },
};

export const useLight = () =>
  useSyncExternalStore(
    (listener) => light.watch(listener),
    () => light.now,
  );

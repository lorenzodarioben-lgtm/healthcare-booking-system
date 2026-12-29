// The little bay inside every pass, worked out from the visit itself. Nothing in it is
// chance: the sun stands at the hour, there is a gull for every quarter hour, and the
// boat crosses from left to right through the week.
import { clamp } from "../lib/motion.ts";
import { weekday } from "../lib/time.ts";

type Tone = [number, number, number];
const hex = (text: string): Tone =>
  [1, 3, 5].map((at) => parseInt(text.slice(at, at + 2), 16)) as Tone;
const INKS = [
  "high",
  "low",
  "far",
  "hill",
  "shine",
  "deep",
  "sand",
  "leaf",
  "sun",
] as const;
export type Ink = (typeof INKS)[number];
export type Inks = Record<Ink, string>;
const HOURS: [number, string[]][] = [
  [420, ["#bcd6da", "#f8dcb8", "#a9b9bd", "#7e999f", "#f1dcbb", "#4f838c", "#efe2c8", "#274541", "#f0a83a"]],
  [600, ["#9fcbd6", "#eaf1e8", "#a3bfc6", "#7199a3", "#cfe5e0", "#2c7f8c", "#f1e6cc", "#24504a", "#f5c93f"]],
  [780, ["#6db7d0", "#ddf0f1", "#93b9c4", "#5c8f9d", "#a5d7dc", "#17697f", "#f4e9cf", "#1f4f48", "#ffe27a"]],
  [990, ["#a5cdd3", "#fbdfae", "#a7b0ab", "#6f8b8d", "#f6d9a0", "#35747f", "#f0dcb4", "#2a4742", "#f39a2e"]],
  [1140, ["#6f6a92", "#f4a27c", "#9b7f92", "#5f5a78", "#f0a485", "#3a4569", "#d9b5a0", "#26304a", "#ee5a36"]],
  [1290, ["#0f2538", "#33546c", "#2b475c", "#1c3448", "#7f9fae", "#0a1c2b", "#50697a", "#07141f", "#f3ecd2"]],
];
export function inksAt(minutes: number): Inks {
  const at = clamp(minutes, HOURS[0][0], HOURS.at(-1)![0]);
  const next = Math.max(1, HOURS.findIndex(([hour]) => hour >= at));
  const [[from, a], [to, b]] = [HOURS[next - 1], HOURS[next]];
  const t = (at - from) / (to - from);
  return Object.fromEntries(
    INKS.map((ink, k) => {
      const [x, y] = [hex(a[k]), hex(b[k])];
      return [ink, `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(" ")})`];
    }),
  ) as Inks;
}

export const HORIZON = 246;
/** Sunrise at seven on the left, sunset at seven on the right, highest at one. */
export function sunAt(minutes: number) {
  const day = clamp((minutes - 400) / 760, 0, 1);
  const night = minutes > 1170;
  return night
    ? { x: 196, y: 104, moon: true }
    : {
        x: 62 + 176 * day,
        y: HORIZON - 8 - Math.sin(Math.PI * day) * 138,
        moon: false,
      };
}
/** Monday near the left shore, Sunday near the right. */
export const boatAt = (date: string) => 58 + ((weekday(date) + 6) % 7) * 27;

/** A gull for each quarter of an hour, always in the same loose skein. */
export const gullsFor = (minutes: number) =>
  Array.from({ length: clamp(Math.round(minutes / 15), 1, 8) }, (_, k) => ({
    x: 92 + k * 17 - (k % 3) * 5,
    y: 138 - ((k * 37) % 46) * 0.7 + (k % 2) * 9,
    size: 5.4 + ((k * 13) % 5) * 0.55,
  }));

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight"];
export const gullWords = (minutes: number) => {
  const count = clamp(Math.round(minutes / 15), 1, 8);
  const said = WORDS[count];
  return `${said[0].toUpperCase()}${said.slice(1)} ${count === 1 ? "gull" : "gulls"} for ${minutes} minutes`;
};

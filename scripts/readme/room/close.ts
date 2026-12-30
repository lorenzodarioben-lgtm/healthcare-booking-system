// The last picture: the same set by moonlight, seen from the far side.
import { EYE } from "../../../frontend/src/room/survey.ts";
import { expose, light, type View } from "./backstage.ts";

const query = new URLSearchParams(location.search);
const dark = query.get("theme") !== "light";
const num = (name: string, or: number) => Number(query.get(name) ?? or);
await light("night");
const K = devicePixelRatio;
const PAGE = dark ? [13, 17, 23] : [255, 255, 255];
const [yaw, pitch, R] = [num("yaw", -1.15), num("pitch", 0.24), num("r", 27)];
const at = [num("x", 3.2), num("y", 9.4), num("z", 1.9)];
const [c, s, k, n] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
const SPOTS = Array.from({ length: 16 }, (_, i) => [((i * 5) % 16) / 16 - 0.47, i / 16 - 0.47]);
function frame() {
  expose(SPOTS.map(([dx, dy]) => ({
    how: 1 / SPOTS.length,
    view: {
      cam: [at[0] + s * k * R, at[1] - c * k * R, at[2] + n * R], yaw, pitch,
      focal: innerWidth * num("zoom", 1.16) * K, x: innerWidth * 0.5 * K + dx, y: innerHeight * 0.5 * K + dy,
      spread: 1, edge: 1, time: 44, wind: 12, a: "night", b: "night", turn: 0,
      back: PAGE.map((v) => v / 255), cut: dark ? [0.105, 0.215, 0.262] : [0.09, 0.235, 0.285], rim: dark ? [0.796, 0.871, 0.882] : [0.36, 0.49, 0.53], sight: 0,
    } as View,
  })));
}
void EYE;
Object.assign(window, { frame, total: 1 });
document.body.dataset.ready = "1";

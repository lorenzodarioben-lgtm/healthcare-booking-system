// The doorway at each of the site's four lights, for the README's row of windows.
import { EYE, frameOf } from "../../../frontend/src/room/survey.ts";
import { expose, light, type View } from "./backstage.ts";

const LIGHTS = ["early", "noon", "dusk", "night"];
await Promise.all(LIGHTS.map(light));
// A piece of the front page as it is on a 1280 by 720 screen: its middle and its width.
const [MX, MY, WIDE] = [896, 352, 404];
const WALL = 4.2;
const k = (innerWidth / WIDE) * devicePixelRatio;
const { scale, at } = frameOf(1280, 720);
const SPOTS = Array.from({ length: 16 }, (_, n) => [((n * 5) % 16) / 16 - 0.47, n / 16 - 0.47]);
function frame(n: number) {
  const view = (jitter: number[]): View => ({
    cam: [...EYE], yaw: 0, pitch: 0, focal: scale * WALL * k,
    x: ((640 - at[0] * scale) - MX) * k + (innerWidth / 2) * devicePixelRatio + jitter[0],
    y: ((360 - (EYE[2] - at[1]) * scale) - MY) * k + (innerHeight / 2) * devicePixelRatio + jitter[1],
    spread: 1, edge: 0, time: 40, wind: 10, a: LIGHTS[n], b: LIGHTS[n], turn: 0,
    back: [0, 0, 0], cut: [0.1, 0.2, 0.26], rim: [0.8, 0.87, 0.88], sight: 0,
  });
  expose(SPOTS.map((spot) => ({ view: view(spot), how: 1 / SPOTS.length })));
}
Object.assign(window, { frame, total: 4 });
document.body.dataset.ready = "1";

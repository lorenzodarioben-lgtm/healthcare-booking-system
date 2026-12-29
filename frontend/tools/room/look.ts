// The room on its own, for looking at and for taking its held pictures.
// ?light=night&x=-1&y=0&walk=0&cover=wide&time=40
import { createScene, WEATHER } from "../../src/room/scene.ts";
import { COVER, REACH, WALL, EYE, poseAt, type Cut } from "../../src/room/survey.ts";

const ask = new URLSearchParams(location.search);
const canvas = document.querySelector("canvas")!;
const density = devicePixelRatio;
const [width, height] = [innerWidth, innerHeight];
canvas.width = Math.round(width * density);
canvas.height = Math.round(height * density);
const scene = createScene(canvas)!;
const at = (name: string) => new URL(`../../src/art/place/${name}`, import.meta.url).href;
const image = async (name: string) =>
  createImageBitmap(await (await fetch(at(name))).blob(), { colorSpaceConversion: "none", premultiplyAlpha: "premultiply" });
const hang = async (name: string, repeat = false) => {
  const made = scene.hang(await image(name), 1, repeat);
  made.step();
  return made.texture;
};
const light = ask.get("light") ?? "early";
const size = ask.get("small") ? "-s" : "";
scene.furnish(await (await fetch(at("room.bin"))).arrayBuffer());
scene.ripple(await hang("waves.webp", true));
const picture = {
  room: await hang(`${light}-room${size}.webp`),
  slabs: await hang(`${light}-slabs${size}.webp`),
  sky: await hang(`${light}-sky.webp`),
  weather: WEATHER[light],
};
const cover = ask.get("cover") as Cut | null;
const number = (name: string, other = 0) => Number(ask.get(name) ?? other);
const head = { x: number("x") * REACH.x, z: number("y") * REACH.z };
let pose = poseAt(width, height, number("walk"), head);
if (cover) {
  const [left, , , top] = COVER[cover];
  const scale = width / (COVER[cover][2] - left);
  pose = { focal: scale * WALL, x: -left * scale, y: (top - EYE[2]) * scale, eye: [...EYE] };
}
while (!scene.ready) await new Promise((done) => setTimeout(done, 20));
const time = number("time", 40);
scene.draw(
  { width: canvas.width, height: canvas.height, focal: pose.focal * density, x: pose.x * density, y: pose.y * density, eye: pose.eye, time, wind: number("wind", 10), turn: 0 },
  picture,
  null,
);
scene.gl.finish();
document.body.dataset.done = "1";

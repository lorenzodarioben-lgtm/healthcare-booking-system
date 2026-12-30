// The first picture of the README. It stands where every visitor stands, then steps aside, and
// the clinic turns out to be a set of painted flats hung along the lines of sight. A whole day
// goes by while it does, and it ends exactly where it began.
import { EYE, frameOf, place } from "../../../frontend/src/room/survey.ts";
import { expose, front, letter, light, near, where, type View } from "./backstage.ts";

export const FPS = 60;
export const SECONDS = 17;
const [W, H] = [innerWidth, innerHeight];
const dark = new URLSearchParams(location.search).get("theme") !== "light";
const K = devicePixelRatio;
const INK = [14, 42, 51], SALT = [244, 246, 242];
// A shade off GitHub's own dark page, which is what it turns into once pressed.
const PAGE = dark ? [12, 16, 23] : [255, 255, 255];

const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => ((t = clamp(t)), t * t * t * (t * (6 * t - 15) + 10));
const span = (t: number, a: number, b: number) => ease((t - a) / (b - a));
const mix = (a: number[], b: number[], t: number) => a.map((n, k) => lerp(n, b[k], t));
const rgb = (c: number[]) => `rgb(${c.map((n) => n.toFixed(1)).join()})`;

/** 0 at the front of the set, 1 with all of it in view. */
const open = (t: number) => span(t, 1.9, 6.6) * (1 - span(t, 9.6, 14.4));
/** The light, counted from first light. 4 is first light again. */
const day = (t: number) => span(t, 2.6, 5.6) + span(t, 7, 9.4) + span(t, 10.6, 13.2) + span(t, SECONDS - 1.5, SECONDS);
const LIGHTS = ["early", "noon", "dusk", "night", "early"];

function view(t: number, jitter = [0, 0]): View {
  const o = open(t);
  const f = front();
  const drift = Math.sin((t / SECONDS) * Math.PI * 2);
  // Before the wall, only the head moves, and the frame moves with it so the wall stays still.
  const head = [0.13 * drift * (1 - o), 0.035 * Math.sin((t / SECONDS) * Math.PI * 4) * (1 - o)];
  const { scale } = frameOf(W, H);
  const yaw = o * (0.9 + 0.12 * (t - 8)/4);
  const pitch = 0.33 * o + 0.1 * Math.sin(Math.PI * o) ;
  const R = lerp(11, 29.6, o);
  const at = mix([0, 11, EYE[2]], [3.95, 9.9, 1.72], o);
  const [c, s, k, n] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  const d = clamp(day(t), 0, 4);
  const low = Math.min(3, Math.floor(d));
  return {
    cam: [at[0] + s * k * R + head[0], at[1] - c * k * R, at[2] + n * R + head[1]],
    yaw,
    pitch,
    focal: f.focal ** (1 - o) * (W * 1.16 * K) ** o,
    x: lerp(f.x + head[0] * scale * K, W * 0.5 * K, o) + jitter[0],
    y: lerp(f.y - head[1] * scale * K, H * 0.465 * K, o) + jitter[1],
    spread: 1,
    edge: clamp(o * 1.6),
    time: 40 + t,
    wind: 10 + t * 1.1,
    a: LIGHTS[low],
    b: LIGHTS[low + 1],
    turn: d - low,
    back: PAGE.map((x) => x / 255),
    cut: dark ? [0.105, 0.215, 0.262] : [0.09, 0.235, 0.285],
    rim: dark ? [0.796, 0.871, 0.882] : [0.36, 0.49, 0.53],
    sight: 0.85 * span(t, 5, 7) * (1 - span(t, 9.4, 11)),
  };
}

// The site's own headline, brand and sun, painted on the wall with their feet on the horizon.
await document.fonts.load("500 100px Sign", "Be seen");
await document.fonts.load("500 100px Hand", "km");
const RAYS = (count: number, from: number, long: number, short: number) =>
  Array.from({ length: count }, (_, k) => {
    const turn = (k / count) * Math.PI * 2, to = k % 2 ? short : long, wide = k % 2 ? 0.05 : 0.075;
    const at = (r: number, a: number) => `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;
    return `M${at(from, turn - wide)}L${at(to, turn)}L${at(from, turn + wide)}Z`;
  }).join("");
const { scale, at } = frameOf(W, H);
const left = at[0] - W / 2 / scale + 0.25;
const SIZE = 0.635;
const ON = [left - 0.1, 0.9, 0.35, 3.3];
for (const name of ["early", "noon", "dusk", "night"])
  letter(name, ON, (pen, _w, h) => {
    const pale = name === "dusk" || name === "night";
    pen.fillStyle = rgb(pale ? SALT : INK);
    const foot = h - (EYE[2] - ON[1]);
    // The brand.
    pen.save();
    const m = 0.0062;
    pen.translate(0.1, foot - 1.71);
    pen.scale(m, m);
    pen.fill(new Path2D("M0 44V17a17 17 0 0 1 34 0v27ZM10 25.4a7 7 0 0 1 14 0ZM5 28.4v2.3h24v-2.3Zm4.5 5.6v2.3h15V34Zm4.5 5.4v2.3h6v-2.3Z"), "evenodd");
    pen.restore();
    pen.font = "500 .205px Sign";
    pen.letterSpacing = "-.0026px";
    pen.fillText("Harbour Health", 0.1 + 0.305, foot - 1.71 + 0.216);
    // The headline.
    pen.font = `500 ${SIZE}px Sign`;
    pen.letterSpacing = `${-0.03 * SIZE}px`;
    pen.fillText("Be seen", 0.1 - SIZE * 0.03, foot - SIZE * 0.88);
    pen.fillText("by the sea", 0.1 - SIZE * 0.03, foot);
    const wide = pen.measureText("by the sea").width;
    // The full stop is the sun.
    pen.translate(0.1 + wide + SIZE * 0.235, foot);
    pen.scale((SIZE * 0.54) / 84, (SIZE * 0.54) / 84);
    pen.save();
    pen.beginPath();
    pen.rect(-60, -90, 120, 90);
    pen.clip();
    const [line, disc] = [rgb(pale ? SALT : INK), { early: "#f3c12f", noon: "#f3c12f", dusk: "#ff9a55", night: "#f7f0d8" }[name]!];
    pen.strokeStyle = line;
    pen.lineWidth = 2.4;
    const both = (path: string | Path2D) => {
      const p = typeof path === "string" ? new Path2D(path) : path;
      pen.fillStyle = disc;
      pen.fill(p);
      pen.stroke(p);
    };
    const round = (r: number) => { const p = new Path2D(); p.arc(0, 0, r, 0, 7); return p; };
    if (name === "early") { both(round(21)); pen.fillStyle = line; pen.fill(new Path2D(RAYS(20, 26, 40, 33))); }
    if (name === "noon") { pen.translate(0, -26); pen.scale(0.68, 0.68); both(round(16)); pen.fillStyle = line; pen.fill(new Path2D(RAYS(24, 20, 38, 30))); }
    if (name === "dusk") { pen.translate(0, -5); both(round(23)); pen.stroke(new Path2D("M-30-4H30M-28-11H28M-24-17H24")); }
    if (name === "night") { pen.translate(0, -25); pen.scale(0.86, 0.86); both("M9-23a24 24 0 1 0 14 34A20 20 0 0 1 9-23Z"); pen.fillStyle = line; pen.fill(new Path2D("M18-27l1.6 4.4 4.4 1.6-4.4 1.6L18-15l-1.6-4.4L12-21l4.4-1.6Z")); }
    pen.restore();
    pen.strokeStyle = line;
    pen.lineWidth = 2;
    pen.lineCap = "round";
    pen.stroke(new Path2D("M-23 4.5H23M-15 8.5H15M-7 12.5H7"));
  });
await Promise.all(["early", "noon", "dusk", "night"].map(light));

// The site's ruler: morning at the left, moonlight at the right.
const NAMES = ["First light", "Midday", "Evening", "Moonlight"];
const DISCS = [[243, 193, 47], [250, 206, 74], [247, 142, 78], [250, 244, 222], [243, 193, 47]];
const EDGE = 50, LONG = W - EDGE * 2, RULE = H - 58, GAP = 17, MARKS = 14;
const over = document.querySelector("#over")!;
/** Each flat, the corner its name hangs from (0 left or bottom, 1 right or top), and a nudge. */
const FLATS = [
  ["near", "Garden", "13 m", 1, 0, -2, 27, "end"],
  ["treeR", "Tree", "19 m", 1, 0, 46, 30, "start"],
  ["point", "Rocks", "112 m", 1, 0, 12, 6, "start"],
  ["land", "Far shore", "1.6 km", 0, 1, -8, 14, "end"],
  ["sky", "Sky", "8.8 km", 0, 1, -12, 24, "end"],
] as const;
/** How far open the set is when its floor has cleared the ruler. */
const FREE = [0.42, 0.62];
function overlay(t: number, v: View) {
  const o = open(t);
  const d = day(t);
  const pale = clamp((d > 3 ? 4 - d : d - 1));
  const page = dark ? SALT : INK;
  const ink = rgb(mix(mix(INK, SALT, pale), page, clamp(o * 7)));
  // At the end the moon goes down at one side while the sun comes up at the other.
  const back = clamp(d - 3);
  const suns = back ? [[3, 1 - back * 2], [0, back * 2 - 1]] : [[d, 1]];
  const lines: string[] = [];
  const holes = suns.map(([n, how]) => [EDGE + (n / 3) * LONG, clamp(how) * GAP]).sort((a, b) => a[0] - b[0]);
  let from = EDGE;
  for (const [x, gap] of holes) { if (x - gap > from) lines.push(`M${from.toFixed(2)} ${RULE}H${(x - gap).toFixed(2)}`); from = Math.max(from, x + gap); }
  if (from < W - EDGE) lines.push(`M${from.toFixed(2)} ${RULE}H${W - EDGE}`);
  const marks = Array.from({ length: 3 * MARKS + 1 }, (_, k) => {
    const x = EDGE + (k / (3 * MARKS)) * LONG;
    const [near, how] = suns.map(([n, h]) => [Math.abs(EDGE + (n / 3) * LONG - x), clamp(h)]).sort((a, b) => a[0] - b[0])[0];
    if (near < GAP * how) return "";
    const tall = (k % MARKS ? 3.6 : 6.8) * (1 + Math.max(0, 1 - near / 90) ** 2 * 0.9 * how);
    return `<path d="M${x.toFixed(2)} ${(RULE - tall).toFixed(2)}V${(RULE + tall).toFixed(2)}" opacity="${k % MARKS ? 0.6 : 0.85}"/>`;
  }).join("");
  const discs = suns.map(([n, how]) => {
    const low = Math.min(2, Math.floor(n));
    const wane = clamp((n - 2.2) / 0.8);
    const x = EDGE + (n / 3) * LONG;
    return `<g opacity="${clamp(how).toFixed(3)}" transform="translate(${x.toFixed(2)} ${RULE})"><clipPath id="c${low}${n > 2.5 ? 1 : 0}"><circle r="12.5"/></clipPath><circle r="12.5" fill="${rgb(mix(DISCS[low], DISCS[low + 1], n - low))}"/><circle r="12.5" clip-path="url(#c${low}${n > 2.5 ? 1 : 0})" fill="${dark || o < 0.5 ? "#1d3541" : "#c9d3d5"}" cx="${lerp(27.5, 9.5, wane).toFixed(2)}" cy="${lerp(-10, -3.5, wane).toFixed(2)}"/>${!dark && n > 2 ? `<circle r="12" fill="none" stroke="${ink}" stroke-width="1.2" opacity="${(clamp(n - 2) * o).toFixed(3)}"/>` : ""}</g>`;
  }).join("");
  const at = back ? (back > 0.5 ? 0 : 3) : Math.round(d);
  const names = NAMES.map((name, k) => `<text x="${EDGE + (k / 3) * LONG}" y="${RULE + 38}" font-size="25" text-anchor="${["start", "middle", "middle", "end"][k]}" opacity="${k === at ? 1 : 0.72}">${name}</text>`).join("");
  // How far off each flat really is. On this stage they are a step apart.
  const tag = (x: number, y: number, on: number, side: string, words: string) =>
    `<text transform="translate(${x.toFixed(2)} ${(y + 6 * (1 - on)).toFixed(2)})" opacity="${on.toFixed(3)}" fill="${rgb(page)}" font-size="24" text-anchor="${side}" stroke="${rgb(PAGE)}" stroke-width="5" stroke-opacity=".55" stroke-linejoin="round" paint-order="stroke">${words}</text>`;
  const gold = dark ? "#f3c12f" : "#8a5f00";
  const tags = FLATS.map(([key, name, far, h, z, dx, dy, side], k) => {
    const on = span(t, 5.7 + k * 0.16, 6.7 + k * 0.16) * (1 - span(t, 9 + k * 0.08, 9.9 + k * 0.08));
    if (!on) return "";
    const { on: [l, low, r, top], depth } = place.slabs[key];
    const s = near(depth, v.spread) / 4.2;
    const { x, y } = where(v, [(h ? r : l) * s, s * 4.2, EYE[2] + ((z ? top : low) - EYE[2]) * s])!;
    return tag(x / K + dx, y / K + dy, on, side, `${name}${key === "land" ? `<tspan x="0" dy="27" fill="${gold}">${far}</tspan>` : ` <tspan fill="${gold}">${far}</tspan>`}`);
  }).join("");
  const you = where(v, EYE)!;
  const here = v.sight / 0.85;
  const eye = here > 0 && you ? `<circle cx="${(you.x / K).toFixed(2)}" cy="${(you.y / K).toFixed(2)}" r="${(6.5 * here).toFixed(2)}" fill="#f3c12f"/>` + tag(you.x / K, you.y / K - 16, here, "middle", "You") : "";
  const soft = 1 - clamp(o * 16);
  // While the floor sweeps across the foot of the picture only the sun stays on its rule.
  const plain = Math.max(soft, ease(clamp((o - FREE[0]) / (FREE[1] - FREE[0]))));
  over.innerHTML = `<defs><linearGradient id="d" x2="0" y2="1"><stop stop-color="rgb(186,200,204)" stop-opacity="0"/><stop offset=".45" stop-color="rgb(186,200,204)" stop-opacity=".34"/><stop offset=".85" stop-color="rgb(190,203,206)" stop-opacity=".72"/></linearGradient><linearGradient id="n" x2="0" y2="1"><stop stop-color="rgb(17,38,50)" stop-opacity="0"/><stop offset=".45" stop-color="rgb(17,38,50)" stop-opacity=".26"/><stop offset="1" stop-color="rgb(17,38,50)" stop-opacity=".66"/></linearGradient></defs>
  <rect y="${H - 160}" width="${W}" height="160" fill="url(#d)" opacity="${(soft * (1 - pale)).toFixed(3)}"/><rect y="${H - 160}" width="${W}" height="160" fill="url(#n)" opacity="${(soft * pale).toFixed(3)}"/>
  <g stroke="${ink}" fill="none" opacity="${plain.toFixed(3)}"><path d="${lines.join("")}" opacity=".7"/>${marks}</g>${discs}<g fill="${ink}" opacity="${plain.toFixed(3)}">${names}</g>${eye}${tags}`;
}

const SPOTS = Array.from({ length: 8 }, (_, k) => [((k * 5) % 8) / 8 - 0.4375, (k / 8) - 0.4375]);
/** Draws picture `n`. The end of the day melts into its beginning, water and leaves included. */
function frame(n: number) {
  const t = n / FPS;
  const shots: { view: View; how: number }[] = [];
  const melt = clamp((t - (SECONDS - 1.5)) / 1.5);
  SPOTS.forEach((spot, k) => {
    const at = t + (((k + 0.5) / SPOTS.length - 0.5) * 0.6) / FPS;
    const here = view(at, spot);
    if (melt < 1) shots.push({ view: here, how: (1 - melt) / SPOTS.length });
    if (melt > 0) shots.push({ view: { ...here, time: here.time - SECONDS, wind: here.wind - SECONDS * 1.1 }, how: melt / SPOTS.length });
  });
  expose(shots);
  overlay(t, view(t));
}
Object.assign(window, { frame, total: FPS * SECONDS });
document.body.dataset.ready = "1";

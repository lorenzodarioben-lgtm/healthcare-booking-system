// Films the running site one frame at a time. The page lives on a clock that only moves when the
// camera asks it to, a sixtieth of a second per picture, so the footage cannot stutter however
// busy the computer is. Everything seen is the real site talking to the real service.
//
//   node scripts/readme/film.mjs <work> <people.env> [scene ...]
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [work, people, ...only] = process.argv.slice(2);
const { chromium } = createRequire(fileURLToPath(new URL("../../frontend/package.json", import.meta.url)))("@playwright/test");
const base = process.env.BASE_URL ?? "http://localhost:31080";
const [W, H, FPS] = [1440, 810, 60];
const STEP = 1000 / FPS;
const env = Object.fromEntries(readFileSync(people, "utf8").split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

function virtualClock() {
  // The room is drawn on the page's own thread here, where the clock below reaches it.
  delete HTMLCanvasElement.prototype.transferControlToOffscreen;
  const RealDate = Date, start = RealDate.now(), frames = new Map(), jobs = new Map(), held = new WeakMap();
  let now = 0, id = 1;
  window.Date = class extends RealDate {
    constructor(...a) { a.length ? super(...a) : super(start + now); }
    static now() { return start + now; }
  };
  window.__real = window.setTimeout.bind(window);
  performance.now = () => now;
  window.setTimeout = (fn, ms = 0, ...a) => (jobs.set(id, { at: now + Math.max(0, +ms || 0), fn: () => fn(...a) }), id++);
  window.setInterval = (fn, ms = 0, ...a) => (jobs.set(id, { at: now + Math.max(4, ms), every: Math.max(4, ms), fn: () => fn(...a) }), id++);
  window.clearTimeout = window.clearInterval = (n) => void jobs.delete(n);
  window.requestAnimationFrame = (fn) => (frames.set(id, fn), id++);
  window.cancelAnimationFrame = (n) => void frames.delete(n);
  window.__tick = (ms) => {
    now += ms;
    for (const [n, job] of [...jobs]) if (job.at <= now && jobs.has(n)) { job.every ? (job.at += job.every) : jobs.delete(n); job.fn(); }
    const due = [...frames.values()];
    frames.clear();
    for (const fn of due) fn(now);
    for (const a of document.getAnimations()) {
      if (a.timeline !== document.timeline) continue; // driven by scrolling, not by time
      if (!held.has(a)) { a.pause(); held.set(a, 0); }
      const t = held.get(a) + ms;
      held.set(a, t);
      const end = a.effect.getComputedTiming().endTime;
      if (t >= end) a.finish(); else a.currentTime = t;
    }
  };
  document.addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.id = "__cursor";
    c.innerHTML = '<svg width="30" height="36" viewBox="0 0 30 36"><path d="M4 2.5v25.2l6.6-5.9 4 9.6 4.9-2-4-9.5h8.9z" fill="#0e2a33" stroke="#fff" stroke-width="2.1" stroke-linejoin="round"/></svg>';
    c.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform-origin:4px 3px;filter:drop-shadow(0 2px 3px rgba(4,20,28,.35))";
    document.documentElement.append(c);
    const s = document.createElement("style");
    s.textContent = "*{cursor:none!important;caret-color:transparent}html{scrollbar-width:none;scroll-behavior:auto!important}::-webkit-scrollbar{display:none}";
    document.head.append(s);
  });
}

const smooth = (t) => t * t * t * (t * (6 * t - 15) + 10);
const browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb", "--font-render-hinting=none"] });
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, timezoneId: "Australia/Melbourne", locale: "en-AU", bypassCSP: true });
await context.addInitScript(virtualClock);
const page = await context.newPage();
page.on("pageerror", (e) => console.log("page error:", e.message));
// The page hangs a lighter copy of each light first. The film only wants the full one.
const index = await (await fetch(base)).text();
const chunk = await Promise.all([...index.matchAll(/\/assets\/[\w-]+\.js/g)].map(async ([p]) => p));
const names = new Map();
await page.route(/-(room|slabs)-s-[\w-]+\.webp$/, async (route) => {
  const [, name] = /\/(\w+-(?:room|slabs))-s-/.exec(route.request().url());
  if (!names.size) {
    const seen = new Set(chunk), queue = [...chunk];
    while (queue.length) {
      const text = await (await fetch(base + queue.pop())).text();
      for (const [, n, whole] of text.matchAll(/((?:early|noon|dusk|night)-(?:room|slabs))(?=-(?!s-)[\w-]{8}\.webp)(-[\w-]{8}\.webp)/g)) names.set(n, `/assets/${n}${whole}`);
      for (const [, p] of text.matchAll(/["'`](?:\.\/|\/?assets\/)([\w.-]+\.js)["'`]/g)) if (!seen.has(`/assets/${p}`)) { seen.add(`/assets/${p}`); queue.push(`/assets/${p}`); }
    }
  }
  const full = names.get(name);
  return full ? route.fulfill({ response: await route.fetch({ url: base + full }) }) : route.continue();
});
const cdp = await context.newCDPSession(page);

const now = { x: 900, y: 700, press: 0, scroll: 0, cx: W / 2, cy: H / 2, zoom: 1, show: 1 };
let tweens = [], reel = null, scrolling = false;
const move = (to, frames, wait = 0) => {
  tweens = tweens.map((t) => ({ ...t, keys: Object.fromEntries(Object.entries(t.keys).filter(([k]) => !(k in to))) }));
  tweens.push({ keys: to, from: null, f: -wait, frames });
};
async function run(frames, each) {
  for (let i = 0; i < frames; i += 1) {
    await each?.((i + 1) / frames);
    for (const t of tweens) {
      if (++t.f <= 0) continue;
      t.from ??= Object.fromEntries(Object.keys(t.keys).map((k) => [k, now[k]]));
      for (const k of Object.keys(t.keys)) now[k] = t.from[k] + (t.keys[k] - t.from[k]) * smooth(Math.min(1, t.f / t.frames));
    }
    tweens = tweens.filter((t) => t.f < t.frames);
    await page.mouse.move(now.x, now.y);
    await page.evaluate(([s, n, moves]) => {
      if (moves) scrollTo(0, n.scroll);
      window.__tick(s);
      const c = document.getElementById("__cursor");
      if (!c) return;
      c.style.transform = `translate(${n.x - 4}px,${n.y - 3}px) scale(${1 - 0.16 * n.press})`;
      c.style.opacity = n.show;
    }, [STEP, now, scrolling]);
    if (!reel) continue;
    const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 92, optimizeForSpeed: true, clip: { x: 0, y: await page.evaluate(() => scrollY), width: W, height: H, scale: 2 } });
    writeFileSync(join(reel.folder, `${String(reel.n).padStart(5, "0")}.jpg`), Buffer.from(data, "base64"));
    reel.camera.push([+now.cx.toFixed(3), +now.cy.toFixed(3), +now.zoom.toFixed(5)]);
    reel.n += 1;
  }
}
/** Lets the page breathe without filming, until `ready` or for a while. */
async function idle(frames, ready) {
  const kept = reel;
  reel = null;
  for (let i = 0; i < frames; i += 1) {
    await run(1);
    if (i % 6 === 0) await page.waitForTimeout(20);
    if (ready && i % 6 === 0 && (await ready())) break;
  }
  reel = kept;
}
/** Films on until something is on the page. */
async function until(selector, most = 240) {
  for (let i = 0; i < most; i += 1) {
    if (await page.locator(selector).count()) return;
    await run(1);
  }
  throw new Error(`${selector} never came`);
}
const mark = (name) => (reel.marks[name] = reel.n);
const find = (target) => (typeof target === "string" ? page.locator(target).first() : target);
const spot = async (target, dx = 0.5, dy = 0.5) => {
  const b = await find(target).boundingBox({ timeout: 6000 });
  return { x: b.x + b.width * dx, y: b.y + b.height * dy };
};
const look = (x, y, zoom, frames, wait) => {
  const [w, h] = [W / 2 / zoom, H / 2 / zoom];
  move({ cx: Math.min(W - w, Math.max(w, x)), cy: Math.min(H - h, Math.max(h, y)), zoom }, frames, wait);
};
async function scroll(to, frames) {
  scrolling = true;
  now.scroll = await page.evaluate(() => scrollY);
  const most = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  move({ scroll: Math.max(0, Math.min(most, to)) }, frames);
  await run(frames + 1);
  scrolling = false;
}
const topOf = (selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().top + scrollY);
async function go(target, frames = 42, at = []) {
  move(await spot(target, ...at), frames);
  await run(frames);
}
async function click(target, frames, at) {
  await go(target, frames, at);
  move({ press: 1 }, 6);
  await run(6);
  await page.mouse.down();
  await page.mouse.up();
  move({ press: 0 }, 10);
}
const hold = async (on) => {
  move({ press: on ? 1 : 0 }, 7);
  await run(7);
  await page.mouse[on ? "down" : "up"]();
};
async function open(path, { live = false } = {}) {
  reel = null;
  tweens = [];
  Object.assign(now, { press: 0, scroll: 0, cx: W / 2, cy: H / 2, zoom: 1, show: 1 });
  await page.goto(base + path, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  if (live) await idle(1500, () => page.locator('.room[data-mode="live"]').count());
  await idle(160);
  await page.waitForTimeout(800);
  await idle(60);
}
function roll(name) {
  const folder = join(work, "film", name);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  reel = { name, folder, n: 0, camera: [], marks: {} };
}
function cut() {
  writeFileSync(join(reel.folder, "reel.json"), JSON.stringify({ camera: reel.camera, marks: reel.marks }));
  console.log(reel.name, reel.n, "frames", (reel.n / FPS).toFixed(1), "s", JSON.stringify(reel.marks));
  reel = null;
}
const button = (name) => page.getByRole("button", { name });
async function token(who) {
  const answer = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: env[`${who}_EMAIL`], password: env[`${who}_PASSWORD`] }) });
  if (!answer.ok) throw new Error(`Sign-in answered ${answer.status}`);
  return (await answer.json()).token;
}
const seat = async (who) =>
  context.addInitScript(([slot, value]) => sessionStorage.setItem(slot, value), [`harbour.${who.toLowerCase()}`, await token(who === "patient" ? "PATIENT" : "STAFF")]);

const scenes = {
  // A hand slides the sun from first light to moonlight, and the room goes with it.
  async light() {
    await open("/", { live: true });
    const rule = await page.locator(".dial__rule").boundingBox();
    const y = rule.y + rule.height / 2;
    const at = (n) => rule.x + (n / 3) * rule.width;
    // Every light is fetched once first, so that none of them is late on film.
    await page.mouse.move(at(0), y); await page.mouse.down();
    for (const n of [0.5, 1, 1.5, 2, 2.5, 3, 2, 1, 0]) { now.x = at(n); now.y = y; await idle(50); await page.waitForTimeout(700); }
    await page.mouse.up();
    now.x = 860; now.y = 300;
    await idle(260);
    roll("light");
    move({ x: 1180, y: 380 }, 70);
    await run(64);
    move({ x: at(0), y }, 62);
    await run(62);
    await hold(true);
    mark("held");
    await run(250, (t) => (now.x = at(3 * smooth(t))));
    mark("night");
    await run(26);
    await run(110, (t) => (now.x = at(3 - 1.0 * smooth(t))));
    await hold(false);
    mark("dusk");
    await run(40);
    await click("[data-find]", 56);
    mark("walk");
    await run(80);
    cut();
  },
  // Down the page: the fortnight as a tide, then the team.
  async page() {
    await open("/", { live: true });
    now.x = 900; now.y = 420;
    const [tide, team] = [await topOf(".ways__tide"), await topOf("#team")];
    await idle(60);
    // Everything further down is fetched when it comes near, so it is visited once unseen.
    for (const y of [tide - 300, team, team + 900, tide - 300, 0]) { await page.evaluate((to) => scrollTo(0, to), y); await idle(80); await page.waitForTimeout(400); }
    roll("page");
    await run(14);
    await scroll((await topOf(".ways__tide")) - 330, 92);
    mark("tide");
    const sun = page.locator(".tide__sun, .tide [data-sun], .tide__ball").first();
    const ball = (await sun.count()) ? await spot(sun) : null;
    const sea = await page.locator(".tide__sea, .tide__water, .tide svg").first().boundingBox();
    const from = ball ?? { x: sea.x + sea.width * 0.5, y: sea.y + sea.height * 0.4 };
    move(from, 40);
    await run(40);
    await hold(true);
    const near = sea.x + sea.width * 0.16, far = sea.x + sea.width * 0.9;
    const x0 = now.x;
    // The hand stays on the sun as the water lifts and lowers it.
    const ride = async (x) => { now.x = x; now.y += ((await spot(sun)).y - now.y) * 0.3; };
    await run(74, (t) => ride(x0 + (near - x0) * smooth(t)));
    await run(120, (t) => ride(near + (far - near) * smooth(t)));
    await run(50, (t) => ride(far + (x0 - far) * smooth(t)));
    await hold(false);
    await run(20);
    await scroll((await topOf("#team")) - 6, 84);
    mark("team");
    const people = page.locator(".cast__index a");
    const n = await people.count();
    for (let k = 0; k < Math.min(n, 6); k += 1) await go(people.nth(k), k ? 30 : 44, [0.3, 0.5]), await run(16);
    move({ x: W * 0.7, y: H * 0.45 }, 60);
    await run(80);
    cut();
  },
  // A time is chosen, looked over, asked for, and becomes a pass.
  async booking() {
    await seat("patient");
    await open("/book?doctor=1", { live: true });
    now.x = 560; now.y = 640;
    await idle(60);
    roll("booking");
    await run(20);
    const days = page.locator(".day:not([disabled])");
    const open4 = async () => page.locator(".slot").filter({ hasText: "4:30" }).count();
    for (let k = 1; k < (await days.count()); k += 1) {
      const day = days.nth(k);
      if ((await day.getAttribute("data-status")) !== "open") continue;
      await click(day, 40);
      await run(24);
      if (await open4()) break;
    }
    mark("day");
    const slot = page.locator(".slot").filter({ hasText: "4:30" }).first();
    const top = (await spot(slot)).y;
    if (top > H - 120) await scroll((await page.evaluate(() => scrollY)) + top - H * 0.6, 50);
    for (const t of ["9:", "11:", "1:", "3:"]) {
      const one = page.locator(".slot").filter({ hasText: new RegExp(`^${t}`) }).first();
      if (await one.count()) { await go(one, 26); await run(12); }
    }
    await click(slot, 30);
    mark("chosen");
    await run(44);
    await click(button(/Review appointment/), 40);
    await until(".review__hour");
    mark("review");
    await run(80);
    const yes = button("Confirm appointment");
    const low = (await spot(yes)).y;
    if (low > H - 40) await scroll((await page.evaluate(() => scrollY)) + low - H * 0.7, 40);
    await click(yes, 44);
    await until('article[aria-label="Appointment pass"], .pass', 300);
    mark("pass");
    move({ show: 0 }, 14);
    await run(230);
    cut();
    writeFileSync(join(work, "film/visit.txt"), page.url());
  },
  async staff() {
    const visit = readFileSync(join(work, "film/visit.txt"), "utf8").match(/visits\/(\d+)/)[1];
    await seat("staff");
    const key = await token("STAFF");
    const { startAt } = await (await fetch(`${base}/api/appointments/${visit}`, { headers: { Authorization: `Bearer ${key}` } })).json();
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date(startAt));
    await open(`/admin?date=${date}`);
    now.x = 1000; now.y = 330;
    await idle(80);
    roll("staff");
    await run(16);
    // The day is a sentence. Pointing at a part of it lights that part of the chart.
    const words = page.locator(".said a, .said button");
    for (let k = 0; k < Math.min(3, await words.count()); k += 1) { await go(words.nth(k), 38); await run(26); }
    mark("times");
    await run(20);
    cut();
    await open(`/admin?view=times&date=${date}&visit=${visit}`);
    const block = page.locator(`.paper [data-visit="${visit}"]`);
    await block.waitFor();
    const y = (await spot(block, 0.4, 0.3)).y;
    if (y > H * 0.75) { await page.evaluate((by) => scrollBy(0, by), y - H * 0.7); await idle(40); }
    now.x = 520; now.y = 300;
    await idle(30);
    roll("move");
    await run(24);
    await go(block, 50, [0.35, 0.3]);
    await hold(true);
    look(470, 470, 1.5, 70, 6);
    const from = now.y;
    // An hour is 96 pixels of paper. Up over somebody else's visit, which refuses, to a free time.
    const free = await (await fetch(`${base}/api/doctors/1/openings?from=${date}&to=${date}&duration=30`)).json();
    const [start, clash] = [Date.parse(startAt), 80];
    const later = free.days[0].slots.map((slot) => (start - Date.parse(slot.startAt)) / 60_000).filter((m) => m >= 130).sort((x, y) => x - y)[0];
    await run(74, (t) => (now.y = from - 1.6 * clash * smooth(t)));
    await run(30);
    await run(56, (t) => (now.y = from - 1.6 * (clash + (later - clash) * smooth(t))));
    await run(22);
    await hold(false);
    mark("dropped");
    look(720, 405, 1, 60, 4);
    await run(34);
    const save = button("Save move");
    if (await save.count()) { await click(save, 50); mark("saved"); }
    await run(110);
    cut();
  },
  async observatory() {
    await open("/observatory");
    await idle(900, () => page.locator('.glass[data-mode="live"]').count());
    now.x = 760; now.y = 560;
    await idle(60);
    roll("observatory");
    await run(30);
    await click(button("Play"), 44);
    mark("play");
    move({ x: now.x + 40, y: now.y + 30, show: 0.0 }, 40, 20);
    for (let i = 0; i < 500 && !(await button("Either").count()); i += 1) await run(1);
    mark("asked");
    move({ show: 1 }, 14, 20);
    await run(30);
    await click(button("Either"), 44);
    mark("guessed");
    move({ show: 0 }, 30, 20);
    for (let i = 0; i < 700 && !(await button("Replay").count()); i += 1) await run(1);
    mark("result");
    await run(150);
    cut();
  },
  async last() {
    await open("/", { live: true });
    let at = await topOf(".last__room");
    // Pictures above it arrive as they are passed and push it down, so it is measured again.
    for (const back of [800, 0, 0, 700]) { at = await topOf(".last__room"); const y = at - back; await page.evaluate((to) => scrollTo(0, to), y); await idle(90); await page.waitForTimeout(500); }
    now.x = 900; now.y = 300;
    await idle(30);
    roll("last");
    await scroll(at, 100);
    move({ x: 480, y: 520 }, 120);
    await run(200);
    cut();
  },
};
for (const name of only.length ? only : Object.keys(scenes)) {
  try {
    await scenes[name]();
  } catch (error) {
    console.log(name, "stopped:", error.message.split("\n")[0]);
    await page.screenshot({ path: join(work, `stopped-${name}.png`) });
  }
}
await browser.close();

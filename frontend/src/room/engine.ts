// Runs the live clinic, normally in a worker. It keeps its own clock: the page only says
// where the pointer is, so nothing the page is busy with can make the room stutter.
import { LIGHTS, type Light } from "./light.ts";
import { WEATHER, createScene, type Picture, type Scene } from "./scene.ts";
import { REACH, ease, follow, poseAt } from "./survey.ts";

export interface Request {
  width: number;
  height: number;
  density: number;
  /** Where the visitor leans, each from -1 to 1. */
  look: { x: number; y: number };
  /** How much the head sways by itself, so depth is felt before anything is touched. */
  drift: number;
  /** 0 in front of the wall, 1 through the arch. */
  walk: number;
  light: Light;
  /** Held somewhere between two lights, counted along LIGHTS. Null when nobody is holding it. */
  slide: number | null;
  /** No movement of its own: every change is direct. */
  calm: boolean;
  /** On screen, in a visible tab. */
  seen: boolean;
}
export type Report =
  | { kind: "live"; renderer: string; ms: number; marks: Record<string, number> }
  | { kind: "eye"; eye: number[]; light: Light; at: number }
  | { kind: "fine" }
  | { kind: "lost" }
  | { kind: "gone"; why: "unsupported" | "lost" | "slow" | "failed" };

const files = import.meta.glob<string>("../art/place/*.{webp,bin}", {
  eager: true,
  import: "default",
  query: "?url",
});
const url = (name: string) => files[`../art/place/${name}`];

/** Sharpness that sustained movement may borrow, and gives back as soon as it stops. */
const LEVELS = [1, 0.85, 0.7, 0.55];
const MOST = 3_700_000;
const TURN = 1.5; // seconds for one light to become another

export function openClinic(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  first: Request,
  say: (report: Report) => void,
) {
  const began = performance.now();
  const marks: Record<string, number> = {};
  const mark = (name: string) => (marks[name] = Math.round(performance.now() - began));
  let scene: Scene | null = null;
  let wanted = first;
  let live = false;
  let over = false;
  let losses = 0;
  let frame = 0;
  let level = 0;
  let last = 0;
  let time = 40;
  let wind = 10;
  let gust = 0.6;
  let told = "";
  let recent: number[] = [];
  /** On a fast screen that can't be kept up with, every second refresh, evenly. */
  let paced = false;
  let steered = -1e4;
  const x = { value: 0, speed: 0 };
  const z = { value: 0, speed: 0 };

  // Pictures of the lights. `now` is on the walls; `next` is arriving.
  const pictures = new Map<Light, Picture & { fine: boolean }>();
  const coming = new Map<Light, Promise<void>>();
  /** What is still on its way for each light, so a light nobody wants stops at once. */
  const calls = new Map<Light, AbortController>();
  let finer: AbortController | null = null;
  const forget = (except: Light) => {
    finer?.abort();
    for (const [light, call] of calls)
      if (light !== except) {
        call.abort();
        calls.delete(light);
        coming.delete(light);
      }
  };
  let now: Light = first.light;
  let next: Light | null = null;
  let turn = 0;
  /** Where the light really is while it is being slid, which follows the hand and never jumps. */
  let slid: number | null = null;

  const end = (why: "unsupported" | "lost" | "slow" | "failed") => {
    if (over) return;
    over = true;
    cancel();
    try {
      scene?.dispose();
    } catch {
      /* The context may already be gone. */
    }
    say({ kind: "gone", why });
  };
  const cancel = () => {
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    else clearTimeout(frame);
    frame = 0;
  };
  const soon = (call: (at: number) => void): number =>
    typeof requestAnimationFrame === "function"
      ? requestAnimationFrame(call)
      : (setTimeout(() => call(performance.now()), 16) as unknown as number);
  const wake = () => {
    if (!frame && !over && scene) frame = soon(tick);
  };

  const image = async (name: string, signal?: AbortSignal) => {
    const response = await fetch(url(name), { signal });
    if (!response.ok) throw new Error(`${name} did not arrive`);
    return createImageBitmap(await response.blob(), {
      colorSpaceConversion: "none",
      premultiplyAlpha: "premultiply",
    });
  };
  /** One light. A lighter copy answers at once; the full one follows, a band at a time. */
  const fetchLight = (light: Light, made: Scene, bands: number) => {
    const known = coming.get(light);
    if (known) return known;
    const call = new AbortController();
    calls.set(light, call);
    const job: Promise<void> = (async () => {
      const [room, slabs, sky] = await Promise.all(
        ["room-s", "slabs-s", "sky"].map((part) => image(`${light}-${part}.webp`, call.signal)),
      );
      if (made !== scene || over) return;
      call.signal.throwIfAborted();
      calls.delete(light);
      mark(`${light} decoded`);
      const parts = [room, slabs, sky].map((bitmap) => made.hang(bitmap, bands));
      for (const part of parts) while (!part.step()) await breath();
      if (made !== scene || over) return;
      pictures.set(light, {
        room: parts[0].texture,
        slabs: parts[1].texture,
        sky: parts[2].texture,
        weather: WEATHER[light],
        fine: false,
      });
      mark(`${light} hung`);
    })();
    coming.set(light, job);
    job.catch(() => {
      if (coming.get(light) === job) coming.delete(light);
      if (calls.get(light) === call) calls.delete(light);
    });
    return job;
  };
  const breath = () => new Promise<void>((done) => setTimeout(done, 12));
  let sharpening = false;
  const sharpen = async (light: Light) => {
    const made = scene;
    if (!made || sharpening || pictures.get(light)?.fine) return;
    if (made.gl.getParameter(made.gl.MAX_TEXTURE_SIZE) < 4096) return;
    sharpening = true;
    const call = (finer = new AbortController());
    try {
      // Reading, making room for it and filling it all wait for a hand that is still.
      const calm = async () => {
        while (!over && made === scene && performance.now() - steered < 700) await breath();
      };
      for (const part of ["slabs", "room"] as const) {
        await calm();
        if (call.signal.aborted) return;
        const bitmap = await image(`${light}-${part}.webp`, call.signal);
        await calm();
        if (over || made !== scene || call.signal.aborted) return bitmap.close();
        const hung = made.hang(bitmap, 16);
        // Never in the middle of a movement.
        for (let done = false; !done; ) {
          if (over || made !== scene) return;
          if (performance.now() - steered > 700) done = hung.step();
          await breath();
        }
        const picture = pictures.get(light);
        if (!picture || light !== now) {
          made.drop(hung.texture);
          return;
        }
        made.drop(picture[part]);
        picture[part] = hung.texture;
        if (part === "room") picture.fine = true;
        wake();
      }
      say({ kind: "fine" });
    } catch {
      /* The lighter copy stays. */
    } finally {
      sharpening = false;
      // The light may have changed while this one was being fetched.
      if (!over && made === scene && !next && slid === null && now !== light && now === wanted.light)
        setTimeout(() => void sharpen(now), 250);
    }
  };
  /** Only the light on the walls and the last one stay in memory. */
  const tidy = () => {
    for (const [light, picture] of pictures) {
      if (light === now || light === next) continue;
      scene?.drop(picture.room, picture.slabs, picture.sky);
      pictures.delete(light);
      coming.delete(light);
    }
  };

  /** Carries the light towards the hand, stopping at the edge of what has arrived so far. */
  const slide = (made: Scene, seconds: number): boolean => {
    const { slide: hand, light, calm } = wanted;
    if (slid === null) {
      if (hand === null) return false;
      const [a, b] = [LIGHTS.indexOf(now), next ? LIGHTS.indexOf(next) : -1];
      if (next && Math.abs(a - b) !== 1) {
        // Moonlight was turning straight into morning. Let it arrive, quickly, then follow.
        turn += seconds * 2;
        return false;
      }
      slid = next ? a + (b - a) * turn * turn * (3 - 2 * turn) : a;
      next = null;
      turn = 0;
    }
    const goal = hand ?? LIGHTS.indexOf(light);
    const far = (goal - slid) * (calm ? 1 : 1 - Math.exp(-16 * seconds));
    const to = Math.abs(goal - slid) < 0.002 ? goal : slid + Math.max(-0.5, Math.min(0.5, far));
    const up = to > slid;
    slid = to;
    for (const need of up ? [Math.floor(to), Math.ceil(to)] : [Math.ceil(to), Math.floor(to)])
      if (!pictures.has(LIGHTS[need])) {
        slid = up ? need - 1 : need + 1;
        void fetchLight(LIGHTS[need], made, 4).then(wake, () => {});
        break;
      }
    now = LIGHTS[Math.round(slid)];
    if (hand !== null || slid !== goal) return true;
    slid = null;
    now = light;
    for (const [other, call] of calls) if (other !== now) call.abort();
    tidy();
    setTimeout(() => void sharpen(now), 250);
    return false;
  };

  const paint = (at: number) => {
    const { width, height, density } = wanted;
    const most = Math.min(density, 2, Math.sqrt(MOST / (width * height)));
    const w = Math.max(1, Math.round(width * most * LEVELS[at]));
    const h = Math.max(1, Math.round(height * most * LEVELS[at]));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const [sx, sy] = [w / width, h / height];
    const pose = poseAt(width, height, wanted.walk, { x: x.value, z: z.value });
    scene!.draw(
      {
        width: w,
        height: h,
        focal: pose.focal * sx,
        x: pose.x * sx,
        y: pose.y * sy,
        eye: pose.eye,
        time,
        wind,
        turn: slid !== null ? slid % 1 : next ? turn * turn * (3 - 2 * turn) : 0,
      },
      pictures.get(slid !== null ? LIGHTS[Math.floor(slid)] : now)!,
      slid !== null ? pictures.get(LIGHTS[Math.ceil(slid)])! : next ? pictures.get(next)! : null,
    );
    return pose;
  };

  const tick = (at: number) => {
    frame = 0;
    if (over || !scene || !wanted.width) return;
    const here = pictures.get(now);
    if (!here) return;
    if (!scene.ready) return void (frame = soon(tick));
    if (paced && last && at - last < 12.5) return void (frame = soon(tick));
    try {
      const gap = last ? at - last : 16;
      const seconds = Math.min(0.05, Math.max(0.001, gap / 1000));
      const { calm, look, light } = wanted;

      const held = slide(scene, seconds);
      if (!held && light !== now && !next) {
        if (pictures.has(light)) {
          next = light;
          turn = calm ? 1 : 0;
        } else void fetchLight(light, scene, 4).then(wake, () => {});
      }
      if (next) {
        turn = calm ? 1 : Math.min(1, turn + seconds / TURN);
        if (turn >= 1) {
          now = next;
          next = null;
          turn = 0;
          tidy();
          if (light === now) setTimeout(() => void sharpen(now), 250);
        }
      }

      const sway = wanted.drift * Math.max(0, 1 - (at - steered < 2600 ? 1 : 0));
      const goal = calm
        ? { x: 0, z: 0 }
        : {
            x: (ease(look.x) + sway * Math.sin(time * 0.42)) * REACH.x,
            z: (-ease(look.y) + sway * 0.6 * Math.sin(time * 0.31 + 1)) * REACH.z,
          };
      follow(x, goal.x, seconds, at - steered < 2600 ? 9.5 : 1.6);
      follow(z, goal.z, seconds, at - steered < 2600 ? 9.5 : 1.6);
      if (calm) [x.value, z.value, x.speed, z.speed] = [0, 0, 0, 0];
      const moving =
        at - steered < 900 ||
        Math.abs(x.speed) + Math.abs(z.speed) > 0.05 ||
        Boolean(next) ||
        held ||
        (wanted.walk > 0 && wanted.walk < 1);
      if (!calm) {
        gust = 0.55 + 0.45 * Math.sin(at / 5300) * Math.sin(at / 3100 + 1);
        time += seconds;
        wind += seconds * (0.55 + gust);
      }

      // A steady shortfall softens the picture a step; one slow frame does not.
      if (moving && live && gap < 120) {
        recent.push(gap);
        if (recent.length >= 24) {
          const sorted = [...recent].sort((a, b) => a - b);
          const middle = sorted[12];
          if (!paced && sorted[4] < 11 && sorted[18] > 12) paced = true;
          else if (middle > 21 && level < LEVELS.length - 1) level += 1;
          recent = [];
        }
      } else if (!moving) recent = [];
      last = at;

      const pose = paint(moving ? level : 0);
      if (!live) {
        live = true;
        mark("first frame");
        say({ kind: "live", renderer: scene.renderer, ms: performance.now() - began, marks });
        setTimeout(() => void sharpen(now), 900);
      }
      const place = slid ?? LIGHTS.indexOf(now);
      const eye = pose.eye.map((v) => v.toFixed(4)).join(" ") + now + place.toFixed(2);
      if (eye !== told) {
        told = eye;
        say({ kind: "eye", eye: pose.eye, light: now, at: place });
      }
      if (!wanted.seen) {
        last = 0;
        return;
      }
      // Water, leaves and cloth go on moving, at a gentler pace once nobody is steering.
      if (moving) wake();
      else if (!calm) frame = soon((n) => ((frame = 0), n - last < 30 ? wake() : tick(n)));
      else last = 0;
    } catch {
      if (!scene?.gl.isContextLost()) end("failed");
    }
  };

  /** The first light to hang is whichever is wanted by then, not the one the page began with. */
  const opening = async (made: Scene) => {
    for (;;) {
      const asked = now;
      try {
        return await fetchLight(asked, made, 1);
      } catch (error) {
        // Called off on purpose, perhaps by going there and back again.
        const calledOff = (error as Error)?.name === "AbortError";
        if (over || made !== scene || (asked === now && !calledOff)) throw error;
      }
    }
  };
  const start = async () => {
    try {
      scene = createScene(canvas);
    } catch {
      return end("failed");
    }
    if (!scene) return end("unsupported");
    const made = scene;
    mark("context");
    try {
      const mesh = fetch(url("room.bin")).then((response) => {
        if (!response.ok) throw new Error("The room did not arrive");
        return response.arrayBuffer();
      });
      const [file, waves] = await Promise.all([mesh, image("waves.webp"), opening(made)]);
      if (over || made !== scene) return;
      made.furnish(file);
      const hung = made.hang(waves, 1, true);
      hung.step();
      made.ripple(hung.texture);
      mark("furnished");
      wake();
    } catch {
      if (!over && made === scene) end("failed");
    }
  };
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    cancel();
    scene = null;
    live = false;
    pictures.clear();
    forget(wanted.light);
    calls.forEach((call) => call.abort());
    calls.clear();
    coming.clear();
    next = null;
    slid = null;
    if (over) return;
    losses += 1;
    if (losses > 3) end("lost");
    else say({ kind: "lost" });
  });
  canvas.addEventListener("webglcontextrestored", () => {
    if (over || scene) return;
    now = wanted.light;
    told = "";
    level = 0;
    void start();
  });
  void start();

  return {
    show(request: Request) {
      if (request.look.x !== wanted.look.x || request.look.y !== wanted.look.y)
        steered = performance.now();
      if (request.light !== wanted.light) {
        if (!pictures.size) now = request.light;
        // While a hand is sliding, the lights either side are wanted too.
        if (request.slide === null && slid === null) forget(request.light);
      }
      wanted = request;
      wake();
    },
    /** Someone is about to ask for this light. */
    expect(light: Light) {
      if (scene && live && !pictures.has(light))
        void fetchLight(light, scene, 6).catch(() => {});
    },
    close() {
      if (over) return;
      over = true;
      cancel();
      finer?.abort();
      calls.forEach((call) => call.abort());
      scene?.dispose();
    },
  };
}
export type Engine = ReturnType<typeof openClinic>;

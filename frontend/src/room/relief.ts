// A photograph of the clinic that can be looked into. The camera took it one body at a time,
// each whole and lit by all the others, so when the eye moves, near things pass in front of
// far ones by the right amount and what comes out from behind them was really there.
import { clamp } from "../lib/motion.ts";
import taken from "./layers.json";

interface Taken {
  size: number[];
  sheet: number[];
  /** The lens as a share of the width, and one over the distance to the nearest thing. */
  lens: number;
  near: number;
  /** For each layer from the back: where it goes, how big it is, and where it is kept. */
  layers: number[][];
}
/**
 * Which distance stays put as the eye moves, and how far the eye may move, in metres.
 * `soft` where the camera left the water out of focus: ripples there would be a lie.
 */
const EYE: Record<string, { hold: number; reach: number; soft?: boolean }> = {
  desk: { hold: 0.5, reach: 0.04, soft: true },
  chair: { hold: 0.35, reach: 0.065 },
  book: { hold: 0.5, reach: 0.04, soft: true },
  close: { hold: 0.35, reach: 0.105 },
  closetall: { hold: 0.35, reach: 0.06 },
  wide: { hold: 0.35, reach: 0.14 },
  tall: { hold: 0.35, reach: 0.06 },
};
/**
 * How the eye travels: like a head turning, not like a cursor. It gathers way, arrives
 * without overshooting, and takes about a second and a half however fast the hand was.
 */
const PACE = 3.4;
/** How much of the look comes from the page going by, which moves it with or without a hand. */
const PASSING = { mouse: 0.42, touch: 1.15 };
/** The picture is held a little larger than its frame, so there is something at the edges to find. */
const LARGER = 1.08;
const MOST = 2_000_000;
const [ACROSS, DOWN] = [128, 100];

const V = `#version 300 es
precision highp float;
in vec2 at; uniform sampler2D facts; uniform vec4 on,kept; uniform vec3 row; uniform vec2 shift,middle; uniform float hold;
out vec2 spot,own;
void main(){ vec2 p=mix(on.xy,on.xy+on.zw,at); own=p; spot=mix(kept.xy,kept.xy+kept.zw,at);
  float near=textureLod(facts,vec2(clamp(p.x,.004,.996)/3.,(clamp(p.y,.006,.994)+row.x)/row.y),0.).r;
  p-=shift*(near-hold); p=middle+(p-middle)*${LARGER.toFixed(3)}; gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.); }`;
const F = `#version 300 es
precision highp float;
uniform sampler2D photo,facts; uniform vec4 kept; uniform vec3 row; uniform float time; in vec2 spot,own; out vec4 ink;
float fact(float k){ return texture(facts,vec2((clamp(own.x,.004,.996)+k)/3.,(clamp(own.y,.006,.994)+row.x)/row.y)).r; }
void main(){
  float water=row.z*smoothstep(.35,.9,fact(1.)), leaf=fact(2.);
  vec2 stir=leaf*vec2(sin(time*.9+own.x*15.+own.y*8.)+.5*sin(time*2.1+own.x*41.),.45*sin(time*1.3+own.x*27.+own.y*17.))*.0016;
  float w=sin(own.y*230.+time*1.1+sin(own.x*31.+time*.5)*1.7)*sin(own.x*61.-time*.8+own.y*47.)+.5*sin(own.y*390.-time*1.5+sin(own.x*23.-time*.3)*2.+own.x*34.);
  vec4 c=texture(photo,clamp(spot+(stir+water*vec2(w*.0007,w*.0004))*kept.zw,kept.xy,kept.xy+kept.zw));
  c.rgb*=1.+water*w*.045; ink=c; }`;

/** Room for the page to draw between one piece of work and the next. */
const breath = () => new Promise<void>((done) => setTimeout(done, 20));
const BAND = 640;

const picture = async (src: string, sort: PremultiplyAlpha) =>
  createImageBitmap(await (await fetch(src)).blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: sort,
  });

/** Lay a moving picture over `image`. Null when this screen can't, and the photograph stays. */
export async function relief(
  image: HTMLImageElement,
  name: string,
  sheet: string,
  facts: string,
  gone: () => void,
) {
  const shot = (taken as unknown as Record<string, Taken>)[name];
  const kind = name.replace(/^\w+-/, "");
  const { hold, reach, soft } = EYE[kind];
  const [wide, high] = shot.size;
  const [photo, fact] = await Promise.all([
    picture(sheet, "premultiply"),
    picture(facts, "none"),
    // Only so the still one is there first. It is no reason to give up on this one.
    image.decode().catch(() => {}),
  ]);
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, V],
    [gl.FRAGMENT_SHADER, F],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  // The driver is left to finish on its own time, and is only asked once it has.
  const apart = gl.getExtension("KHR_parallel_shader_compile");
  for (let tries = 0; apart && tries < 100; tries += 1) {
    if (gl.getProgramParameter(program, apart.COMPLETION_STATUS_KHR)) break;
    await breath();
  }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) ?? "");
  gl.useProgram(program);
  // One cloth of small squares is laid for every layer, and each corner knows how far off it is.
  const cloth: number[] = [];
  for (let y = 0; y < DOWN; y += 1)
    for (let x = 0; x < ACROSS; x += 1)
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]])
        cloth.push((x + dx) / ACROSS, (y + dy) / DOWN);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cloth), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "at");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const uniform = (key: string) => gl.getUniformLocation(program, key);
  for (const [unit, key, bitmap] of [
    [0, "photo", photo],
    [1, "facts", fact],
  ] as const) {
    const { width, height } = bitmap;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texStorage2D(gl.TEXTURE_2D, unit ? 1 : Math.floor(Math.log2(Math.max(width, height))) + 1, gl.RGBA8, width, height);
    // A band at a time, so nobody scrolling past feels it being hung.
    for (let top = 0; top < height; top += BAND) {
      if (top) await breath();
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, top, width, Math.min(BAND, height - top), gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    }
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, unit ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
    if (!unit) gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(uniform(key), unit);
  }
  photo.close();
  fact.close();
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.uniform1f(uniform("hold"), hold);
  const [shift, clock, middle, on, kept, row] = ["shift", "time", "middle", "on", "kept", "row"].map(uniform);
  const frame = image.parentElement!;

  let eye = { x: 0, y: 0 };
  let wish = { x: 0, y: 0 };
  let hand: { id: number; x: number; from: number } | null = null;
  /** Where the mouse is on the screen, kept because the page can move under a still hand. */
  let mouse: { x: number; y: number } | null = null;
  let speed = { x: 0, y: 0 };
  let noted = "";
  let [last, drawn, request, seen, lost] = [0, 0, 0, false, false];
  const draw = (now: number) => {
    const far = shot.lens * shot.near * reach;
    gl.uniform2f(shift, eye.x * far, (-eye.y * far * 0.5 * wide) / high);
    gl.uniform1f(clock, (now / 1000) % 1000);
    shot.layers.forEach(([x, y, w, h, u, v], k) => {
      gl.uniform4f(on, x / wide, y / high, w / wide, h / high);
      gl.uniform4f(kept, u / shot.sheet[0], v / shot.sheet[1], w / shot.sheet[0], h / shot.sheet[1]);
      gl.uniform3f(row, k, shot.layers.length, k || soft ? 0 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, cloth.length / 2);
    });
    drawn = now;
  };
  const fit = () => {
    const [width, height] = [frame.clientWidth, frame.clientHeight];
    if (!width || !height) return;
    const cover = Math.max(width / wide, height / high);
    // Grow about the same point of the photograph as the still one beneath does.
    const placed = getComputedStyle(image).objectPosition;
    const [px, py] = placed.split(" ").map((part) => parseFloat(part) / 100);
    canvas.style.objectPosition = placed;
    gl.uniform2f(
      middle,
      (width / 2 - (width - wide * cover) * px) / (wide * cover),
      (height / 2 - (height - high * cover) * py) / (high * cover),
    );
    const scale = cover * Math.min(devicePixelRatio, 2);
    const less = Math.min(1, scale, Math.sqrt(MOST / (wide * high)));
    const next = [Math.round(wide * less), Math.round(high * less)];
    if (canvas.width !== next[0] || canvas.height !== next[1]) {
      [canvas.width, canvas.height] = next;
      gl.viewport(0, 0, next[0], next[1]);
    }
    draw(performance.now());
  };
  const tick = (now: number) => {
    request = 0;
    if (!seen || document.hidden || lost) return;
    const since = Math.min(60, now - last);
    last = now;
    // A spring with no bounce, taken in short steps so a slow frame can't throw it.
    for (let left = since / 1000; left > 0; left -= 0.012) {
      const dt = Math.min(0.012, left);
      for (const axis of ["x", "y"] as const) {
        speed[axis] += ((wish[axis] - eye[axis]) * PACE * PACE - 2 * PACE * speed[axis]) * dt;
        eye[axis] += speed[axis] * dt;
      }
    }
    // Every refresh while the eye is moving; the water alone is happy with thirty a second.
    const moving =
      Math.abs(wish.x - eye.x) + Math.abs(wish.y - eye.y) + Math.abs(speed.x) + Math.abs(speed.y) > 0.004;
    if (moving || now - drawn > 32) draw(now);
    // Written down once it has come to rest, for the checks.
    const rested = moving ? "" : eye.x.toFixed(1);
    if (rested !== noted) frame.dataset.eye = noted = rested;
    request = requestAnimationFrame(tick);
  };
  const wake = () => {
    if (request || !seen || document.hidden || lost) return;
    last = performance.now();
    request = requestAnimationFrame(tick);
  };
  /** A mouse looks into the picture it is on. The page going by moves every one of them. */
  const aim = () => {
    if (!seen || hand) return;
    const box = frame.getBoundingClientRect();
    const by = clamp((box.top + box.height / 2 - innerHeight / 2) / innerHeight, -1, 1);
    const pass = mouse ? PASSING.mouse : PASSING.touch;
    const [x, y] = mouse
      ? [(mouse.x - box.left) / box.width, (mouse.y - box.top) / box.height]
      : [0.5, 0.5];
    const on = mouse && x >= 0 && x <= 1 && y >= 0 && y <= 1;
    wish = {
      x: clamp((on ? (x * 2 - 1) * 0.9 : 0) + by * pass, -1, 1),
      y: clamp((on ? (1 - y * 2) * 0.6 : 0) - by * 0.6, -1, 1),
    };
  };
  const moved = (event: PointerEvent) => {
    if (event.pointerType === "mouse") {
      mouse = { x: event.clientX, y: event.clientY };
      // Whatever was said before, a picture with a hand on it is in sight.
      if (!seen && event.target instanceof Node && frame.contains(event.target)) {
        seen = true;
        wake();
      }
      aim();
    } else if (hand?.id === event.pointerId)
      wish = {
        ...wish,
        x: clamp(hand.from - ((event.clientX - hand.x) / frame.clientWidth) * 2, -1, 1),
      };
  };
  const down = (event: PointerEvent) => {
    if (event.pointerType !== "mouse")
      hand = { id: event.pointerId, x: event.clientX, from: eye.x };
  };
  const up = (event: PointerEvent) => {
    if (hand?.id !== event.pointerId) return;
    hand = null;
    aim();
  };
  const left = () => {
    if (mouse) mouse = { x: -1, y: -1 };
    aim();
  };
  const failed = () => {
    lost = true;
    canvas.remove();
    delete frame.dataset.live;
    gone();
  };
  const watch = new IntersectionObserver((entries) => {
    // A busy page is told "hidden" and "in sight" together. The first of them is old news, and
    // believing it left the picture asleep in front of somebody.
    seen = entries.at(-1)!.isIntersecting;
    aim();
    wake();
  });
  const size = new ResizeObserver(fit);
  addEventListener("pointermove", moved, { passive: true });
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
  addEventListener("scroll", aim, { passive: true });
  document.documentElement.addEventListener("pointerleave", left);
  document.addEventListener("visibilitychange", wake);
  frame.addEventListener("pointerdown", down);
  canvas.addEventListener("webglcontextlost", failed);
  fit();
  frame.append(canvas);
  frame.dataset.live = "";
  watch.observe(frame);
  size.observe(frame);
  return () => {
    lost = true;
    cancelAnimationFrame(request);
    watch.disconnect();
    size.disconnect();
    removeEventListener("pointermove", moved);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", up);
    removeEventListener("scroll", aim);
    document.documentElement.removeEventListener("pointerleave", left);
    document.removeEventListener("visibilitychange", wake);
    frame.removeEventListener("pointerdown", down);
    canvas.removeEventListener("webglcontextlost", failed);
    canvas.remove();
    delete frame.dataset.live;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
}

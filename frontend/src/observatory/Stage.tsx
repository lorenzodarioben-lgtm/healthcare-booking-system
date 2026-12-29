// The glass and everything that touches it. One projection places the slab, the light
// paths, the labels and the type, and they are all drawn in the same frame.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import glassAvif from "../art/objects/glass.avif";
import glassWebp from "../art/objects/glass.webp";
import { clamp, glide, reveal, useReducedMotion } from "../lib/motion.ts";
import {
  blend,
  CORNER,
  lens,
  THICK,
  type Lens,
  type Vec,
  type View,
} from "./camera.ts";
import type { Glass, Light } from "./glass.ts";
import { STILL } from "./still.ts";
import type { Box, Path, Point, Scene } from "./story.ts";

type Px = [number, number];

const round = (value: number) => Math.round(value * 10) / 10;
const draw = (points: Px[], close = false) =>
  points
    .map(([x, y], at) => `${at ? "L" : "M"}${round(x)} ${round(y)}`)
    .join("") + (close ? "Z" : "");

/** A smooth line through its points, measured so any part of it can be lit. */
function curve(points: Px[], before?: Px, after?: Px) {
  const line: Px[] = [];
  const steps = 22;
  for (let at = 0; at < points.length - 1; at += 1) {
    const [a, b, c, d] = [
      points[at - 1] ?? before ?? points[at],
      points[at],
      points[at + 1],
      points[at + 2] ?? after ?? points[at + 1],
    ];
    for (let step = at ? 1 : 0; step <= steps; step += 1) {
      const t = step / steps;
      line.push(
        [0, 1].map(
          (axis) =>
            0.5 *
            (2 * b[axis] +
              (c[axis] - a[axis]) * t +
              (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t * t +
              (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t * t * t),
        ) as Px,
      );
    }
  }
  const lengths = [0];
  for (let at = 1; at < line.length; at += 1)
    lengths.push(
      lengths[at - 1] +
        Math.hypot(
          line[at][0] - line[at - 1][0],
          line[at][1] - line[at - 1][1],
        ),
    );
  const whole = lengths.at(-1)!;
  const at = (share: number): Px => {
    const want = share * whole;
    const next = Math.max(
      1,
      lengths.findIndex((length) => length >= want - 1e-6),
    );
    const t =
      (want - lengths[next - 1]) / (lengths[next] - lengths[next - 1] || 1);
    return [
      line[next - 1][0] + (line[next][0] - line[next - 1][0]) * t,
      line[next - 1][1] + (line[next][1] - line[next - 1][1]) * t,
    ];
  };
  return {
    at,
    part: (from: number, to: number) =>
      to - from < 0.001
        ? ""
        : draw([
            at(from),
            ...line.filter(
              (_, index) =>
                lengths[index] > from * whole && lengths[index] < to * whole,
            ),
            at(to),
          ]),
  };
}

/** A half-hour’s footprint at one height. */
function footprint(start: number, height: number): Vec[] {
  const out: Vec[] = [];
  for (const [sx, sz, turn] of [
    [1, 1, 0],
    [-1, 1, 1],
    [-1, -1, 2],
    [1, -1, 3],
  ])
    for (let step = 0; step <= 6; step += 1) {
      const angle = ((turn + step / 6) * Math.PI) / 2;
      out.push([
        start + 1 + sx * (1 - CORNER) + Math.cos(angle) * CORNER,
        height,
        sz * (1 - CORNER) + Math.sin(angle) * CORNER,
      ]);
    }
  return out;
}
function hull(points: Px[]): Px[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Px[]) => {
    const out: Px[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0)
          break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}
const solid = (seen: Lens, start: number, lift: number) => {
  const top = footprint(start, lift + THICK).map(seen.project);
  return {
    top: draw(top, true),
    all: draw(
      hull([...top, ...footprint(start, lift).map(seen.project)]),
      true,
    ),
  };
};

const place = (seen: Lens, point: Point, width: number, height: number): Px =>
  "on" in point
    ? seen.project(point.on)
    : [point.x * width, Math.min(point.y * height, height - 47)]; // answers always have room below

function useSize(ref: { current: HTMLElement | null }) {
  const [size, setSize] = useState<Px>([0, 0]);
  useLayoutEffect(() => {
    const measure = () => {
      const { clientWidth, clientHeight } = ref.current!;
      setSize((old) =>
        old[0] === clientWidth && old[1] === clientHeight
          ? old
          : [clientWidth, clientHeight],
      );
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  return size;
}

/** The camera walks to a new view. What it shows on arrival never depends on the walk. */
function useView(target: View, still: boolean) {
  const [, seen] = useState(0);
  const from = useRef(target);
  const to = useRef(target);
  const share = useRef(1);
  const travel = useRef(
    glide(1, (value) => ((share.current = value), seen((n) => n + 1))),
  );
  const now = blend(from.current, to.current, share.current);
  useLayoutEffect(() => {
    if (to.current === target) return;
    from.current = blend(from.current, to.current, share.current);
    to.current = target;
    share.current = 0;
    travel.current.set(0);
    travel.current.to(1, still ? 0 : 820, undefined, reveal);
  }, [target]);
  useEffect(() => () => travel.current.stop(), []);
  return now;
}

/** A small, slow answer to a fine pointer. It stops asking for frames once it settles. */
function useLean(ref: { current: HTMLElement | null }, on: boolean) {
  const [lean, setLean] = useState<Px>([0, 0]);
  useEffect(() => {
    if (!on) return setLean([0, 0]);
    let want: Px = [0, 0];
    let have: Px = [0, 0];
    let frame = 0;
    let last = 0;
    const step = (now: number) => {
      const ease = 1 - Math.exp(-Math.min(50, now - last) / 170);
      last = now;
      have = [
        have[0] + (want[0] - have[0]) * ease,
        have[1] + (want[1] - have[1]) * ease,
      ];
      const there = Math.hypot(want[0] - have[0], want[1] - have[1]) < 0.004;
      if (there) have = want;
      setLean(have);
      frame = there ? 0 : requestAnimationFrame(step);
    };
    const wake = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const box = ref.current!.getBoundingClientRect();
      want = [
        ((event.clientX - box.left) / box.width) * 2 - 1,
        ((event.clientY - box.top) / box.height) * 2 - 1,
      ];
      wake();
    };
    const leave = () => ((want = [0, 0]), wake());
    const node = ref.current!;
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerleave", leave);
    };
  }, [on]);
  return lean;
}

export function Stage({
  scene,
  still,
  label,
  marks,
  onDraw,
}: {
  scene: Scene;
  still: boolean;
  label: string;
  marks: { at: number; text: string }[];
  /** Drawing the light through the glass by hand, as a share of the whole story. */
  onDraw: (share: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const glass = useRef<Glass | null>(null);
  const cost = useRef({
    last: 0,
    total: 0,
    frames: 0,
    density: Math.min(devicePixelRatio || 1, 2),
  });
  const calm = useReducedMotion();
  // "still" shows the photograph and drawn shapes; "live" shows the glass itself.
  const [mode, setMode] = useState<"waiting" | "live" | "still">(
    still ? "still" : "waiting",
  );
  const [width, height] = useSize(box);
  const view = useView(scene.view, calm);
  const lean = useLean(box, mode === "live" && !calm);

  // The glass can be worked directly. A finger has to be going sideways first, so the page
  // still scrolls under it.
  const [drawing, setDrawing] = useState(false);
  const hand = useRef<{ id: number; x: number; y: number; on: boolean } | null>(
    null,
  );
  const drop = () => {
    hand.current = null;
    setDrawing(false);
  };

  useEffect(() => {
    if (still) return setMode("still");
    const node = canvas.current!;
    let gone = false;
    const make = async () => {
      try {
        const { createGlass } = await import("./glass.ts");
        if (gone) return;
        const made = createGlass(node);
        glass.current = made;
        await made.prepare();
        if (!gone) setMode("live");
      } catch {
        glass.current = null;
        if (!gone) setMode("still");
      }
    };
    const lost = (event: Event) => {
      event.preventDefault();
      glass.current = null;
      setMode("still");
    };
    const restored = () => void make();
    node.addEventListener("webglcontextlost", lost);
    node.addEventListener("webglcontextrestored", restored);
    void make();
    return () => {
      gone = true;
      node.removeEventListener("webglcontextlost", lost);
      node.removeEventListener("webglcontextrestored", restored);
      glass.current?.dispose();
      glass.current = null;
    };
  }, [still]);

  const eye: View = {
    ...view,
    turn: view.turn + lean[0] * 0.035,
    rise: view.rise - lean[1] * 0.022,
  };
  const seen = width ? lens(eye, width, height) : null;
  const paths = seen
    ? scene.paths.map((path) => {
        const put = (point: Point) => place(seen, point, width, height);
        const drawn = curve(
          path.points.map(put),
          path.before && put(path.before),
          path.after && put(path.after),
        );
        return { path, drawn, tip: drawn.at(Math.max(path.to, 0.0001)) };
      })
    : [];

  // The sheet of light stands exactly where the request it came with has got to.
  let cut = scene.light.cut;
  const rider = paths.find(
    ({ path }) => path.carries && path.to > 0 && path.to < 1,
  );
  if (seen && rider) {
    const { path, tip } = rider;
    const height = path.id.startsWith("win") ? THICK * (1 - path.to) : THICK;
    const [x, , z] = seen.unproject(tip[0], tip[1], height);
    cut = [cut[0], cut[1], x * cut[0] + z * cut[1], cut[3]];
  }

  useLayoutEffect(() => {
    if (mode !== "live" || !glass.current || !seen) return;
    const lights: Light["a"][] = [];
    for (const { path, tip } of paths) {
      if (!path.head) continue;
      const [x, y, z] = seen.unproject(tip[0], tip[1], THICK * 0.55);
      const outside = Math.max(Math.abs(x), Math.abs(z)) - 1;
      const strength = Math.min(1, Math.max(0, 1 - outside / 0.45)) * 0.75;
      const light: Light["a"] = [x, y, z, strength];
      if (path.tone === "amber") lights[1] = light;
      else if (!lights[0]) lights[0] = light;
      else lights[1] = light;
    }
    const none: Light["a"] = [0, 0, 0, 0];
    glass.current.draw(
      {
        ...scene.light,
        cut,
        view: eye,
        a: lights[0] ?? none,
        b: lights[1] ?? none,
        lean,
      },
      width,
      height,
      cost.current.density,
    );
    // Give up sharpness before smoothness, and the live glass before a slow page.
    const now = performance.now();
    const spent = now - cost.current.last;
    cost.current.last = now;
    if (spent > 400) return;
    cost.current.total += spent;
    cost.current.frames += 1;
    if (cost.current.frames < 24) return;
    const each = cost.current.total / cost.current.frames;
    cost.current.total = cost.current.frames = 0;
    if (each < 24) return;
    if (cost.current.density > 0.7) cost.current.density *= 0.72;
    else if (each > 70) setMode("still");
  });

  const flat = Math.abs(view.turn - Math.PI / 4) > 0.01; // the photograph only knows one view
  const ruler = scene.ruler > 0 && seen;
  const from = seen?.project([-1, THICK, 0]) ?? [0, 0];
  const wide = seen ? seen.project([1, THICK, 0])[0] - from[0] : 0;
  return (
    <div
      class="glass"
      ref={box}
      data-mode={mode}
      data-drawing={drawing || undefined}
      onPointerDown={(event) => {
        if (event.button || hand.current) return;
        hand.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          on: false,
        };
      }}
      onPointerMove={(event) => {
        const held = hand.current;
        if (held?.id !== event.pointerId) return;
        const by = event.clientX - held.x;
        if (!held.on) {
          if (Math.abs(by) < 6) return;
          if (Math.abs(event.clientY - held.y) > Math.abs(by)) return drop();
          held.on = true;
          box.current!.setPointerCapture(event.pointerId);
          setDrawing(true);
        }
        held.x = event.clientX;
        onDraw(by / width);
      }}
      onPointerUp={drop}
      onPointerCancel={drop}
      onLostPointerCapture={(event) => {
        // A finger is first held by whatever it landed on. That one letting go is no release.
        if (event.target === event.currentTarget) drop();
      }}
      style={{ "--unit": `${round(Math.abs(wide))}px` }}
    >
      <picture
        class="glass__still"
        hidden={mode === "live" || flat}
        aria-hidden="true"
      >
        <source type="image/avif" srcset={glassAvif} />
        <img
          src={glassWebp}
          alt=""
          decoding="async"
          style={seen ? stillAt(seen) : undefined}
        />
      </picture>
      <canvas
        key={String(still)}
        ref={canvas}
        aria-hidden="true"
        hidden={mode === "still"}
      />
      {seen && (
        <svg
          class="glass__lines"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={label}
        >
          {mode !== "live" &&
            flat &&
            [0, ...(scene.light.second > 0.01 ? [2] : [])].map((shift) => (
              <Slab
                key={shift}
                seen={seen}
                start={shift - 1}
                shown={shift ? scene.light.second : 1}
              />
            ))}
          {mode !== "live" && !flat && scene.light.seal > 0 && (
            <Seal
              seen={seen}
              shown={scene.light.seal}
              answer={scene.light.answer}
            />
          )}
          {mode !== "live" && cut[3] > 0.02 && <Sheet seen={seen} cut={cut} />}
          {ruler && (
            <Ruler seen={seen} width={width} marks={marks} edge={scene.edge} />
          )}
          {scene.shared && scene.shared.shown > 0 && (
            <Shared seen={seen} {...scene.shared} />
          )}
          {scene.boxes
            .filter((item) => item.shown > 0.002)
            .map((item) => (
              <Asked key={item.id} seen={seen} box={item} />
            ))}
          {paths.map(({ path, drawn, tip }) => (
            <Beam key={path.id} path={path} drawn={drawn} tip={tip} />
          ))}
        </svg>
      )}
      {seen &&
        scene.faces
          .filter((face) => face.shown > 0)
          .map((face) => {
            const [x, y] = seen.project(face.at);
            return (
              <span
                key={face.at[0]}
                class="glass__time sign"
                style={{
                  transform: `translate(${round(x)}px, ${round(y)}px) translate(-50%, -54%)`,
                  opacity: face.shown,
                }}
              >
                {face.text}
              </span>
            );
          })}
      {seen &&
        scene.boxes
          .filter((item) => item.shown > 0.002)
          .map((item) => {
            const [x, y] = seen.project([
              item.start + 1,
              item.lift + THICK,
              -1,
            ]);
            return (
              <span
                key={item.id}
                class={`tag tag--box tag--${item.tone}`}
                style={{
                  transform: `translate(${round(x)}px, ${round(y)}px) translate(-50%, -135%)`,
                  opacity: item.shown,
                }}
              >
                {item.label}
              </span>
            );
          })}
      {seen &&
        scene.tags
          .filter((tag) => tag.shown > 0)
          .map((tag) => {
            const [x, y] = place(seen, tag.at, width, height);
            return (
              <span
                key={tag.id}
                class={`tag tag--${tag.kind} tag--${tag.tone}`}
                data-lost={tag.lost || undefined}
                style={{
                  left: `${round(x)}px`,
                  top: `${round(y)}px`,
                  opacity: tag.shown,
                }}
              >
                {tag.text}
                {tag.detail && <small>{tag.detail}</small>}
                {tag.key && <Key name={tag.key} />}
              </span>
            );
          })}
    </div>
  );
}

/** The key keeps one shape wherever it turns up, so the eye can match it. */
export function Key({ name }: { name: string }) {
  const number = Number(name.split("-")[1]) || 1;
  const teeth =
    number % 2
      ? "M9 6h11M15 6v3.5M19 6v2.5"
      : "M9 6h11M13 6v2.5M16 6v3.5M19 6v3.5";
  return (
    <small class="key">
      <svg
        viewBox="0 0 22 12"
        width="22"
        height="12"
        fill="none"
        stroke="currentColor"
        stroke-width="1.4"
        aria-hidden="true"
      >
        <circle cx="5" cy="6" r="3.6" />
        <path d={teeth} />
      </svg>
      key {number}
    </small>
  );
}

function stillAt(seen: Lens) {
  const left = seen.project([-1 + CORNER * 0.3, THICK, 1 - CORNER * 0.3]);
  const right = seen.project([1 - CORNER * 0.3, THICK, -1 + CORNER * 0.3]);
  const scale = (right[0] - left[0]) / (STILL.right - STILL.left);
  const top = left[1] - STILL.middle * scale;
  return {
    width: `${STILL.width * scale}px`,
    height: `${STILL.height * scale}px`,
    transform: `translate(${left[0] - STILL.left * scale}px, ${top}px)`,
  };
}

function Beam({
  path,
  drawn,
  tip,
}: {
  path: Path;
  drawn: ReturnType<typeof curve>;
  tip: Px;
}) {
  const d = drawn.part(path.from, path.to);
  const amber = path.tone === "amber";
  return (
    <g
      class={`beam beam--${path.tone}`}
      data-faint={path.faint || undefined}
      data-broken={path.broken || undefined}
    >
      {d && <path class="beam__glow" d={d} />}
      {d && <path class="beam__core" d={d} />}
      {path.head && path.to > 0 && (
        <g transform={`translate(${round(tip[0])} ${round(tip[1])})`}>
          <circle class="beam__halo" r="13" />
          {amber ? (
            <path class="beam__head" d="M0-5.5 5.5 0 0 5.5-5.5 0Z" />
          ) : (
            <circle class="beam__head" r="4.25" />
          )}
        </g>
      )}
    </g>
  );
}

/** The sheet of light, drawn as its four edges when the glass itself isn’t live. */
function Sheet({ seen, cut }: { seen: Lens; cut: Light["cut"] }) {
  const [nx, nz, far, shown] = cut;
  const [ax, az] = [-nz, nx];
  // How wide the slab is where the sheet stands: exact for a square, near enough at a corner.
  const inside = (reach: number) =>
    Math.max(Math.abs(nx * far + ax * reach), Math.abs(nz * far + az * reach)) <
    0.985;
  let reach = 0;
  while (reach < 1.5 && inside(reach + 0.02)) reach += 0.02;
  // Waiting at the far corner it has not entered the glass yet.
  if (reach < 0.2) return null;
  const at = (side: number, height: number) =>
    seen.project([
      nx * far + ax * reach * side,
      height,
      nz * far + az * reach * side,
    ]);
  return (
    <path
      class="sheet"
      opacity={Math.min(1, shown)}
      d={draw([at(-1, THICK), at(1, THICK), at(1, 0), at(-1, 0)], true)}
    />
  );
}

/** The mark of the visit, drawn on the still picture as the live glass would show it. */
function Seal({
  seen,
  shown,
  answer,
}: {
  seen: Lens;
  shown: number;
  answer: number;
}) {
  const [x, y] = seen.project([0.332, 0, 0.332]);
  const wide = (seen.project([0.484, 0, 0.18])[0] - x) / 37;
  const ring = answer * (1 - answer) * 4;
  return (
    <g
      class="seal"
      transform={`translate(${round(x)} ${round(y)}) scale(${Math.abs(wide)} ${Math.abs(wide) * 0.68})`}
      opacity={shown * (0.55 + 0.45 * answer)}
    >
      <path d="M-35 0a35 35 0 0 1 70 0M-25 0a25 25 0 0 1 50 0M-37 5h74M-23 12h46" />
      <path class="seal__sun" d="M-17 0a17 17 0 0 1 34 0Z" />
      {ring > 0.01 && <circle r={43 + answer * 40} opacity={ring * 0.6} />}
    </g>
  );
}

function Slab({
  seen,
  start,
  shown,
}: {
  seen: Lens;
  start: number;
  shown: number;
}) {
  const { top, all } = solid(seen, start, 0);
  return (
    <g class="slab" opacity={shown}>
      <path d={all} />
      <path d={top} />
    </g>
  );
}

function Asked({ seen, box }: { seen: Lens; box: Box }) {
  const { top, all } = solid(seen, box.start, box.lift);
  return (
    <g class={`asked asked--${box.tone}`} opacity={box.shown}>
      <path class="asked__all" d={all} />
      <path class="asked__top" d={top} />
    </g>
  );
}

/** The minutes two visits would both need. */
function Shared({
  seen,
  from,
  to,
  shown,
}: {
  seen: Lens;
  from: number;
  to: number;
  shown: number;
}) {
  const corner = ([x, z]: Px) => seen.project([x, THICK + 0.012, z]);
  const face = (
    [
      [from, -0.96],
      [to, -0.96],
      [to, 0.96],
      [from, 0.96],
    ] as Px[]
  ).map(corner);
  const lines: string[] = [];
  for (let at = 1; at < 12; at += 1) {
    const z = -0.96 + (at / 12) * 1.92;
    lines.push(draw([corner([from, z]), corner([to, z - 0.16])]));
  }
  return (
    <g class="shared" opacity={shown}>
      <path d={draw(face, true)} />
      <path d={lines.join("")} />
    </g>
  );
}

function Ruler({
  seen,
  width,
  marks,
  edge,
}: {
  seen: Lens;
  width: number;
  marks: { at: number; text: string }[];
  edge: number;
}) {
  const z = 1.42;
  const at = (x: number, deep: number) => seen.project([x, 0, z + deep]);
  const [first, last] = [marks[0].at, marks.at(-1)!.at];
  const ticks: string[] = [draw([at(first, 0), at(last, 0)])];
  for (let x = first; x <= last + 0.001; x += 1 / 3)
    ticks.push(draw([at(x, 0), at(x, 0.07)]));
  for (const mark of marks)
    ticks.push(draw([at(mark.at, 0), at(mark.at, 0.2)]));
  return (
    <g class="ruler">
      <path d={ticks.join("")} />
      {marks.map((mark) => {
        const [x, y] = at(mark.at, 0.27);
        return (
          <text
            key={mark.at}
            x={round(clamp(x, 18, width - 18))}
            y={round(y)}
            dy="0.8em"
            text-anchor="middle"
            data-edge={(edge > 0.5 && mark.at === 1) || undefined}
          >
            {mark.text}
          </text>
        );
      })}
      {edge > 0 && (
        <path
          class="ruler__glow"
          opacity={edge}
          d={draw([
            seen.project([1, 0, 1]),
            seen.project([1, THICK, 1]),
            seen.project([1, THICK, -1]),
          ])}
        />
      )}
      {edge > 0 && (
        <path
          class="ruler__edge"
          opacity={edge}
          d={draw([
            at(1, 0.2),
            at(1, -0.42),
            seen.project([1, THICK, 1]),
            seen.project([1, THICK, -1]),
          ])}
        />
      )}
    </g>
  );
}

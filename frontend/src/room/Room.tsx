import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { reducedMotion } from "../lib/motion.ts";
import type { Request } from "./engine.ts";
import { lean, sight } from "./lean.ts";
import { light as mood, type Light } from "./light.ts";
import { openLive, type Live } from "./live.ts";
import { COVER, cutOf, frameOf, type Cut } from "./survey.ts";
import { cues, stage } from "./stage.ts";
import { still } from "./stills.ts";

type Mode = "still" | "live";
const thrifty = () =>
  (navigator as { connection?: { saveData?: boolean } }).connection?.saveData ===
  true;

/**
 * One stay in the clinic. A page kept by the browser for the Back button gives up its
 * graphics when it is left, and is furnished again if somebody returns to it.
 */
export function Room() {
  const [stay, setStay] = useState(0);
  useEffect(() => {
    const back = (event: PageTransitionEvent) =>
      event.persisted && setStay((count) => count + 1);
    addEventListener("pageshow", back);
    return () => removeEventListener("pageshow", back);
  }, []);
  return <Place key={stay} />;
}

/**
 * The clinic. A picture taken by the same eye is there from the first paint. The place
 * itself starts at the same moment, and takes over in exactly the same position.
 */
function Place() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>("still");
  const [shown, setShown] = useState<Light>(mood.now);
  const [size, setSize] = useState({ width: innerWidth, height: innerHeight });
  const cut: Cut = cutOf(size.width, size.height);

  useLayoutEffect(() => {
    const node = box.current!;
    const measure = () =>
      setSize((old) =>
        old.width === node.clientWidth && old.height === node.clientHeight
          ? old
          : { width: node.clientWidth, height: node.clientHeight },
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const node = box.current!;
    let live: Live | null = null;
    let closed = false;
    let visible = true;
    let noted: { eye: number[]; light: Light; at: number } | null = null;
    let noting: ReturnType<typeof setTimeout> | undefined;
    const request = (): Request => ({
      width: node.clientWidth,
      height: node.clientHeight,
      density: devicePixelRatio || 1,
      look: lean.now,
      drift: matchMedia("(pointer: coarse)").matches ? 0.5 : 0.16,
      walk: cues(stage.progress).walk,
      light: mood.now,
      slide: mood.at,
      calm: reducedMotion(),
      seen: visible && !document.hidden,
    });
    const tell = () => live?.show(request());

    const refuse = (why: string) => {
      live?.close();
      live = null;
      node.dataset.gone = why;
      setMode("still");
    };
    if (thrifty()) node.dataset.gone = "thrift";
    else if (typeof WebGL2RenderingContext !== "function")
      node.dataset.gone = "unsupported";
    else
      try {
        live = openLive(canvas.current!, request(), (report) => {
          if (closed) return;
          if (report.kind === "live") {
            node.dataset.took = String(Math.round(report.ms));
            node.dataset.renderer = report.renderer;
            node.dataset.marks = JSON.stringify(report.marks);
            delete node.dataset.gone;
            setMode("live");
          } else if (report.kind === "eye") {
            sight.at(report.eye as [number, number, number]);
            // Where the visitor is really standing, written down now and then for the checks.
            const first = !noted;
            noted = report;
            noting ??= setTimeout(() => {
              noting = undefined;
              node.dataset.eye = noted!.eye.map((v) => v.toFixed(4)).join(" ");
              node.dataset.light = noted!.light;
              node.dataset.at = noted!.at.toFixed(2);
            }, first ? 0 : 90);
          } else if (report.kind === "fine") node.dataset.fine = "";
          else if (report.kind === "lost") {
            node.dataset.gone = "lost";
            setMode("still");
          } else refuse(report.why);
        });
      } catch {
        refuse("failed");
      }

    const leave = () => {
      live?.close(true);
      live = null;
    };
    addEventListener("pagehide", leave);
    const observer = new ResizeObserver(tell);
    observer.observe(node);
    const seen = new IntersectionObserver((entries) => {
      visible = entries.at(-1)!.isIntersecting;
      tell();
    });
    seen.observe(node);
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    document.addEventListener("visibilitychange", tell);
    calm.addEventListener("change", tell);
    const offs = [
      lean.watch(tell),
      stage.watch(tell),
      mood.watch((next) => {
        // The picture underneath is out of sight, so it waits until the light has settled.
        if (mood.at === null || node.dataset.mode !== "live") setShown(next);
        tell();
      }),
      mood.onSlide(() => {
        if (mood.at === null) setShown(mood.now);
        tell();
      }),
      mood.onExpect((next) => live?.expect(next)),
    ];
    return () => {
      closed = true;
      clearTimeout(noting);
      observer.disconnect();
      seen.disconnect();
      removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", tell);
      calm.removeEventListener("change", tell);
      offs.forEach((off) => off());
      live?.close();
    };
  }, []);

  const { scale, at } = frameOf(size.width, size.height);
  const [left, bottom, right, top] = COVER[cut];
  return (
    <div class="room" ref={box} data-mode={mode} aria-hidden="true">
      <picture key={shown + cut}>
        <source type="image/avif" srcset={still(`${shown}-${cut}`, "avif")} />
        <img
          class="room__still"
          src={still(`${shown}-${cut}`)}
          alt=""
          decoding="sync"
          fetchpriority="high"
          style={{
            width: `${(right - left) * scale}px`,
            height: `${(top - bottom) * scale}px`,
            transform: `translate(${size.width / 2 + (left - at[0]) * scale}px, ${size.height / 2 - (top - at[1]) * scale}px)`,
          }}
        />
      </picture>
      <canvas class="room__light" ref={canvas} />
    </div>
  );
}

/** Lets a hand on the page move the visitor about: a pointer anywhere, or a sideways finger. */
export function useLean(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let from: { x: number; id: number } | null = null;
    const move = (event: PointerEvent) => {
      if (event.pointerType === "mouse" || event.pointerType === "pen")
        lean.to(
          (event.clientX / innerWidth) * 2 - 1,
          (event.clientY / innerHeight) * 2 - 1,
        );
      else if (from?.id === event.pointerId)
        lean.to(((from.x - event.clientX) / innerWidth) * 2.6, 0);
    };
    const down = (event: PointerEvent) => {
      if (
        event.pointerType === "touch" &&
        event.isPrimary &&
        (event.target as Element).closest?.("[data-look]")
      )
        from = { x: event.clientX, id: event.pointerId };
    };
    const up = (event: PointerEvent) => {
      if (from?.id !== event.pointerId) return;
      from = null;
      lean.rest();
    };
    const away = () => lean.rest();
    const out = (event: PointerEvent) => event.relatedTarget || away();
    addEventListener("pointermove", move, { passive: true });
    addEventListener("pointerdown", down, { passive: true });
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    document.addEventListener("pointerout", out);
    addEventListener("blur", away);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerdown", down);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      document.removeEventListener("pointerout", out);
      removeEventListener("blur", away);
      away();
    };
  }, [active]);
}

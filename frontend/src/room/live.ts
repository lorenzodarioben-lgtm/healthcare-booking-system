// Chooses where the clinic is drawn: in a worker, or on the page where there is no other way.
import type { Engine, Report, Request } from "./engine.ts";
import type { Light } from "./light.ts";

export interface Live {
  show(request: Request): void;
  expect(light: Light): void;
  /** `now` is for a page that is being left, where nothing later will run. */
  close(now?: boolean): void;
}

export function openLive(
  canvas: HTMLCanvasElement,
  request: Request,
  say: (report: Report) => void,
): Live {
  let closed = false;
  if (typeof Worker === "function" && "transferControlToOffscreen" in canvas) {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<Report>) => closed || say(data);
    worker.onerror = () => closed || say({ kind: "gone", why: "failed" });
    const surface = canvas.transferControlToOffscreen();
    worker.postMessage({ kind: "open", canvas: surface, request }, [surface]);
    return {
      show: (next) => worker.postMessage({ kind: "show", request: next }),
      expect: (light) => worker.postMessage({ kind: "expect", light }),
      close(now) {
        closed = true;
        if (now) return worker.terminate();
        worker.postMessage({ kind: "close" });
        // A worker that is busy or stuck is not waited for.
        setTimeout(() => worker.terminate(), 1500);
      },
    };
  }
  let engine: Engine | null = null;
  let latest = request;
  import("./engine.ts").then(
    ({ openClinic }) => {
      if (!closed) engine = openClinic(canvas, latest, (report) => closed || say(report));
    },
    () => closed || say({ kind: "gone", why: "failed" }),
  );
  return {
    show(next) {
      latest = next;
      engine?.show(next);
    },
    expect: (light) => engine?.expect(light),
    close() {
      closed = true;
      engine?.close();
    },
  };
}

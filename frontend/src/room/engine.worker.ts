import { openClinic, type Engine, type Request } from "./engine.ts";
import type { Light } from "./light.ts";

const port = self as unknown as {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: MessageEvent<Order>) => void) | null;
};
export type Order =
  | { kind: "open"; canvas: OffscreenCanvas; request: Request }
  | { kind: "show"; request: Request }
  | { kind: "expect"; light: Light }
  | { kind: "close" };

let engine: Engine | null = null;
port.onmessage = ({ data }) => {
  if (data.kind === "open")
    engine = openClinic(data.canvas, data.request, (report) => port.postMessage(report));
  else if (data.kind === "show") engine?.show(data.request);
  else if (data.kind === "expect") engine?.expect(data.light);
  else {
    engine?.close();
    port.close();
  }
};

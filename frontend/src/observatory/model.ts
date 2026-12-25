export interface ObservatoryPhase {
  at: number;
  id: string;
  label: string;
  kind: "observed" | "explanation";
  headline: string;
  detail: string;
}

export interface ObservatoryHop {
  id: string;
  label: string;
  role: string;
  observed: string;
  ifFailed: string;
}

export interface ObservatoryScenario {
  id: "concurrency" | "idempotency" | "outbox" | "request-flow";
  number: string;
  tag: string;
  title: string;
  titleItalic: string;
  slotLabel: string;
  slotTime: string;
  summary: string;
  provenance: "test-fixture-replay" | "recorded-isolated-run" | "illustrative-simulation";
  provenanceLabel: string;
  command: string;
  invariant: string;
  persistedCount: number;
  correlationId?: string;
  outcomes?: Record<string, unknown>;
  hops?: ObservatoryHop[];
  phases: ObservatoryPhase[];
}

export function clampProgress(value: number) {
  return Math.min(1, Math.max(0, value));
}

// Single deterministic rendering model shared by visual stage, captions, and trace inspector.
// Reversing progress strictly reverses active phase, beam reach, and outcome reveal.
export function activePhaseIndex(phases: ObservatoryPhase[], progress: number): number {
  const t = clampProgress(progress);
  let active = 0;
  for (let i = 0; i < phases.length; i += 1) {
    if (t >= phases[i].at - 0.001) active = i;
  }
  return active;
}

export function stageMetrics(progress: number) {
  const t = clampProgress(progress);
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  return {
    progress: t,
    // Incoming trajectories from A and B reach the glass prism between 0.05 and 0.42
    inboundA: clamp01((t - 0.02) / 0.34),
    inboundB: clamp01((t - 0.08) / 0.36),
    // Lock/contention flash peaks around 0.38 - 0.65
    lockGlow: clamp01((t - 0.28) / 0.24),
    // Outbound resolution beams travel from glass to outcome capsules between 0.58 and 0.92
    outboundA: clamp01((t - 0.54) / 0.32),
    outboundB: clamp01((t - 0.68) / 0.26),
    // Outcome badges reveal cleanly at the end
    badgeA: clamp01((t - 0.74) / 0.16),
    badgeB: clamp01((t - 0.84) / 0.16)
  };
}

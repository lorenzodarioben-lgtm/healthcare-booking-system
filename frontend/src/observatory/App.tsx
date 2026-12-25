import { useEffect, useRef, useState } from "preact/hooks";
import tracesData from "./traces.json";
import { activePhaseIndex, clampProgress, type ObservatoryScenario } from "./model";
import { GlassStage } from "./GlassStage";
import { ArrowUpRightIcon, ChevronLeftIcon, ChevronRightIcon, HarbourMark, PauseIcon, PlayIcon, ReplayIcon } from "../shared/Icons";

const scenarios = tracesData.scenarios as ObservatoryScenario[];
const PLAY_DURATION_MS = 5200;

function storyFromLocation(): ObservatoryScenario["id"] {
  if (typeof window === "undefined") return "concurrency";
  const fromQuery = new URLSearchParams(window.location.search).get("story");
  const fromHash = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  const candidate = fromQuery || fromHash;
  const hit = scenarios.find((s) => s.id === candidate);
  return hit ? hit.id : "concurrency";
}

export function App() {
  const [scenarioId, setScenarioId] = useState<ObservatoryScenario["id"]>(() => storyFromLocation());
  const [progress, setProgress] = useState<number>(1);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [traceOpen, setTraceOpen] = useState<boolean>(false);
  const [selectedHopId, setSelectedHopId] = useState<string>("proxy");

  const scenario = scenarios.find((s) => s.id === scenarioId) ?? scenarios[0];
  const phaseIdx = activePhaseIndex(scenario.phases, progress);
  const activePhase = scenario.phases[phaseIdx];

  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const playerRef = useRef({ scenario, phaseIdx, progress, playing });
  playerRef.current = { scenario, phaseIdx, progress, playing };

  // Keep selected hop synced with the active phase on Story 4 (request-flow)
  useEffect(() => {
    const hop = scenario.hops?.[phaseIdx];
    if (hop) setSelectedHopId(hop.id);
  }, [scenario.id, phaseIdx]);

  // Keep scenario in sync with URL hash navigation (#concurrency, #idempotency, #outbox, #request-flow)
  useEffect(() => {
    const onHash = () => {
      const nextId = storyFromLocation();
      setPlaying(false);
      setScenarioId(nextId);
      setProgress(1);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Reversible deterministic rAF playback loop (respects prefers-reduced-motion)
  useEffect(() => {
    if (!playing) {
      lastFrameRef.current = null;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      return;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      const nextIdx = (playerRef.current.phaseIdx + 1) % playerRef.current.scenario.phases.length;
      setProgress(playerRef.current.scenario.phases[nextIdx].at);
      setPlaying(false);
      return;
    }

    const tick = (now: number) => {
      if (lastFrameRef.current !== null) {
        const dt = now - lastFrameRef.current;
        setProgress((prev) => {
          const next = prev + (dt * speed) / PLAY_DURATION_MS;
          if (next >= 1) {
            setPlaying(false);
            return 1;
          }
          return next;
        });
      }
      lastFrameRef.current = now;
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, speed]);

  // Keyboard shortcuts for player (Space, Left/Right, Home/End) — bound once
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "BUTTON" || target.tagName === "A")) return;
      const current = playerRef.current;
      if (event.key === " ") {
        event.preventDefault();
        if (current.playing) setPlaying(false);
        else {
          if (current.progress >= 0.99) setProgress(0);
          setPlaying(true);
        }
      } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        setPlaying(false);
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const nextIdx = Math.min(current.scenario.phases.length - 1, Math.max(0, current.phaseIdx + delta));
        setProgress(current.scenario.phases[nextIdx].at);
      } else if (event.key === "Home") {
        event.preventDefault();
        setPlaying(false);
        setProgress(0);
      } else if (event.key === "End") {
        event.preventDefault();
        setPlaying(false);
        setProgress(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function replay() {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setPlaying(false);
      setProgress(scenario.phases[0]?.at ?? 0);
      return;
    }
    setProgress(0);
    setPlaying(true);
  }

  function togglePlay() {
    if (playing) {
      setPlaying(false);
    } else {
      if (progress >= 0.99) setProgress(0);
      setPlaying(true);
    }
  }

  function step(delta: -1 | 1) {
    setPlaying(false);
    const nextIdx = Math.min(scenario.phases.length - 1, Math.max(0, phaseIdx + delta));
    setProgress(scenario.phases[nextIdx].at);
  }

  function selectScenario(id: ObservatoryScenario["id"]) {
    setPlaying(false);
    setScenarioId(id);
    setProgress(1);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `#${id}`);
    }
    const next = scenarios.find((s) => s.id === id);
    if (next?.hops?.[0]) setSelectedHopId(next.hops[0].id);
  }

  const activeHop = scenario.hops?.find((h) => h.id === selectedHopId) ?? scenario.hops?.[0] ?? null;

  return (
    <div class="obs-shell">
      <a href="#main-content" class="skip-link">
        Skip to Booking Observatory
      </a>

      <header class="obs-header">
        <div class="obs-brand">
          <a href="/" class="wordmark">
            <HarbourMark size={38} />
            <span class="wordmark-text">Harbour Health</span>
          </a>
          <span class="obs-brand-sep" aria-hidden="true" />
          <span class="obs-brand-sub">Booking Observatory</span>
        </div>

        <div class="obs-header-right">
          <span class="obs-pill">{scenario.provenanceLabel}</span>
          <a href="/" class="obs-exit">
            Exit
            <ArrowUpRightIcon size={16} />
          </a>
        </div>
      </header>

      <nav class="obs-story-bar" role="tablist" aria-label="Observatory stories">
        {scenarios.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            class="obs-story-tab"
            aria-selected={item.id === scenario.id}
            onClick={() => selectScenario(item.id)}
          >
            {item.number} · {item.title} {item.titleItalic}
          </button>
        ))}
      </nav>

      <main id="main-content" class="obs-stage">
        <div>
          <div class="obs-tag">
            {scenario.number} / {scenario.tag}
          </div>
          <h1 class="obs-title">
            {scenario.title}
            <br />
            <em>{scenario.titleItalic}</em>
          </h1>
          <p class="obs-slot-line tnum">{scenario.slotLabel}</p>
          <p class="obs-summary">{scenario.summary}</p>

          <div class="obs-actions">
            <button type="button" class="obs-btn-sun" onClick={replay}>
              <ReplayIcon size={18} />
              Replay
            </button>
            <button type="button" class="obs-link" aria-expanded={traceOpen} onClick={() => setTraceOpen((v) => !v)}>
              {traceOpen ? "Hide trace" : "View trace"}
              <ArrowUpRightIcon size={16} />
            </button>
          </div>

          <div class="obs-caption-box" role="status" aria-live="polite">
            <div class="obs-caption-meta" data-kind={activePhase.kind}>
              <span>{activePhase.label}</span>
              <span>·</span>
              <span>{activePhase.kind === "observed" ? "Observed in harness" : "Mechanism explanation"}</span>
            </div>
            <strong>{activePhase.headline}</strong>
            <p>{activePhase.detail}</p>
          </div>
        </div>

        <div class="obs-visual-wrap">
          <GlassStage scenario={scenario} progress={progress} />

          {scenario.hops && (
            <>
              <div class="hop-strip" role="group" aria-label="Inspect request hop">
                {scenario.hops.map((hop, idx) => (
                  <button
                    key={hop.id}
                    type="button"
                    class="hop-btn"
                    aria-pressed={activeHop?.id === hop.id}
                    onClick={() => {
                      setPlaying(false);
                      setSelectedHopId(hop.id);
                      setProgress(scenario.phases[idx]?.at ?? 1);
                    }}
                  >
                    <strong>{hop.label}</strong>
                    <span>{hop.role}</span>
                  </button>
                ))}
              </div>
              {activeHop && (
                <div class="obs-caption-box" style={{ width: "100%", maxWidth: "680px", marginTop: "10px" }}>
                  <strong>{activeHop.label} — {activeHop.role}</strong>
                  <p>{activeHop.observed}</p>
                  <p style={{ marginTop: "6px", color: "var(--sun)" }}>If it fails: {activeHop.ifFailed}</p>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {/* Reversible Timeline Transport */}
      <section class="obs-transport" aria-label="Replay controls">
        <div class="obs-transport-inner">
          <div class="obs-transport-btns">
            <button type="button" class="obs-icon-btn" aria-label={playing ? "Pause replay" : "Play replay"} onClick={togglePlay}>
              {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
            </button>
            <button type="button" class="obs-icon-btn" aria-label="Previous step" onClick={() => step(-1)}>
              <ChevronLeftIcon size={18} />
            </button>
            <button type="button" class="obs-icon-btn" aria-label="Next step" onClick={() => step(1)}>
              <ChevronRightIcon size={18} />
            </button>
          </div>

          <div class="obs-scrubber">
            <div class="obs-track-wrap">
              <input
                type="range"
                class="obs-range"
                aria-label="Seek replay timeline"
                aria-valuetext={`${activePhase.label}: ${activePhase.headline}`}
                min={0}
                max={100}
                step={1}
                value={Math.round(progress * 100)}
                onInput={(e) => {
                  setPlaying(false);
                  setProgress(clampProgress(Number((e.currentTarget as HTMLInputElement).value) / 100));
                }}
              />
              <div class="obs-track-line">
                <div class="obs-track-fill" style={{ width: `${progress * 100}%` }} />
                <div class="obs-track-thumb" style={{ left: `${progress * 100}%` }} />
              </div>
            </div>

            <div class="obs-phase-labels">
              {scenario.phases.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  class="obs-phase-btn"
                  aria-current={idx === phaseIdx ? "step" : undefined}
                  onClick={() => {
                    setPlaying(false);
                    setProgress(p.at);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <button
              type="button"
              class="obs-icon-btn tnum"
              style={{ width: "auto", padding: "0 14px", fontSize: "0.86rem" }}
              aria-label={`Playback speed ${speed}x, click to change`}
              onClick={() => setSpeed((s) => (s === 0.5 ? 1 : s === 1 ? 2 : 0.5))}
            >
              {speed}×
            </button>
          </div>
        </div>
      </section>

      {/* First-class Engineering Trace & Plain-Text Transcript */}
      {traceOpen && (
        <section class="obs-trace-drawer" aria-label="Trace and provenance inspector">
          <div class="obs-trace-grid">
            <div>
              <h2 style={{ margin: "0 0 12px", fontFamily: "var(--font-serif)", fontWeight: 420, fontSize: "1.45rem" }}>
                Step-by-step trace & transcript
              </h2>
              <ol class="obs-trace-list">
                {scenario.phases.map((p, idx) => (
                  <li
                    key={p.id}
                    class="obs-trace-row"
                    data-active={idx === phaseIdx ? "true" : "false"}
                    tabIndex={0}
                    onClick={() => {
                      setPlaying(false);
                      setProgress(p.at);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setPlaying(false);
                        setProgress(p.at);
                      }
                    }}
                  >
                    <div class="obs-caption-meta" data-kind={p.kind}>
                      <span class="tnum">0{idx + 1}</span>
                      <span>{p.label}</span>
                      <span>·</span>
                      <span>{p.kind}</span>
                    </div>
                    <strong>{p.headline}</strong>
                    <p style={{ margin: "4px 0 0", fontSize: "0.86rem", color: "rgba(250, 248, 241, 0.78)" }}>{p.detail}</p>
                  </li>
                ))}
              </ol>
            </div>

            <aside class="obs-provenance-card">
              <h3 style={{ margin: 0, fontFamily: "var(--font-serif)", fontWeight: 450, fontSize: "1.25rem" }}>
                Provenance & invariant
              </h3>
              <div>
                <strong>Source type:</strong> {scenario.provenanceLabel} (zero live writes performed when replaying in the browser).
              </div>
              <div>
                <strong>Persisted visit count asserted:</strong> <span class="tnum">{scenario.persistedCount}</span>
              </div>
              <div>
                <strong>Invariant:</strong> {scenario.invariant}
              </div>
              <div>
                <strong>Reproduce locally:</strong>
                <code>{scenario.command}</code>
              </div>
              <div style={{ fontSize: "0.8rem", color: "rgba(250, 248, 241, 0.65)" }}>
                Trace generated {new Date(tracesData.generatedAt).toISOString().slice(0, 10)} using synthetic fixtures against the actual Express routes, idempotency store, outbox dispatcher, and notification delivery store. No real patient records, logs, or credentials are included.
              </div>
            </aside>
          </div>
        </section>
      )}
    </div>
  );
}

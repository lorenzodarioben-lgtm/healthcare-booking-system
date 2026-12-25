import { useRef, useState } from "preact/hooks";
import { ANCHORS, DAWN, DUSK, clampLight, dayProgress, isNight, minutesAtAngle, nearestAnchor, rimAngle } from "../lib/light";
import { clock, timeLabel } from "../lib/time";
import { RoomPlates } from "../shared/RoomPlates";
import { ArrowRightIcon, ArrowUpRightIcon, DawnGlyph, DuskGlyph, HarbourMark, NoonGlyph } from "../shared/Icons";
import type { Account } from "../lib/types";

export function Hero({
  minutes,
  onMinutesChange,
  onFindTime,
  onOpenVisits,
  onOpenAuth,
  account
}: {
  minutes: number;
  onMinutesChange: (minutes: number) => void;
  onFindTime: () => void;
  onOpenVisits: () => void;
  onOpenAuth: () => void;
  account: Account | null;
}) {
  const rimRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState(false);

  const night = isNight(minutes);
  const { figures, meridiem } = clock(minutes);
  const progress = dayProgress(minutes);
  const activeAnchor = nearestAnchor(minutes);

  // Arch rim coordinate system (matches .aperture-stage geometry with clean sun foot clearance)
  const vbW = 1000;
  const vbH = 532;
  const cx = 500;
  const cy = 516;
  const rx = 478;
  const ry = 486;
  const angle = rimAngle(minutes);
  const sunX = cx + rx * Math.cos(angle);
  const sunY = cy - ry * Math.sin(angle);

  function scrubFromPointer(clientX: number, clientY: number) {
    const svg = rimRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * vbW;
    const y = ((clientY - rect.top) / rect.height) * vbH;
    // Normalize ellipse into circle coordinates for true angle mapping
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    onMinutesChange(clampLight(minutesAtAngle(dx, dy, 5)));
  }

  function onRimPointerDown(event: PointerEvent) {
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    setDragging(true);
    scrubFromPointer(event.clientX, event.clientY);
  }

  function onRimPointerMove(event: PointerEvent) {
    if (!dragging) return;
    scrubFromPointer(event.clientX, event.clientY);
  }

  function onRimPointerUp(event: PointerEvent) {
    if (!dragging) return;
    setDragging(false);
    try {
      (event.currentTarget as Element).releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture already ended
    }
  }

  // Rim tick marks along the outer arch
  const rimTicks = [];
  for (let i = 0; i <= 24; i += 1) {
    const a = Math.PI * (1 - i / 24);
    const major = i % 8 === 0;
    const rIn = major ? 0.975 : 0.986;
    const rOut = major ? 1.022 : 1.012;
    rimTicks.push({
      x1: cx + rx * rIn * Math.cos(a),
      y1: cy - ry * rIn * Math.sin(a),
      x2: cx + rx * rOut * Math.cos(a),
      y2: cy - ry * rOut * Math.sin(a),
      major
    });
  }

  // Horizontal scale ticks
  const scaleTicks = [];
  for (let i = 0; i <= 24; i += 1) {
    const pct = (i / 24) * 100;
    const major = i % 8 === 0;
    scaleTicks.push({ pct, major });
  }

  return (
    <section class="hero-stage" data-night={night ? "true" : "false"} aria-label="Harbour Health daylight room">
      <header class="site-header">
        <a href="#top" class="wordmark" aria-label="Harbour Health home">
          <HarbourMark size={40} />
          <span class="wordmark-text">Harbour Health</span>
        </a>

        <nav class="site-nav" aria-label="Primary navigation">
          <a href="#our-team">Our team</a>
          <a href="#the-clinic">The clinic</a>
          {account && (
            <button type="button" class="site-nav-btn" onClick={onOpenVisits}>
              My visits
            </button>
          )}
        </nav>

        <div class="site-header-actions">
          {account ? (
            <button type="button" class="account-chip" onClick={onOpenVisits} aria-label={`Signed in as ${account.fullName || account.email}, view visits`}>
              <span class="account-chip-avatar" aria-hidden="true">
                {(account.fullName || account.email).slice(0, 2).toUpperCase()}
              </span>
              <span>{account.fullName?.split(" ")[0] || "Visits"}</span>
            </button>
          ) : (
            <button type="button" class="btn btn-quiet hero-signin-btn" onClick={onOpenAuth}>
              Sign in
            </button>
          )}
          <button type="button" class="btn btn-primary btn-pill site-header-book" onClick={onFindTime}>
            Book a visit
            <ArrowUpRightIcon size={16} />
          </button>
        </div>
      </header>

      <div class="hero-inner">
        <div class="hero-masthead">
          <h1 class="hero-title">
            A window
            <br />
            in <em>your day.</em>
          </h1>

          <div class="hero-lead">
            <p>Find a clinician and a time that suits you at our Melbourne clinic on the bay.</p>
            <div class="hero-cta-row">
              <button type="button" class="btn btn-primary btn-pill btn-lg" onClick={onFindTime}>
                Find a time
                <ArrowRightIcon size={18} />
              </button>
              <a href="#our-team" class="btn-link">
                Meet the team
              </a>
            </div>
          </div>
        </div>

        <div class="aperture-stage">
          {/* Engraved arch rim — dragging the sun along the arch scrubs Melbourne daylight */}
          <svg
            ref={rimRef}
            class="aperture-rim-svg"
            viewBox={`0 0 ${vbW} ${vbH}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {/* Outer whisper arch */}
            <path
              d={`M ${cx - rx - 18} ${cy} A ${rx + 18} ${ry + 18} 0 0 1 ${cx + rx + 18} ${cy}`}
              fill="none"
              stroke="currentColor"
              stroke-opacity="0.18"
              stroke-width="1"
              vector-effect="non-scaling-stroke"
            />
            {/* Primary dial arch */}
            <path
              d={`M ${cx - rx} ${cy} A ${rx} ${ry} 0 0 1 ${cx + rx} ${cy}`}
              fill="none"
              stroke="currentColor"
              stroke-opacity="0.46"
              stroke-width="1.35"
              vector-effect="non-scaling-stroke"
            />
            {/* Wide invisible pointer hit area along the arch */}
            <path
              class="aperture-rim-hit"
              d={`M ${cx - rx} ${cy} A ${rx} ${ry} 0 0 1 ${cx + rx} ${cy}`}
              fill="none"
              stroke="transparent"
              stroke-width="46"
              onPointerDown={onRimPointerDown}
              onPointerMove={onRimPointerMove}
              onPointerUp={onRimPointerUp}
              onPointerCancel={onRimPointerUp}
            />
            {/* Graduated arch ticks */}
            {rimTicks.map((tick, idx) => (
              <line
                key={idx}
                x1={tick.x1}
                y1={tick.y1}
                x2={tick.x2}
                y2={tick.y2}
                stroke="currentColor"
                stroke-opacity={tick.major ? "0.65" : "0.34"}
                stroke-width={tick.major ? "1.6" : "1"}
                vector-effect="non-scaling-stroke"
              />
            ))}
            {/* Luminous apricot sun riding the arch rim */}
            <g
              class="aperture-sun-handle"
              transform={`translate(${sunX.toFixed(1)}, ${sunY.toFixed(1)})`}
              onPointerDown={onRimPointerDown}
              onPointerMove={onRimPointerMove}
              onPointerUp={onRimPointerUp}
              onPointerCancel={onRimPointerUp}
            >
              <circle r="24" fill="var(--sun)" opacity={dragging ? "0.34" : "0.22"} />
              <circle r="11" fill="var(--sun)" stroke="var(--hero-bg)" stroke-width="2.5" />
            </g>
          </svg>

          <div class="aperture-frame">
            <RoomPlates minutes={minutes} variant="arch" sizes="(max-width: 720px) 92vw, 880px" />
          </div>
        </div>
      </div>

      {/* Daylight instrument baseline */}
      <div class="daylight-foot">
        <div class="daylight-foot-inner">
          <div class="daylight-readout">
            {minutes < 690 ? <DawnGlyph /> : minutes < 1050 ? <NoonGlyph size={24} /> : <DuskGlyph />}
            <div>
              <div class="daylight-clock tnum" data-testid="hero-clock">
                {figures}
                <small>{meridiem}</small>
              </div>
              <span class="daylight-meta">Melbourne · Light preview</span>
            </div>
          </div>

          <div class="daylight-scale-wrap">
            <div class="daylight-slider-track">
              <input
                type="range"
                class="daylight-range"
                aria-label="Preview Melbourne daylight in the clinic room"
                aria-valuetext={`${timeLabel(minutes)}, ${activeAnchor.name} light preview`}
                min={DAWN}
                max={DUSK}
                step={5}
                value={minutes}
                onInput={(event) => onMinutesChange(Number((event.currentTarget as HTMLInputElement).value))}
              />
              <svg class="daylight-scale-svg" viewBox="0 0 600 28" preserveAspectRatio="none" aria-hidden="true">
                <line x1="0" y1="14" x2="600" y2="14" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.2" />
                {scaleTicks.map((tick, idx) => (
                  <line
                    key={idx}
                    x1={(tick.pct / 100) * 600}
                    y1={tick.major ? 7 : 10}
                    x2={(tick.pct / 100) * 600}
                    y2={tick.major ? 21 : 18}
                    stroke="currentColor"
                    stroke-opacity={tick.major ? "0.7" : "0.38"}
                    stroke-width={tick.major ? "1.3" : "1"}
                  />
                ))}
                <circle cx={progress * 600} cy="14" r="7.5" fill="var(--sun)" stroke="var(--hero-bg)" stroke-width="2" />
              </svg>
            </div>

            <div class="daylight-anchors" role="group" aria-label="Jump to time of day">
              {ANCHORS.map((anchor) => (
                <button
                  key={anchor.plate}
                  type="button"
                  class="daylight-anchor-btn"
                  aria-pressed={activeAnchor.plate === anchor.plate}
                  onClick={() => onMinutesChange(anchor.minutes)}
                >
                  {anchor.name}
                </button>
              ))}
            </div>
          </div>

          <div class="daylight-hint-tag">
            Drag the sun or scale
            <br />
            <span style={{ opacity: 0.78 }}>Preview only · no slot held</span>
          </div>
        </div>
      </div>
    </section>
  );
}

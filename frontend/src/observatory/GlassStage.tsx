import { stageMetrics, type ObservatoryScenario } from "./model";

// Bevelled isometric optical glass slab & luminous request trajectories.
// Driven solely by normalized progress t in [0, 1] so play, pause, seek, and reverse
// stay mathematically deterministic with zero side effects.
export function GlassStage({ scenario, progress }: { scenario: ObservatoryScenario; progress: number }) {
  const m = stageMetrics(progress);

  const labels = (() => {
    if (scenario.id === "concurrency") {
      return {
        slipA: "A",
        slipB: "B",
        glassText: scenario.slotTime,
        outALabel: "A",
        outACode: "201",
        outAState: "Booked",
        outBLabel: "B",
        outBCode: "409",
        outBState: "Conflict"
      };
    }
    if (scenario.id === "idempotency") {
      return {
        slipA: "1",
        slipB: "2",
        glassText: m.badgeB > 0.5 ? "1 visit" : scenario.slotTime,
        outALabel: "1",
        outACode: "201",
        outAState: "Saved #1",
        outBLabel: "2",
        outBCode: "201",
        outBState: "Replayed #1"
      };
    }
    if (scenario.id === "outbox") {
      return {
        slipA: "DB",
        slipB: "MQ",
        glassText: m.lockGlow > 0.4 && m.outboundB < 0.4 ? "Pending" : scenario.slotTime,
        outALabel: "DB",
        outACode: "201",
        outAState: "Committed",
        outBLabel: "MQ",
        outBCode: "1×",
        outBState: "Delivered"
      };
    }
    return {
      slipA: "REQ",
      slipB: "ID",
      glassText: scenario.slotTime,
      outALabel: "DB",
      outACode: "201",
      outAState: "Persisted",
      outBLabel: "LOG",
      outBCode: "OK",
      outBState: "Correlated"
    };
  })();

  const pathALen = 230;
  const pathBLen = 230;
  const outALen = 170;
  const outBLen = 170;

  // Perspective grid lines
  const gridLines = [];
  for (let i = -4; i <= 4; i += 1) {
    const ox = i * 52;
    gridLines.push({ x1: 350 + ox - 240, y1: 270 - 115, x2: 350 + ox + 240, y2: 270 + 115 });
    gridLines.push({ x1: 350 + ox + 240, y1: 270 - 115, x2: 350 + ox - 240, y2: 270 + 115 });
  }

  return (
    <svg
      class="obs-glass-svg"
      viewBox="0 0 700 490"
      role="img"
      aria-label={`${scenario.title} ${scenario.titleItalic} — interactive visual state at ${Math.round(progress * 100)}%`}
    >
      <defs>
        {/* Mint & Apricot optical glows */}
        <filter id="glow-mint" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="5.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="glow-sun" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="soft-shadow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="16" />
        </filter>

        {/* Glass top surface gradient (deep translucent bay emerald + warm apricot reflection) */}
        <linearGradient id="glass-top" x1="15%" y1="10%" x2="88%" y2="85%">
          <stop offset="0%" stop-color="#19423a" stop-opacity="0.72" />
          <stop offset="48%" stop-color="#2c594f" stop-opacity="0.52" />
          <stop offset="76%" stop-color="#ffad68" stop-opacity={0.18 + m.lockGlow * 0.24} />
          <stop offset="100%" stop-color="#0d312a" stop-opacity="0.82" />
        </linearGradient>

        {/* Bevel rim highlight */}
        <linearGradient id="glass-rim" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#aeedca" stop-opacity="0.82" />
          <stop offset="45%" stop-color="#faf8f1" stop-opacity="0.92" />
          <stop offset="75%" stop-color="#ffad68" stop-opacity="0.95" />
          <stop offset="100%" stop-color="#aeedca" stop-opacity="0.55" />
        </linearGradient>

        {/* Glass thickness side face */}
        <linearGradient id="glass-side" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#4e7c71" stop-opacity="0.65" />
          <stop offset="50%" stop-color="#faf8f1" stop-opacity="0.45" />
          <stop offset="100%" stop-color="#ffad68" stop-opacity="0.55" />
        </linearGradient>

        {/* Ivory appointment slip paper */}
        <linearGradient id="slip-paper" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#faf8f1" />
          <stop offset="100%" stop-color="#e4decb" />
        </linearGradient>

        {/* Brass pedestal */}
        <linearGradient id="brass" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#5d4c34" />
          <stop offset="50%" stop-color="#c9a56b" />
          <stop offset="100%" stop-color="#4f402a" />
        </linearGradient>

        {/* Subtle arch reflection clip inside glass top */}
        <clipPath id="glass-face-clip">
          <path d="M 350 156 L 542 232 Q 560 240 542 248 L 350 324 L 158 248 Q 140 240 158 232 Z" />
        </clipPath>
      </defs>

      {/* Perspective dotted coordinate plane */}
      <g opacity="0.22" stroke="#aeedca" stroke-width="0.7" stroke-dasharray="2 8">
        {gridLines.map((l, idx) => (
          <line key={idx} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
        ))}
      </g>

      {/* Diffuse light pools beneath the glass tile */}
      <ellipse
        cx="275"
        cy="312"
        rx="120"
        ry="46"
        fill="#aeedca"
        opacity={0.07 + m.inboundA * 0.14}
        filter="url(#soft-shadow)"
      />
      <ellipse
        cx="440"
        cy="302"
        rx="120"
        ry="46"
        fill="#ffad68"
        opacity={0.06 + m.inboundB * 0.16}
        filter="url(#soft-shadow)"
      />

      {/* STANDING APPOINTMENT SLIP A (Left) */}
      <g transform="translate(178, 34)">
        {/* Brass stand */}
        <rect x="-4" y="88" width="76" height="12" rx="4" fill="url(#brass)" />
        {/* Slip card with slight perspective */}
        <path
          d="M 4 8 L 62 0 L 66 88 L 8 92 Z"
          fill="url(#slip-paper)"
          stroke={m.inboundA > 0.05 ? "#aeedca" : "#c0cac0"}
          stroke-width={m.inboundA > 0.05 ? "1.6" : "1"}
        />
        <text x="35" y="42" text-anchor="middle" fill="#092f2a" font-family="Newsreader, Georgia, serif" font-size="28" font-weight="500">
          {labels.slipA}
        </text>
        <line x1="20" y1="56" x2="50" y2="54" stroke="#46645c" stroke-width="1.6" stroke-linecap="round" />
        <line x1="22" y1="65" x2="48" y2="63" stroke="#46645c" stroke-width="1.4" stroke-linecap="round" opacity="0.7" />
        <line x1="24" y1="74" x2="44" y2="72" stroke="#46645c" stroke-width="1.4" stroke-linecap="round" opacity="0.5" />
      </g>

      {/* STANDING APPOINTMENT SLIP B (Right) */}
      <g transform="translate(454, 34)">
        <rect x="-4" y="88" width="76" height="12" rx="4" fill="url(#brass)" />
        <path
          d="M 8 0 L 66 8 L 62 92 L 4 88 Z"
          fill="url(#slip-paper)"
          stroke={m.inboundB > 0.05 ? "#ffad68" : "#c0cac0"}
          stroke-width={m.inboundB > 0.05 ? "1.6" : "1"}
        />
        <text x="35" y="42" text-anchor="middle" fill="#092f2a" font-family="Newsreader, Georgia, serif" font-size="28" font-weight="500">
          {labels.slipB}
        </text>
        <line x1="20" y1="54" x2="50" y2="56" stroke="#46645c" stroke-width="1.6" stroke-linecap="round" />
        <line x1="22" y1="63" x2="48" y2="65" stroke="#46645c" stroke-width="1.4" stroke-linecap="round" opacity="0.7" />
        <line x1="24" y1="72" x2="44" y2="74" stroke="#46645c" stroke-width="1.4" stroke-linecap="round" opacity="0.5" />
      </g>

      {/* INBOUND LUMINOUS TRAJECTORIES (Base guide + animated glowing progress) */}
      <path d="M 212 134 C 212 168, 326 164, 346 188" fill="none" stroke="#aeedca" stroke-opacity="0.2" stroke-width="2" />
      <path
        d="M 212 134 C 212 168, 326 164, 346 188"
        fill="none"
        stroke="#aeedca"
        stroke-width="3"
        stroke-linecap="round"
        stroke-dasharray={pathALen}
        stroke-dashoffset={pathALen * (1 - m.inboundA)}
        filter="url(#glow-mint)"
      />

      <path d="M 488 134 C 488 168, 374 164, 354 188" fill="none" stroke="#ffad68" stroke-opacity="0.2" stroke-width="2" />
      <path
        d="M 488 134 C 488 168, 374 164, 354 188"
        fill="none"
        stroke="#ffad68"
        stroke-width="3"
        stroke-linecap="round"
        stroke-dasharray={pathBLen}
        stroke-dashoffset={pathBLen * (1 - m.inboundB)}
        filter="url(#glow-sun)"
      />

      {/* BEVELLED OPTICAL GLASS TILE */}
      <g>
        {/* Ground shadow */}
        <path
          d="M 350 184 L 552 262 L 350 350 L 148 262 Z"
          fill="#020f0c"
          opacity="0.78"
          filter="url(#soft-shadow)"
        />
        {/* Thick glass lower rim / side wall */}
        <path
          d="M 148 242 L 148 262 Q 148 269 158 273 L 350 349 L 542 273 Q 552 269 552 262 L 552 242 L 350 324 Z"
          fill="url(#glass-side)"
          stroke="url(#glass-rim)"
          stroke-width="1.2"
        />
        {/* Glass top face */}
        <path
          d="M 350 156 L 542 232 Q 560 240 542 248 L 350 324 L 158 248 Q 140 240 158 232 Z"
          fill="url(#glass-top)"
          stroke="url(#glass-rim)"
          stroke-width="2"
        />
        {/* Ghost reflection of the Melbourne clinic window arch inside the glass */}
        <g clip-path="url(#glass-face-clip)" opacity="0.32">
          <path d="M 225 275 A 125 90 0 0 1 475 275" fill="none" stroke="#faf8f1" stroke-width="1.5" />
          <line x1="350" y1="180" x2="350" y2="295" stroke="#faf8f1" stroke-width="1" />
          <line x1="288" y1="196" x2="288" y2="295" stroke="#faf8f1" stroke-width="1" />
          <line x1="412" y1="196" x2="412" y2="295" stroke="#faf8f1" stroke-width="1" />
          <ellipse cx="446" cy="222" rx="68" ry="30" fill="#ffad68" opacity="0.72" filter="url(#soft-shadow)" />
          <ellipse cx="268" cy="252" rx="52" ry="22" fill="#aeedca" opacity="0.35" filter="url(#soft-shadow)" />
        </g>

        {/* Warm specular sun-glint on the right bevel edge */}
        <path
          d="M 426 186 L 540 232 Q 554 238 540 246 L 456 280"
          fill="none"
          stroke="#ffad68"
          stroke-width="2.4"
          stroke-linecap="round"
          opacity={0.35 + m.lockGlow * 0.5}
          filter="url(#glow-sun)"
        />

        {/* Contention / lock convergence sparkle on top bevel */}
        {m.lockGlow > 0.02 && (
          <g transform="translate(350, 184)" opacity={m.lockGlow}>
            <circle r="18" fill="#aeedca" opacity="0.34" filter="url(#glow-mint)" />
            <circle r="5" fill="#faf8f1" />
          </g>
        )}

        {/* Suspended crisp time numeral inside the optical glass */}
        <text
          x="350"
          y="256"
          text-anchor="middle"
          fill="#faf8f1"
          font-family="Newsreader, Georgia, serif"
          font-size="56"
          font-weight="400"
          letter-spacing="-0.02em"
        >
          {labels.glassText}
        </text>
      </g>

      {/* OUTBOUND RESOLUTION TRAJECTORIES */}
      <path d="M 314 334 C 296 364, 212 364, 206 402" fill="none" stroke="#aeedca" stroke-opacity="0.18" stroke-width="2" />
      <path
        d="M 314 334 C 296 364, 212 364, 206 402"
        fill="none"
        stroke="#aeedca"
        stroke-width="3"
        stroke-linecap="round"
        stroke-dasharray={outALen}
        stroke-dashoffset={outALen * (1 - m.outboundA)}
        filter="url(#glow-mint)"
      />

      <path d="M 386 334 C 404 364, 488 364, 494 402" fill="none" stroke="#ffad68" stroke-opacity="0.18" stroke-width="2" />
      <path
        d="M 386 334 C 404 364, 488 364, 494 402"
        fill="none"
        stroke="#ffad68"
        stroke-width="3"
        stroke-linecap="round"
        stroke-dasharray={outBLen}
        stroke-dashoffset={outBLen * (1 - m.outboundB)}
        filter="url(#glow-sun)"
      />

      {/* OUTCOME CAPSULE A (Mint) */}
      <g transform="translate(94, 404)" opacity={0.32 + m.badgeA * 0.68}>
        <rect
          width="224"
          height="54"
          rx="27"
          fill="rgba(12, 49, 41, 0.88)"
          stroke="#aeedca"
          stroke-width={m.badgeA > 0.5 ? "1.8" : "1"}
          stroke-opacity={0.4 + m.badgeA * 0.6}
        />
        <text x="28" y="34" fill="#faf8f1" font-family="Newsreader, Georgia, serif" font-size="22">
          {labels.outALabel}
        </text>
        <text x="64" y="33" fill="#aeedca" font-family="Hanken Grotesk, sans-serif" font-size="16" font-weight="600">
          {labels.outACode}
        </text>
        <circle cx="114" cy="27" r="9" fill="none" stroke="#aeedca" stroke-width="1.6" />
        <path d="M 110 27 L 113 30 L 118.5 24" fill="none" stroke="#aeedca" stroke-width="1.6" stroke-linecap="round" />
        <text x="132" y="33" fill="#aeedca" font-family="Hanken Grotesk, sans-serif" font-size="16" font-weight="600">
          {labels.outAState}
        </text>
      </g>

      {/* OUTCOME CAPSULE B (Apricot) */}
      <g transform="translate(382, 404)" opacity={0.32 + m.badgeB * 0.68}>
        <rect
          width="224"
          height="54"
          rx="27"
          fill="rgba(34, 30, 22, 0.86)"
          stroke="#ffad68"
          stroke-width={m.badgeB > 0.5 ? "1.8" : "1"}
          stroke-opacity={0.4 + m.badgeB * 0.6}
        />
        <text x="26" y="34" fill="#faf8f1" font-family="Newsreader, Georgia, serif" font-size="22">
          {labels.outBLabel}
        </text>
        <text x="64" y="33" fill="#ffad68" font-family="Hanken Grotesk, sans-serif" font-size="16" font-weight="600">
          {labels.outBCode}
        </text>
        <circle cx="114" cy="27" r="9" fill="none" stroke="#ffad68" stroke-width="1.6" />
        {scenario.id === "concurrency" ? (
          <line x1="108" y1="33" x2="120" y2="21" stroke="#ffad68" stroke-width="1.6" stroke-linecap="round" />
        ) : (
          <path d="M 110 27 L 113 30 L 118.5 24" fill="none" stroke="#ffad68" stroke-width="1.6" stroke-linecap="round" />
        )}
        <text x="132" y="33" fill="#ffad68" font-family="Hanken Grotesk, sans-serif" font-size="16" font-weight="600">
          {labels.outBState}
        </text>
      </g>
    </svg>
  );
}

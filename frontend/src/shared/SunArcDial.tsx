import { rimAngle } from "../lib/light";

// Finely engraved semicircular sun arc dial, echoing the harbour mark. Used in the
// booking footer (desktop) and maker's plaque (mobile). Driven by one clinic time value.
export function SunArcDial({ minutes, width = 188, compact = false }: { minutes: number; width?: number; compact?: boolean }) {
  const w = 220;
  const h = compact ? 92 : 108;
  const cx = 110;
  const cy = compact ? 76 : 90;
  const r = compact ? 62 : 76;
  const angle = rimAngle(minutes);
  const sunX = cx + r * Math.cos(angle);
  const sunY = cy - r * Math.sin(angle);

  const ticks = [];
  const count = 12;
  for (let i = 0; i <= count; i += 1) {
    const a = Math.PI * (1 - i / count);
    const major = i % 4 === 0;
    const inner = r - (major ? 7 : 4);
    const outer = r + (major ? 4 : 2);
    ticks.push({
      x1: cx + inner * Math.cos(a),
      y1: cy - inner * Math.sin(a),
      x2: cx + outer * Math.cos(a),
      y2: cy - outer * Math.sin(a),
      major
    });
  }

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width={width}
      height={Math.round((width * h) / w)}
      fill="none"
      aria-hidden="true"
      class="sun-arc-dial"
    >
      {/* Horizon line */}
      <line x1={cx - r - 18} y1={cy} x2={cx + r + 18} y2={cy} stroke="currentColor" stroke-opacity="0.45" stroke-width="1.2" />
      {/* Semicircular arc */}
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} stroke="currentColor" stroke-opacity="0.55" stroke-width="1.25" />
      {/* Graduated ticks */}
      {ticks.map((t, idx) => (
        <line
          key={idx}
          x1={t.x1}
          y1={t.y1}
          x2={t.x2}
          y2={t.y2}
          stroke="currentColor"
          stroke-opacity={t.major ? "0.65" : "0.35"}
          stroke-width={t.major ? "1.3" : "1"}
        />
      ))}
      {/* Apricot sun marker + subtle halo rays */}
      <g transform={`translate(${sunX.toFixed(1)}, ${sunY.toFixed(1)})`}>
        <circle r="13" fill="var(--sun)" opacity="0.22" />
        <circle r="6.8" fill="var(--sun)" stroke="var(--ink)" stroke-width="1.1" stroke-opacity="0.25" />
      </g>
    </svg>
  );
}

import { MEI_CHEN_PORTRAIT } from "../lib/art";

// Dr Mei Chen is the single independent photographic portrait in the pack.
// Every other fictional clinician gets an editorial architectural/botanical monogram
// study drawn from the bay palette — never a cloned face or generic grey circle.
const PALETTES = [
  { bg: "#e4eddf", arch: "#c3d8bc", fg: "#093d34", accent: "#ffad68" },
  { bg: "#f3e8d8", arch: "#e2cdb0", fg: "#2a473f", accent: "#c77438" },
  { bg: "#e1ebe8", arch: "#bed5cf", fg: "#092f2a", accent: "#095348" },
  { bg: "#edeae0", arch: "#d4d0c0", fg: "#183e36", accent: "#d98842" },
  { bg: "#e6ebe2", arch: "#c8d5c2", fg: "#09453c", accent: "#5a806f" }
];

function initialsOf(name: string) {
  const parts = name
    .replace(/^Dr\.?\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "HH";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function hashName(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h;
}

export function isMeiChen(fullName: string) {
  return /\bmei\s+chen\b/i.test(fullName);
}

export function ClinicianPortrait({
  fullName,
  size = "md",
  className = ""
}: {
  fullName: string;
  size?: "sm" | "md" | "lg" | "editorial";
  className?: string;
}) {
  const sizesMap = { sm: "44px", md: "76px", lg: "112px", editorial: "(max-width: 900px) 88vw, 420px" };

  if (isMeiChen(fullName)) {
    return (
      <div class={`portrait portrait-${size} ${className}`}>
        <picture>
          <source type="image/avif" srcSet={MEI_CHEN_PORTRAIT.avifSet} sizes={sizesMap[size]} />
          <source type="image/webp" srcSet={MEI_CHEN_PORTRAIT.webpSet} sizes={sizesMap[size]} />
          <img
            src={MEI_CHEN_PORTRAIT.fallback}
            width={MEI_CHEN_PORTRAIT.width}
            height={MEI_CHEN_PORTRAIT.height}
            alt={`Portrait of ${fullName}`}
            loading={size === "editorial" ? "lazy" : "eager"}
            decoding="async"
          />
        </picture>
      </div>
    );
  }

  const hash = hashName(fullName);
  const palette = PALETTES[hash % PALETTES.length];
  const variant = hash % 3;
  const initials = initialsOf(fullName);

  return (
    <div class={`portrait portrait-${size} portrait-monogram ${className}`} aria-hidden="true">
      <svg viewBox="0 0 160 200" width="160" height="200" preserveAspectRatio="xMidYMid slice">
        <rect width="160" height="200" fill={palette.bg} />
        {/* Architectural window arch echo */}
        <path d="M24 200 V92 A56 56 0 0 1 136 92 V200 Z" fill={palette.arch} opacity="0.62" />
        <path d="M36 200 V94 A44 44 0 0 1 124 94 V200" fill="none" stroke={palette.fg} stroke-opacity="0.18" stroke-width="1.2" />
        {/* Horizon line + sun disc variation per clinician */}
        <line x1="16" y1="158" x2="144" y2="158" stroke={palette.fg} stroke-opacity="0.24" stroke-width="1.2" />
        {variant === 0 && <circle cx="114" cy="64" r="11" fill={palette.accent} opacity="0.88" />}
        {variant === 1 && <circle cx="50" cy="70" r="10" fill={palette.accent} opacity="0.82" />}
        {variant === 2 && (
          <>
            <path d="M40 158 A40 40 0 0 1 120 158" fill="none" stroke={palette.fg} stroke-opacity="0.24" stroke-width="1.2" />
            <circle cx="80" cy="118" r="7" fill={palette.accent} opacity="0.9" />
          </>
        )}
        <text
          x="80"
          y="112"
          text-anchor="middle"
          fill={palette.fg}
          font-family="Newsreader, Georgia, serif"
          font-size="44"
          font-weight="400"
          letter-spacing="-0.03em"
        >
          {initials}
        </text>
      </svg>
    </div>
  );
}

import { useEffect, useState } from "preact/hooks";
import { ANCHORS, plateOpacity, type Plate } from "../lib/light";
import { ARCH_PLATES, TALL_PLATES, type PictureSet } from "../lib/art";

// Renders the four pixel-registered exposures of the Melbourne clinic room using one
// shared coordinate system and an opaque base plate so intermediate states never bleed
// through to the background. Non-opening plates decode opportunistically on interaction
// or browser idle so initial LCP only competes for the morning frame.
export function RoomPlates({
  minutes,
  variant = "arch",
  sizes = "(max-width: 720px) 100vw, 1140px",
  className = ""
}: {
  minutes: number;
  variant?: "arch" | "tall";
  sizes?: string;
  className?: string;
}) {
  const plates: Record<Plate, PictureSet> = variant === "tall" ? TALL_PLATES : ARCH_PLATES;
  const [revealAll, setRevealAll] = useState(minutes > 510);

  useEffect(() => {
    if (minutes > 510) setRevealAll(true);
  }, [minutes]);

  useEffect(() => {
    if (revealAll) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => setRevealAll(true), { timeout: 1400 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => setRevealAll(true), 600);
    return () => window.clearTimeout(timer);
  }, [revealAll]);

  return (
    <div class={`room-plates ${className}`} aria-hidden="true">
      {ANCHORS.map((anchor, index) => {
        const opacity = index === 0 ? 1 : plateOpacity(index, minutes);
        const shouldMount = index === 0 || revealAll || opacity > 0;
        if (!shouldMount) return null;
        const set = plates[anchor.plate];
        return (
          <picture key={anchor.plate} class="room-plate" style={{ opacity }}>
            <source type="image/avif" srcSet={set.avifSet} sizes={sizes} />
            <source type="image/webp" srcSet={set.webpSet} sizes={sizes} />
            <img
              src={set.fallback}
              width={set.width}
              height={set.height}
              alt=""
              fetchPriority={index === 0 ? "high" : "low"}
              loading={index === 0 ? "eager" : "lazy"}
              decoding="async"
            />
          </picture>
        );
      })}
    </div>
  );
}

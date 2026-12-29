import { useEffect, useRef, useState } from "preact/hooks";
import { LIGHTS, NAMES, light, useLight, type Light } from "../room/light.ts";

const RAYS = (count: number, from: number, long: number, short: number) =>
  Array.from({ length: count }, (_, k) => {
    const turn = (k / count) * Math.PI * 2;
    const to = k % 2 ? short : long;
    const wide = k % 2 ? 0.05 : 0.075;
    const at = (r: number, a: number) =>
      `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;
    return `M${at(from, turn - wide)}L${at(to, turn)}L${at(from, turn + wide)}Z`;
  }).join("");
const HIGH = RAYS(24, 20, 38, 30);
const LOW = RAYS(20, 26, 40, 33);

const Glyph = ({ of }: { of: Light }) =>
  of === "night" ? (
    <g transform="translate(0 -25) scale(.86)">
      <path class="sun__disc" d="M9-23a24 24 0 1 0 14 34A20 20 0 0 1 9-23Z" />
      <path class="sun__line" d="M18-27l1.6 4.4 4.4 1.6-4.4 1.6L18-15l-1.6-4.4L12-21l4.4-1.6Z" />
    </g>
  ) : of === "noon" ? (
    <g transform="translate(0 -26) scale(.68)">
      <circle class="sun__disc" r="16" />
      <path class="sun__line" d={HIGH} />
    </g>
  ) : of === "early" ? (
    <g>
      <circle class="sun__disc" r="21" />
      <path class="sun__line" d={LOW} />
    </g>
  ) : (
    <g transform="translate(0 -5)">
      <circle class="sun__disc" r="23" />
      <path class="sun__bars" d="M-30-4H30M-28-11H28M-24-17H24" />
    </g>
  );

/**
 * The full stop of the headline is the sun over this clinic. Pressing it lets in another
 * light. It is only ever a mood: no hour is chosen by it.
 */
export function Sun() {
  const now = useLight();
  const next = light.after(now);
  const [said, setSaid] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const go = (to: Light) => {
    light.set(to);
    setSaid(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(false), 2600);
  };
  const expect = () => light.expect(light.after());
  return (
    <button
      class="sun"
      type="button"
      data-light={now}
      data-said={said || undefined}
      aria-label={`Change the light in the room. Now ${NAMES[now].toLowerCase()}, next ${NAMES[next].toLowerCase()}.`}
      onPointerEnter={expect}
      onPointerDown={expect}
      onFocus={expect}
      onClick={() => go(light.after())}
      onKeyDown={(event) => {
        const by =
          event.key === "ArrowRight" || event.key === "ArrowUp"
            ? 1
            : event.key === "ArrowLeft" || event.key === "ArrowDown"
              ? -1
              : 0;
        if (!by) return;
        event.preventDefault();
        go(LIGHTS[(LIGHTS.indexOf(light.now) + by + 4) % 4]);
      }}
    >
      <svg viewBox="-42 -56 84 70" aria-hidden="true">
        {/* The line the words stand on is the horizon. Lights rise from it and sink into it. */}
        <clipPath id="sun-sky">
          <path d="M-42-56H42V0H-42Z" />
        </clipPath>
        <g clip-path="url(#sun-sky)">
          {LIGHTS.map((name) => (
            <g key={name} class="sun__one" data-on={name === now || undefined}>
              <Glyph of={name} />
            </g>
          ))}
        </g>
        <path class="sun__sea" d="M-23 4.5H23M-15 8.5H15M-7 12.5H7" />
      </svg>
      <span class="sun__name" aria-hidden="true">
        {said ? NAMES[now] : `Let in ${NAMES[next].toLowerCase()}`}
      </span>
      <span class="reader" role="status">
        {said ? NAMES[now] : ""}
      </span>
    </button>
  );
}

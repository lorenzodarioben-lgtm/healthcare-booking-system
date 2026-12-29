import type { ComponentChildren } from "preact";
import type { Doctor } from "../lib/api.ts";

const people = import.meta.glob<string>("../art/people/*.{avif,webp}", {
  eager: true,
  import: "default",
});
const portraits: Record<string, string> = {
  "Dr Mei Chen": "mei-chen",
  "Dr Sam Ellis": "sam-ellis",
  "Dr Ava Patel": "ava-patel",
};

export const hasPortrait = (doctor: Pick<Doctor, "fullName">) =>
  doctor.fullName in portraits;

/** The tall crop, for the three people who were photographed. */
export const portraitOf = (doctor: Pick<Doctor, "fullName">) => {
  const name = portraits[doctor.fullName];
  return name
    ? {
        avif: people[`../art/people/${name}-arch.avif`],
        webp: people[`../art/people/${name}-arch.webp`],
      }
    : null;
};

/** An arch with the bay cut out of it: the sun on the horizon and two lines of water. */
export const Mark = () => (
  <svg class="mark" viewBox="0 0 34 44" fill="currentColor" aria-hidden="true">
    <path
      fill-rule="evenodd"
      d="M0 44V17a17 17 0 0 1 34 0v27ZM10 25.4a7 7 0 0 1 14 0ZM5 28.4v2.3h24v-2.3Zm4.5 5.6v2.3h15V34Zm4.5 5.4v2.3h6v-2.3Z"
    />
  </svg>
);

export const Wordmark = ({
  href = "/",
  label = "Harbour Health, home",
}: {
  href?: string;
  label?: string;
}) => (
  <a class="wordmark" href={href} aria-label={label}>
    <Mark />
    <span>Harbour Health</span>
  </a>
);

const Shaft = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6">
    <path d={d} />
  </svg>
);
/** Leaves its resting place on hover while the next one arrives behind it. */
export const Arrow = () => (
  <span class="arrow" aria-hidden="true">
    <Shaft d="M3 13 13 3M5 3h8v8" />
    <Shaft d="M3 13 13 3M5 3h8v8" />
  </span>
);
/** A small arch whose sun comes up when it is reached for. */
export const Door = () => (
  <svg class="door" viewBox="0 0 18 24" aria-hidden="true">
    <path class="door__in" d="M1.2 23V9.8a7.8 7.8 0 0 1 15.6 0V23Z" />
    <circle class="door__sun" cx="9" cy="17" r="3.4" />
    <path class="door__sea" d="M1.2 17h15.6v6H1.2Z" />
    <path class="door__line" d="M1.2 23V9.8a7.8 7.8 0 0 1 15.6 0V23Z" />
  </svg>
);
export const Left = () => (
  <svg
    class="turn"
    viewBox="0 0 16 16"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    aria-hidden="true"
  >
    <path d="M14 8H2M7 3 2 8l5 5" />
  </svg>
);
export const Right = () => (
  <svg
    class="turn"
    viewBox="0 0 16 16"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    aria-hidden="true"
  >
    <path d="M2 8h12M9 3l5 5-5 5" />
  </svg>
);
export const Check = () => (
  <svg
    viewBox="0 0 16 16"
    width="14"
    height="14"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    aria-hidden="true"
  >
    <path d="m2 8.5 4 4 8-9" />
  </svg>
);

/** Only the three people who were photographed. Anyone else is set in type. */
export function Portrait({
  doctor,
  small = false,
}: {
  doctor: Pick<Doctor, "fullName"> | null;
  small?: boolean;
}) {
  const name = doctor ? portraits[doctor.fullName] : undefined;
  const letters = (doctor?.fullName ?? "")
    .replace(/^Dr\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase());
  return (
    <span
      class={`portrait${small ? " portrait--small" : ""}`}
      aria-hidden="true"
    >
      <i>
        {letters.length > 1
          ? `${letters[0]}${letters.at(-1)}`
          : (letters[0] ?? "")}
      </i>
      {name && (
        <picture>
          <source
            type="image/avif"
            srcset={people[`../art/people/${name}.avif`]}
          />
          <img
            onError={(event) => (event.currentTarget.hidden = true)}
            src={people[`../art/people/${name}.webp`]}
            alt=""
            loading="lazy"
            decoding="async"
            width="480"
            height="576"
          />
        </picture>
      )}
    </span>
  );
}

export const Figures = ({ children }: { children: string | number }) => (
  <>{children}</>
);
export function Clock({ digits, half }: { digits: string; half?: string }) {
  return (
    <>
      <span class="time">
        <Figures>{digits}</Figures>
      </span>
      {half ? ` ${half}` : null}
    </>
  );
}

export const Waiting = ({ children }: { children: ComponentChildren }) => (
  <p class="waiting" role="status">
    {children}
  </p>
);

export function Note({
  title,
  children,
  bad = false,
  alert = false,
}: {
  title?: string;
  children?: ComponentChildren;
  bad?: boolean;
  alert?: boolean;
}) {
  return (
    <div
      class={`note${bad ? " note--bad" : ""}`}
      role={alert ? "alert" : undefined}
    >
      {title && <strong>{title}</strong>}
      {children}
    </div>
  );
}

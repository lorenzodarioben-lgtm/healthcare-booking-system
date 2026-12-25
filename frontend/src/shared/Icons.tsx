import type { JSX } from "preact";

export function HarbourMark({ size = 40, animated = false, className }: { size?: number; animated?: boolean; className?: string }) {
  const height = Math.round((size * 56) / 88);
  return (
    <svg
      viewBox="0 0 88 56"
      width={size}
      height={height}
      fill="none"
      stroke="currentColor"
      stroke-width="2.4"
      stroke-linecap="round"
      aria-hidden="true"
      class={className}
    >
      <path d="M5 37 Q10 4 44 4 Q78 4 83 37" class={animated ? "mark-arc mark-arc-1" : undefined} />
      <path d="M18 37 Q23 16 44 16 Q65 16 70 37" class={animated ? "mark-arc mark-arc-2" : undefined} />
      <path d="M31 37 Q34 28 44 28 Q54 28 57 37" class={animated ? "mark-arc mark-arc-3" : undefined} />
      <path d="M2 44 H86 M2 52 H86" />
    </svg>
  );
}

interface IconProps {
  size?: number;
  className?: string;
}

function Icon({ size = 18, className, children }: IconProps & { children: JSX.Element | JSX.Element[] }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={className}
    >
      {children}
    </svg>
  );
}

export const ArrowRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 12h15" />
    <path d="M13.5 6.5 19 12l-5.5 5.5" />
  </Icon>
);

export const ArrowUpRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 17 17 7" />
    <path d="M8.5 7H17v8.5" />
  </Icon>
);

export const ChevronLeftIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14.5 6 8.5 12l6 6" />
  </Icon>
);

export const ChevronRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9.5 6 15.5 12l-6 6" />
  </Icon>
);

export const CloseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 6 18 18" />
    <path d="M18 6 6 18" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12.5 9.5 17 19 7.5" />
  </Icon>
);

export const CalendarIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" />
  </Icon>
);

export const ClockIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5v4.8l3.2 1.8" />
  </Icon>
);

export const MapPinIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 20.5s6.5-5.6 6.5-10.5a6.5 6.5 0 1 0-13 0c0 4.9 6.5 10.5 6.5 10.5Z" />
    <circle cx="12" cy="10" r="2.2" />
  </Icon>
);

export const UserIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="8.5" r="3.5" />
    <path d="M5.5 19.5c1.3-3 3.6-4.5 6.5-4.5s5.2 1.5 6.5 4.5" />
  </Icon>
);

export const StethoscopeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 4v5.5a4.5 4.5 0 0 0 9 0V4" />
    <path d="M10.5 14v2.5a3.5 3.5 0 0 0 7 0V14" />
    <circle cx="17.5" cy="12" r="2" />
  </Icon>
);

export const SearchIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4 4" />
  </Icon>
);

export const ActivityIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 12h4l2.5-6 4.5 12 2.5-6H21" />
  </Icon>
);

export const PlayIcon = (p: IconProps) => (
  <Icon {...p}>
    <polygon points="7,5 19,12 7,19" fill="currentColor" stroke="none" />
  </Icon>
);

export const PauseIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="6.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" />
    <rect x="14" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" />
  </Icon>
);

export const ReplayIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.1-5.2L4.5 9" />
    <path d="M4.5 4.5V9H9" />
  </Icon>
);

export const PlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const DawnGlyph = ({ size = 26 }: { size?: number }) => (
  <svg viewBox="0 0 32 22" width={size} height={Math.round((size * 22) / 32)} fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
    <path d="M3 17h26M7 20.5h18" />
    <path d="M10.5 17a5.5 5.5 0 0 1 11 0" />
    <path d="M16 5.5v3M8.5 9.5l2 2M23.5 9.5l-2 2M5 14h2.5M24.5 14H27" />
  </svg>
);

export const NoonGlyph = ({ size = 20 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18" />
  </svg>
);

export const DuskGlyph = ({ size = 24 }: { size?: number }) => (
  <svg viewBox="0 0 32 20" width={size} height={Math.round((size * 20) / 32)} fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
    <path d="M3 14h26M7 17.5h18" />
    <path d="M9 14a7 7 0 0 1 14 0" />
    <path d="M12.5 14a3.5 3.5 0 0 1 7 0" />
  </svg>
);

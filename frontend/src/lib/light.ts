// Time becomes light. Every surface that shows the room reads this one model.
export const DAWN = 510;
export const DUSK = 1230;
export const ANCHORS = [
  { minutes: 510, name: "Morning", plate: "morning" },
  { minutes: 750, name: "Midday", plate: "noon" },
  { minutes: 990, name: "Afternoon", plate: "afternoon" },
  { minutes: 1230, name: "Evening", plate: "evening" }
] as const;
export type Plate = (typeof ANCHORS)[number]["plate"];

// The page follows the room into night at 6:45 pm, once, instead of drifting through a
// middle tone that neither ink nor paper lettering can be read on.
export const NIGHTFALL = 1125;

export const clampLight = (minutes: number) => Math.min(DUSK, Math.max(DAWN, minutes));
export const dayProgress = (minutes: number) => (clampLight(minutes) - DAWN) / (DUSK - DAWN);
export const isNight = (minutes: number) => minutes >= NIGHTFALL;

// Each plate is laid over the one before it, so only the upper of two is ever partly
// transparent and the room can never show through to the page.
export function plateOpacity(index: number, minutes: number) {
  const step = (clampLight(minutes) - DAWN) / 240;
  return Math.min(1, Math.max(0, step - index + 1));
}

export function nearestAnchor(minutes: number) {
  return ANCHORS.reduce((best, anchor) => (Math.abs(anchor.minutes - minutes) < Math.abs(best.minutes - minutes) ? anchor : best));
}

// The sun's place on a semicircular rim: 180 degrees at the left springing point for
// 8:30 am, 0 at the right for 8:30 pm.
export const rimAngle = (minutes: number) => Math.PI * (1 - dayProgress(minutes));

export function minutesAtAngle(dx: number, dy: number, step = 5) {
  // Below the springing line there is no rim, so the nearer foot is used.
  const angle = dy >= 0 ? (dx < 0 ? Math.PI : 0) : Math.atan2(-dy, dx);
  const minutes = DAWN + (1 - angle / Math.PI) * (DUSK - DAWN);
  return Math.round(minutes / step) * step;
}

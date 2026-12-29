// The one set of measurements the path tracer, the live room and the held picture share.
// Metres: x to the right, y towards the sea, z up. The plaster wall that carries the words
// is the plane of the screen, so it never moves; everything beyond it slides.
import place from "./place.json" with { type: "json" };

export const EYE: [number, number, number] = [0, 0, 1.55];
export const WALL = 4.2;
export const SEA = -5.2;
export { place };

/** Where the head may go, in metres from the middle, and how that reads on screen. */
export const REACH = { x: 0.25, z: 0.085 };

/** What one held picture covers of the wall plane: left, bottom, right, top. */
export const COVER = {
  wide: [-4.5, -0.62, 4.3, 4.5],
  tall: [-0.3, -1.0, 2.75, 4.6],
} as const;
export type Cut = keyof typeof COVER;
export const cutOf = (width: number, height: number): Cut =>
  width / height < 0.8 ? "tall" : "wide";

export interface Pose {
  /** Pixels per unit of slope: how long the lens is. */
  focal: number;
  /** The page point straight ahead of the eye, on the horizon. */
  x: number;
  y: number;
  eye: [number, number, number];
}
/** Pixels to the metre on the wall, and the wall point at the middle of the frame. */
export function frameOf(width: number, height: number) {
  const ratio = width / height;
  if (ratio < 0.8) {
    // A phone: the arch fills the width and the words stand on the wall above it.
    const scale = Math.max(width / 2.62, height / 5.35);
    // On a squarer one the whole wall drops, so there is always room for both lines.
    const lines = 1.93 * Math.min(0.47 * scale, 0.21 * width);
    const at = 3.07 + (72 + lines - height / 2) / scale;
    return { scale, at: [1.2, Math.max(1.78, at)] as const };
  }
  if (ratio < 1.15) {
    const scale = Math.max(width / 4.5, height / 4.9);
    return { scale, at: [0.62, 1.86] as const };
  }
  // On wider screens the extra goes to the wall, and never cuts the head off the arch.
  const scale = Math.max(height / 3.9, Math.min(width / 5.56, height / 3.36));
  const over = Math.max(0, width / scale - 5.56);
  return { scale, at: [-over * 0.12, 1.64] as const };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** walk 0 stands before the wall; 1 has gone through the arch, towards the window. */
export function poseAt(
  width: number,
  height: number,
  walk: number,
  head: { x: number; z: number },
): Pose {
  const { scale, at } = frameOf(width, height);
  const eye: Pose["eye"] = [EYE[0] + head.x, EYE[1], EYE[2] + head.z];
  const home: Pose = {
    focal: scale * WALL,
    // The frame follows the head, so the wall stays exactly where it is.
    x: width / 2 + (eye[0] - at[0]) * scale,
    y: height / 2 - (eye[2] - at[1]) * scale,
    eye,
  };
  if (walk <= 0) return home;
  const narrow = width < 860;
  const from = narrow ? 0 : width * 0.56;
  const span = width - from;
  const focal = narrow
    ? Math.max(width / 0.78, 300)
    : Math.max(span / 0.74, height / 1.02);
  const inside: Pose["eye"] = [
    0.55 + head.x * 0.7,
    1.72,
    1.5 + head.z * 0.7,
  ];
  // Beyond the wall it is the far window that holds still.
  const hold = 9.8 - inside[1];
  const there: Pose = {
    focal,
    x: from + span * 0.16 + (focal * head.x * 0.7) / hold,
    y: (narrow ? 120 : height * 0.5) - (focal * head.z * 0.7) / hold,
    eye: inside,
  };
  const t = Math.min(1, walk);
  return {
    focal: home.focal * (there.focal / home.focal) ** t,
    x: lerp(home.x, there.x, t),
    y: lerp(home.y, there.y, t),
    eye: [0, 1, 2].map((k) => lerp(home.eye[k], there.eye[k], t)) as Pose["eye"],
  };
}

/** One step of a critically damped spring: quick to start, never past its mark. */
export function follow(
  at: { value: number; speed: number },
  target: number,
  seconds: number,
  pull = 9.5,
) {
  const away = at.value - target;
  const push = (at.speed + pull * away) * seconds;
  const fade = Math.exp(-pull * seconds);
  at.value = target + (away + push) * fade;
  at.speed = (at.speed - pull * push) * fade;
  return at;
}
/** Most of the movement is in the middle of the gesture, where a hand actually is. */
export const ease = (u: number) => Math.sin((Math.max(-1, Math.min(1, u)) * Math.PI) / 2);

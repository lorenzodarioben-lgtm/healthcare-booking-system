// One camera for the glass, the light paths, the labels and the type. Everything that
// touches the slab is projected from the slab, so nothing can drift off it.
export type Vec = [number, number, number];

/** Half the slab is one unit wide. Its thickness was measured from the artwork. */
export const THICK = 0.3;
export const CORNER = 0.24;

export interface View {
  /** Radians around the slab. A quarter turn / 2 is the three-quarter view; 0 faces it. */
  turn: number;
  /** Radians above the plinth. */
  rise: number;
  /** How far away, in half-slabs. */
  away: number;
  /** Where the camera looks. */
  at: Vec;
}
export const FIELD = 0.36; // vertical field of view: a long lens, so edges stay parallel

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const blend = (a: View, b: View, t: number): View => ({
  turn: mix(a.turn, b.turn, t),
  rise: mix(a.rise, b.rise, t),
  away: mix(a.away, b.away, t),
  at: [
    mix(a.at[0], b.at[0], t),
    mix(a.at[1], b.at[1], t),
    mix(a.at[2], b.at[2], t),
  ],
});

const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec): Vec => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};

export function lens(view: View, width: number, height: number) {
  const out: Vec = [
    Math.sin(view.turn) * Math.cos(view.rise),
    Math.sin(view.rise),
    Math.cos(view.turn) * Math.cos(view.rise),
  ];
  const eye: Vec = [
    view.at[0] + out[0] * view.away,
    view.at[1] + out[1] * view.away,
    view.at[2] + out[2] * view.away,
  ];
  const right = unit(cross([0, 1, 0], out));
  const up = cross(out, right);
  // The slab keeps its share of the narrower side, whatever shape the stage is.
  const focal = 1 / Math.tan(FIELD / 2);
  const fit = Math.min(1, width / height);
  const fx = (focal * fit * height) / width;
  const fy = focal * fit;
  const near = 0.5;
  const far = 80;
  const matrix = new Float32Array([
    fx * right[0],
    fy * up[0],
    (-(far + near) / (far - near)) * -out[0] * -1,
    -out[0],
    fx * right[1],
    fy * up[1],
    (-(far + near) / (far - near)) * -out[1] * -1,
    -out[1],
    fx * right[2],
    fy * up[2],
    (-(far + near) / (far - near)) * -out[2] * -1,
    -out[2],
    -fx * dot(right, eye),
    -fy * dot(up, eye),
    ((far + near) / (far - near)) * dot(out, eye) -
      (2 * far * near) / (far - near),
    dot(out, eye),
  ]);
  return {
    eye,
    right,
    up,
    out,
    fx,
    fy,
    matrix,
    /** The place at a given height above the plinth that a stage pixel looks at. */
    unproject(x: number, y: number, level: number): Vec {
      const a = ((x / width) * 2 - 1) / fx;
      const b = (1 - (y / height) * 2) / fy;
      const ray: Vec = [
        right[0] * a + up[0] * b - out[0],
        right[1] * a + up[1] * b - out[1],
        right[2] * a + up[2] * b - out[2],
      ];
      const reach = (level - eye[1]) / ray[1];
      return [eye[0] + ray[0] * reach, level, eye[2] + ray[2] * reach];
    },
    /** A point on or around the slab, in stage pixels. */
    project(point: Vec): [number, number] {
      const from: Vec = [
        point[0] - eye[0],
        point[1] - eye[1],
        point[2] - eye[2],
      ];
      const depth = -dot(from, out);
      return [
        ((fx * dot(from, right)) / depth / 2 + 0.5) * width,
        (0.5 - (fy * dot(from, up)) / depth / 2) * height,
      ];
    },
  };
}
export type Lens = ReturnType<typeof lens>;

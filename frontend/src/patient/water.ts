// The shape of the fortnight's water, and where its surface is under any point along it.

/** Points a line passes through: one in the middle of each day, and one at either shore. */
export function shoreline(heights: number[], width: number): [number, number][] {
  const step = width / heights.length;
  return [
    [0, heights[0]],
    ...heights.map((h, k): [number, number] => [step * (k + 0.5), h]),
    [width, heights.at(-1)!],
  ];
}

/** A smooth line through the days, level at each of them, which never dips below the bed. */
export const wave = (points: [number, number][]) =>
  points.slice(1).reduce((path, [x, y], k) => {
    const [px, py] = points[k];
    const half = (px + x) / 2;
    return `${path}C${half.toFixed(1)} ${py.toFixed(1)} ${half.toFixed(1)} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
  }, `M0 ${points[0][1].toFixed(1)}`);

/** The height of that same line at `x`, so something can ride on it. */
export function surface(points: [number, number][], x: number) {
  const past = points.findIndex(([px]) => px >= x);
  const k = past < 0 ? points.length - 1 : Math.max(1, past);
  const [[ax, ay], [bx, by]] = [points[k - 1], points[k]];
  const far = Math.min(1, Math.max(0, (x - ax) / (bx - ax || 1)));
  // The curve is a cubic with both handles half way along; find the moment it is over x.
  let [low, high] = [0, 1];
  for (let turn = 0; turn < 24; turn += 1) {
    const t = (low + high) / 2;
    if (1.5 * t * (1 - t) + t ** 3 < far) low = t;
    else high = t;
  }
  return ay + (by - ay) * (3 * low ** 2 - 2 * low ** 3);
}

/** The day a point along the water belongs to, or the nearest one that has times. */
export function dayAt(share: number, counts: number[]) {
  const at = Math.min(counts.length - 1, Math.max(0, Math.floor(share * counts.length)));
  let best = -1;
  counts.forEach((count, k) => {
    const middle = (k + 0.5) / counts.length;
    if (count && (best < 0 || Math.abs(middle - share) < Math.abs((best + 0.5) / counts.length - share)))
      best = k;
  });
  return counts[at] ? at : best;
}

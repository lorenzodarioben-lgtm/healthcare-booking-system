import assert from "node:assert/strict";
import test from "node:test";

// The room asks the browser about motion as it loads. There is no browser here.
Object.assign(globalThis, {
  matchMedia: () => ({ matches: false, addEventListener() {} }),
});
const { COVER, EYE, REACH, WALL, cutOf, ease, follow, frameOf, poseAt } =
  await import("../../src/room/survey.ts");
const { LIGHTS, NAMES, PALE, light } = await import("../../src/room/light.ts");
const { cues } = await import("../../src/room/stage.ts");

const SCREENS = [
  [320, 568], [320, 640], [360, 740], [390, 844], [430, 932], [768, 1024],
  [1024, 1366], [844, 390], [720, 450], [1024, 768], [1280, 640], [1440, 900],
  [1920, 1080], [2560, 1080],
] as const;
type Point = [number, number, number];
/** Where a point of the room lands on the page. */
const seen = (pose: ReturnType<typeof poseAt>, at: Point) => {
  const near = pose.focal / (at[1] - pose.eye[1]);
  return [
    pose.x + (at[0] - pose.eye[0]) * near,
    pose.y - (at[2] - pose.eye[2]) * near,
  ];
};
const close = (a: number, b: number, by = 1e-6) =>
  assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test("leaning uncovers what is behind things, while the wall and its words stand still", () => {
  const at = (x: number, z = 0) => poseAt(1440, 900, 0, { x, z });
  const [left, right] = [at(-REACH.x), at(REACH.x)];
  const slide = (point: Point) => seen(right, point)[0] - seen(left, point)[0];
  close(slide([0.4, WALL, 1.2]), 0);
  // The vessel is nearer than the wall, the chair beyond it, the sea a long way off.
  const vessel = slide([1.9, 2.6, 1]);
  const chair = slide([1, 7.4, 0.6]);
  const horizon = slide([200, 9000, 1.55]);
  assert.ok(vessel < 0 && chair > 0 && horizon > chair);
  // The old room managed 48 pixels between near and far. A casual sweep now shows more.
  assert.ok(horizon - vessel > 120, `only ${horizon - vessel}`);
  assert.ok(horizon - chair > 55, `only ${horizon - chair}`);
});

test("the horizon is level and stays with the headline at any height of the eye", () => {
  for (const z of [-REACH.z, 0, REACH.z]) {
    const pose = poseAt(1440, 900, 0, { x: 0.1, z });
    const [, one] = seen(pose, [-4000, 1e7, 1.55]);
    const [, other] = seen(pose, [4000, 1e7, 1.55]);
    close(one, other, 1e-3);
    assert.equal(pose.eye[1], EYE[1], "the eye never walks while it looks");
  }
});

test("the held picture covers every screen, so no edge is ever bare", () => {
  for (const [width, height] of SCREENS) {
    const { scale, at } = frameOf(width, height);
    const [left, bottom, right, top] = COVER[cutOf(width, height)];
    const name = `${width} by ${height}`;
    assert.ok(at[0] - width / 2 / scale >= left - 1e-6, `${name}, left`);
    assert.ok(at[0] + width / 2 / scale <= right + 1e-6, `${name}, right`);
    assert.ok(at[1] + height / 2 / scale <= top + 1e-6, `${name}, top`);
    // On a phone the paper with the booking on it covers the foot of the picture.
    const paper = width / height < 0.8 ? 150 : 0;
    assert.ok(at[1] - (height / 2 - paper) / scale >= bottom - 1e-6, `${name}, foot`);
  }
});

test("the walk to the booking never doubles back, on both kinds of screen", () => {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const here = { x: 0, z: 0 };
    const [start, end] = [0, 1].map((t) => poseAt(width, height, t, here));
    assert.deepEqual(poseAt(width, height, -1, here), start);
    assert.deepEqual(poseAt(width, height, 2, here), end);
    let last = start;
    for (let t = 0.05; t <= 1; t += 0.05) {
      const now = poseAt(width, height, t, here);
      assert.ok(now.eye[1] >= last.eye[1]);
      assert.ok(Math.sign(now.focal - last.focal) !== -Math.sign(end.focal - start.focal));
      last = now;
    }
  }
  assert.equal(cues(0).walk, 0);
  assert.equal(cues(1).walk, 1);
});

test("the eye sets off at once and arrives without passing its mark, whatever the frame rate", () => {
  for (const step of [1 / 144, 1 / 60, 1 / 24]) {
    const eye = { value: 0, speed: 0 };
    let early = 0;
    for (let time = 0; time < 1.6; time += step) {
      follow(eye, 0.25, step);
      if (time < 0.15) early = eye.value;
      assert.ok(eye.value <= 0.25 + 1e-9);
    }
    assert.ok(early > 0.25 * 0.3, "it is well on its way in a seventh of a second");
    assert.ok(0.25 - eye.value < 0.0005);
  }
  assert.equal(ease(0), 0);
  assert.ok(ease(0.3) > 0.4, "the middle of the gesture does most of the work");
  assert.deepEqual([ease(-4), ease(4)], [-1, 1]);
});

test("four lights go round once, and each knows how words are written on it", () => {
  let name: (typeof LIGHTS)[number] = LIGHTS[0];
  const met = LIGHTS.map(() => (name = light.after(name)));
  assert.equal(new Set(met).size, 4);
  assert.equal(name, LIGHTS[0]);
  for (const one of LIGHTS) {
    assert.ok(NAMES[one]);
    assert.equal(typeof PALE[one], "boolean");
    assert.doesNotMatch(NAMES[one], /\d/, "a light is a mood and never an hour");
  }
});

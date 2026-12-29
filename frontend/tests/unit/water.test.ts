import assert from "node:assert/strict";
import { test } from "node:test";
import { dayAt, shoreline, surface } from "../../src/patient/water.ts";

test("the ball rides the line that is drawn", () => {
  const points = shoreline([150, 60, 150, 100], 400);
  for (const [x, y] of points) assert.ok(Math.abs(surface(points, x) - y) < 0.01);
  // Half way between two days the smooth line is half way between their heights.
  assert.ok(Math.abs(surface(points, 100) - 105) < 0.01);
  // It never leaves the heights either side of it, and nothing past the shore is asked for.
  for (let x = 150; x <= 250; x += 5) {
    const y = surface(points, x);
    assert.ok(y >= 60 - 0.01 && y <= 150 + 0.01);
  }
  assert.equal(surface(points, 900), 100);
  assert.equal(surface(points, -5), 150);
});

test("let go over a closed day, it finds the nearest open one", () => {
  const counts = [0, 0, 12, 0, 0, 7, 0];
  assert.equal(dayAt(2.5 / 7, counts), 2);
  assert.equal(dayAt(3.2 / 7, counts), 2);
  assert.equal(dayAt(4.6 / 7, counts), 5);
  assert.equal(dayAt(0, counts), 2);
  assert.equal(dayAt(1, counts), 5);
  assert.equal(dayAt(0.5, [0, 0]), -1);
});

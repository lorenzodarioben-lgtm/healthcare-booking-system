// The clinic is on a coast that belongs to nobody in particular. Its clock is a real one, so
// the zone keeps its name in the code and in calendar data, and nowhere a visitor can read.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { CLINIC_ZONE, wall, zoneName } from "../../src/lib/time.ts";

const root = join(import.meta.dirname, "../..");
const under = (folder: string): string[] =>
  readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? under(`${folder}/${entry.name}`)
      : [`${folder}/${entry.name}`],
  );
const PLACES = /melbourne|bayside|port phillip|brighton|st kilda|sydney|victoria\b|australia/i;

test("no page names a real place", () => {
  const files = [
    "index.html", "app.html", "observatory.html",
    ...[...under("src"), ...under("public")].filter((name) => /\.(tsx?|css|html|svg)$/.test(name)),
  ];
  assert.ok(files.length > 50);
  const found = files.flatMap((name) =>
    readFileSync(join(root, name), "utf8")
      .split("\n")
      .filter((line) => PLACES.test(line) && !/["']Australia\//.test(line))
      .map((line) => `${name}: ${line.trim()}`),
  );
  assert.deepEqual(found, []);
});

test("the clock is called the clinic’s, and still keeps its own summer time", () => {
  assert.equal(CLINIC_ZONE, "Australia/Melbourne");
  assert.doesNotMatch(zoneName(CLINIC_ZONE), PLACES);
  // Midnight is an hour earlier in universal time once the clocks go forward.
  assert.deepEqual(
    ["2026-07-01T14:00:00Z", "2026-12-31T13:00:00Z"].map((at) => wall(at)).map(({ date, minutes }) => [date, minutes]),
    [["2026-07-02", 0], ["2027-01-01", 0]],
  );
  assert.equal(wall("2026-12-31T12:59:00Z").date, "2026-12-31");
});

test("the time rail is gone, and the light in the room is a mood that never picks a time", () => {
  const files = under("src/patient").concat(under("src/room"), "src/styles/patient.css");
  const read = (name: string) => readFileSync(join(root, name), "utf8");
  for (const name of files) assert.doesNotMatch(read(name), /rail__|type="range"/, name);
  // Two things slide: the light, and the day that suits.
  assert.deepEqual(
    files.filter((name) => /role="slider"/.test(read(name))).sort(),
    ["src/patient/Dial.tsx", "src/patient/Tide.tsx"],
  );
  // The light knows nothing of the diary: only of the room, and of how things move.
  const known = [...read("src/patient/Dial.tsx").matchAll(/from "(\.[^"]+)"/g)].map(([, from]) => from);
  assert.deepEqual(
    known.filter((from) => !from.startsWith("../room/") && from !== "../lib/motion.ts"),
    [],
  );
});

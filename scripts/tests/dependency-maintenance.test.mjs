import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..");
const dependabot = fs.readFileSync(
  path.join(repositoryRoot, ".github", "dependabot.yml"),
  "utf8",
);

test("Dependabot covers every npm lockfile and groups low-risk updates", () => {
  for (const directory of [
    "/",
    "/appointment-service",
    "/notification-service",
  ]) {
    assert.match(dependabot, new RegExp(`directory: ${directory}`));
  }
  assert.match(dependabot, /dependency-type: development/);
  assert.match(dependabot, /dependency-type: production/);
  assert.match(dependabot, /update-types: \[minor, patch\]/);
});

test("Dependabot maintains GitHub Actions separately from application dependencies", () => {
  assert.match(dependabot, /package-ecosystem: github-actions/);
  assert.match(dependabot, /github-actions:\s+patterns: \["\*"\]/s);
});

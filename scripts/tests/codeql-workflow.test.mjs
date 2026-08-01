import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..");
const workflow = fs.readFileSync(
  path.join(repositoryRoot, ".github", "workflows", "codeql.yml"),
  "utf8",
);

test("CodeQL scans the repository and has only the permissions needed to upload findings", () => {
  assert.match(workflow, /javascript-typescript/);
  assert.match(workflow, /build-mode: none/);
  assert.match(workflow, /queries: \+security-extended/);
  assert.match(workflow, /security-events: write/);
  assert.match(workflow, /contents: read/);
  assert.doesNotMatch(workflow, /contents: write/);
});

test("CodeQL runs on protected branch changes and on a recurring schedule", () => {
  assert.match(workflow, /push:\s+branches: \[main\]/s);
  assert.match(workflow, /pull_request:\s+branches: \[main\]/s);
  assert.match(workflow, /cron:/);
  assert.match(workflow, /workflow_dispatch:/);
});

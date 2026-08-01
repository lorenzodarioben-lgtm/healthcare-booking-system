import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..");

function readWorkflow(filename) {
  return fs.readFileSync(
    path.join(repositoryRoot, ".github", "workflows", filename),
    "utf8",
  );
}

test("every third-party action is pinned to an immutable full commit SHA", () => {
  for (const workflow of [readWorkflow("ci.yml"), readWorkflow("codeql.yml")]) {
    const actionReferences = workflow.match(/^\s*uses: .+$/gm) || [];
    assert.ok(actionReferences.length > 0);
    for (const reference of actionReferences) {
      assert.match(reference, /@[a-f0-9]{40}(?:\s+# v?\d[\w.]*)?$/);
    }
  }
});

test("the Kubeconform archive download is HTTPS-only and checksum verified", () => {
  const workflow = readWorkflow("ci.yml");
  assert.match(workflow, /KUBECONFORM_SHA256: [a-f0-9]{64}/);
  assert.match(
    workflow,
    /curl --fail --location --retry 3 --proto '=https' --tlsv1\.2/,
  );
  assert.match(workflow, /sha256sum --check --strict/);
  assert.doesNotMatch(workflow, /curl[^\n]*\|\s*tar/);
});

test("each built container image has an SPDX SBOM published as one retained artifact", () => {
  const workflow = readWorkflow("ci.yml");
  for (const image of [
    "healthcare-appointment-ci:local",
    "healthcare-notification-ci:local",
    "healthcare-frontend-ci:local",
  ]) {
    assert.match(workflow, new RegExp(`image: ${image}`));
  }
  assert.match(workflow, /format: spdx-json/);
  assert.match(workflow, /output-file: sbom\/.*\.spdx\.json/);
  assert.match(workflow, /upload-artifact: false/);
  assert.match(workflow, /name: healthcare-container-sboms/);
  assert.match(workflow, /path: sbom\/\*\.spdx\.json/);
  assert.match(workflow, /if-no-files-found: error/);
});

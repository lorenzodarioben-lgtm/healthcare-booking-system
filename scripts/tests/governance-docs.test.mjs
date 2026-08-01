import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..");

function readDocument(filename) {
  return fs.readFileSync(path.join(repositoryRoot, filename), "utf8");
}

test("repository governance documents define contribution, conduct, and decision expectations", () => {
  assert.match(readDocument("CONTRIBUTING.md"), /Do not commit credentials/i);
  assert.match(readDocument("CONTRIBUTING.md"), /Code of Conduct/);
  assert.match(readDocument("GOVERNANCE.md"), /Decision-making/);
  assert.match(readDocument("CODE_OF_CONDUCT.md"), /Harassment/i);
});

test("security policy offers a private reporting path and protects sensitive data", () => {
  const security = readDocument("SECURITY.md");
  assert.match(security, /private security advisory/i);
  assert.match(security, /Do not include passwords/i);
  assert.match(security, /No response or remediation\s+time is guaranteed/i);
});

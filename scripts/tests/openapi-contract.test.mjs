import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkOpenApiContract,
  formatContractErrors,
  normalizePath,
  openApiOperationKeys,
} from "../check-openapi-contract.mjs";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..");

test("route contract normalizes Express parameters to OpenAPI parameters", () => {
  assert.equal(normalizePath("/appointments/:id"), "/appointments/{id}");
  assert.equal(
    normalizePath("/doctors/:doctorId/availability/:slotId"),
    "/doctors/{doctorId}/availability/{slotId}",
  );
});

test("route contract accepts the maintained OpenAPI document", () => {
  const source = fs.readFileSync(
    path.join(repositoryRoot, "docs", "openapi.yaml"),
    "utf8",
  );
  const result = checkOpenApiContract({ openApiSource: source });
  assert.deepEqual(formatContractErrors(result), []);
});

test("route contract reports missing docs, missing implementations, and duplicate operations deterministically", () => {
  const source = [
    "paths:",
    "  /appointments/{id}:",
    "    get:",
    "      responses: {}",
    "    get:",
    "      responses: {}",
    "  /unknown:",
    "    post:",
    "      responses: {}",
  ].join("\n");
  const result = checkOpenApiContract({
    allowlist: [],
    manifest: [
      { method: "GET", path: "/appointments/:id" },
      { method: "POST", path: "/appointments" },
    ],
    openApiSource: source,
  });
  assert.deepEqual(result.documentedDuplicates, ["GET /appointments/{id}"]);
  assert.deepEqual(result.missingDocumentation, ["POST /appointments"]);
  assert.deepEqual(result.undocumentedImplementations, ["POST /unknown"]);
  assert.deepEqual(openApiOperationKeys(source), [
    "GET /appointments/{id}",
    "GET /appointments/{id}",
    "POST /unknown",
  ]);
});

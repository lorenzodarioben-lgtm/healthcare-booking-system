import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import routeContract from "../appointment-service/src/http/route-contract.js";

const { OPERATIONAL_OPERATION_ALLOWLIST, ROUTE_MANIFEST } = routeContract;
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "..");

export function normalizePath(routePath) {
  return routePath.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

export function operationKey(method, routePath) {
  return `${method.toUpperCase()} ${normalizePath(routePath)}`;
}

export function openApiOperationKeys(openApiSource) {
  const operations = [];
  let currentPath = null;
  for (const line of openApiSource.split(/\r?\n/)) {
    const pathMatch = line.match(/^  (\/[^\s:]+):\s*$/);
    if (pathMatch) {
      currentPath = pathMatch[1];
      continue;
    }
    const operationMatch = line.match(
      /^    (delete|get|head|options|patch|post|put):\s*$/i,
    );
    if (currentPath && operationMatch)
      operations.push(operationKey(operationMatch[1], currentPath));
  }
  return operations;
}

function duplicates(values) {
  const seen = new Set();
  const repeated = new Set();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated].sort();
}

export function checkOpenApiContract({
  allowlist = OPERATIONAL_OPERATION_ALLOWLIST,
  manifest = ROUTE_MANIFEST,
  openApiSource,
}) {
  const routeOperations = manifest.map(({ method, path: routePath }) =>
    operationKey(method, routePath),
  );
  const documentedOperations = openApiOperationKeys(openApiSource);
  const manifestDuplicates = duplicates(routeOperations);
  const documentedDuplicates = duplicates(documentedOperations);
  const routeSet = new Set(routeOperations);
  const documentedSet = new Set(documentedOperations);
  const allowedSet = new Set(allowlist);
  const invalidAllowlistEntries = [...allowedSet]
    .filter((operation) => !routeSet.has(operation))
    .sort();
  const missingDocumentation = [...routeSet]
    .filter(
      (operation) =>
        !allowedSet.has(operation) && !documentedSet.has(operation),
    )
    .sort();
  const undocumentedImplementations = [...documentedSet]
    .filter((operation) => !routeSet.has(operation))
    .sort();

  return {
    documentedDuplicates,
    invalidAllowlistEntries,
    manifestDuplicates,
    missingDocumentation,
    undocumentedImplementations,
  };
}

export function formatContractErrors(result) {
  const errors = [];
  if (result.manifestDuplicates.length)
    errors.push(
      `Route manifest has duplicate operations: ${result.manifestDuplicates.join(", ")}`,
    );
  if (result.documentedDuplicates.length)
    errors.push(
      `OpenAPI defines duplicate operations: ${result.documentedDuplicates.join(", ")}`,
    );
  if (result.invalidAllowlistEntries.length)
    errors.push(
      `Operational allowlist contains unknown routes: ${result.invalidAllowlistEntries.join(", ")}`,
    );
  if (result.missingDocumentation.length)
    errors.push(
      `Implemented public routes missing from OpenAPI: ${result.missingDocumentation.join(", ")}`,
    );
  if (result.undocumentedImplementations.length)
    errors.push(
      `OpenAPI operations missing an implementation: ${result.undocumentedImplementations.join(", ")}`,
    );
  return errors;
}

function run() {
  const source = fs.readFileSync(
    path.join(repositoryRoot, "docs", "openapi.yaml"),
    "utf8",
  );
  const errors = formatContractErrors(
    checkOpenApiContract({ openApiSource: source }),
  );
  if (errors.length)
    throw new Error(
      `OpenAPI route contract drift detected:\n- ${errors.join("\n- ")}`,
    );
  process.stdout.write(
    "OpenAPI route contract matches the explicit route manifest.\n",
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  run();

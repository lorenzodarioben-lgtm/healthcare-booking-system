// Runs the appointment service's own test:integration script and applies the verifier's
// rule to it: every written test has to run and pass, and none may be skipped. Used by
// CI, where the database is a service container named by TEST_DATABASE_URL.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { testOutcome } from "./lib/gates.mjs";
import { npm } from "./lib/process.mjs";
import { redact, registerSecret } from "./lib/redact.mjs";

const service = fileURLToPath(
  new URL("../../appointment-service", import.meta.url),
);
const directory = join(service, "tests/integration");
const files = readdirSync(directory)
  .filter((name) => name.endsWith(".test.js"))
  .map((name) => join(directory, name));
const reporter = pathToFileURL(
  fileURLToPath(new URL("./lib/reporter.mjs", import.meta.url)),
).href;

if (process.env.TEST_DATABASE_URL)
  registerSecret(process.env.TEST_DATABASE_URL);
const result = await npm(["run", "--silent", "test:integration"], {
  cwd: service,
  env: { ...process.env, NODE_OPTIONS: `--test-reporter=${reporter}` },
  timeoutMs: 300000,
});
const outcome = testOutcome(result, files);
const { passed, failed, skipped } = outcome.totals;
console.log(`${passed} passed, ${failed} failed, ${skipped} skipped`);
for (const item of outcome.tests ?? [])
  console.log(`${item.result.padEnd(8)} ${redact(item.name)}`);
if (!outcome.ok) {
  console.error(
    redact(outcome.problem ?? "The integration tests did not pass"),
  );
  process.exitCode = 1;
}

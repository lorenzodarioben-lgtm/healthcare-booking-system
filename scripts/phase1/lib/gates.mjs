// Decides the verdict. A gate passes only when every check that supports it was run,
// passed, and said what it saw. Anything missing counts against it.
import { readFileSync } from "node:fs";

export const GATES = {
  G1: "Source and scope",
  G2: "Build and dependencies",
  G3: "Real storage",
  G4: "Time and openings",
  G5: "Real journey",
  G6: "Contention and retries",
  G7: "Reliability",
  G8: "Evidence for later",
  G9: "Reproduction",
};

// Reads the reporter's lines. A run counts only if the process succeeded, every test
// written in the named files was executed, and none failed or was skipped.
export function testOutcome({ ok, output, stdout }, files = []) {
  const tests = [];
  for (const line of stdout.split("\n")) {
    if (!line.startsWith('{"name"')) continue;
    try {
      tests.push(JSON.parse(line));
    } catch {
      /* Cut short by a crash; the missing test is noticed below. */
    }
  }
  const count = (result) =>
    tests.filter((item) => item.result === result).length;
  const totals = {
    passed: count("passed"),
    failed: count("failed"),
    skipped: count("skipped"),
  };
  const problems = tests
    .filter((item) => item.result !== "passed")
    .map((item) => `${item.result}: ${item.name} ${item.error ?? ""}`.trim());
  const declared = files.reduce(
    (sum, file) =>
      sum + (readFileSync(file, "utf8").match(/^test\(/gm) ?? []).length,
    0,
  );
  if (files.length && declared !== tests.length)
    problems.push(`${tests.length} of ${declared} written tests ran`);
  if (!tests.length) problems.push("no test ran");
  if (!ok && !problems.length) problems.push("the test process failed");
  return {
    ok: ok && problems.length === 0,
    totals,
    tests,
    observation: `${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped`,
    problem: problems.length
      ? `${problems.join("\n")}${tests.length ? "" : `\n${output.slice(-1500)}`}`
      : undefined,
  };
}

// plan is the full list of { id, gates, title }. results maps an id to its outcome.
export function evaluate(plan, results) {
  const gates = Object.entries(GATES).map(([id, title]) => {
    const checks = plan
      .filter((check) => check.gates.includes(id))
      .map((check) => {
        const result = results.get(check.id);
        const status = !result
          ? "not run"
          : result.ok && result.observation?.trim()
            ? "passed"
            : "failed";
        return {
          id: check.id,
          title: check.title,
          status,
          observation: result?.observation ?? "",
          ...(result?.problem ? { problem: result.problem } : {}),
        };
      });
    const passed =
      checks.length > 0 && checks.every((check) => check.status === "passed");
    return { id, title, passed, checks };
  });
  return { passed: gates.every((gate) => gate.passed), gates };
}

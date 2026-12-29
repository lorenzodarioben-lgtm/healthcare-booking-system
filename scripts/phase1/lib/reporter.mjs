// A node:test reporter that writes one JSON line per finished test, with the
// observations it noted, so the verifier counts what really ran.
const TOTALS =
  /^(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) [\d.]+$/;

function describe({ name, file, details, skip, todo }, failed) {
  const error = details?.error;
  return {
    name,
    file,
    result: failed
      ? "failed"
      : skip !== undefined || todo !== undefined
        ? "skipped"
        : "passed",
    ms: Math.round(details?.duration_ms ?? 0),
    observations: [],
    ...(failed
      ? {
          error: String(
            error?.cause?.message ?? error?.message ?? "failed",
          ).slice(0, 1500),
        }
      : {}),
  };
}

export default async function* reporter(source) {
  // A test's own notes follow its result, so the result waits for the next one.
  let last = null;
  for await (const { type, data } of source) {
    if (data?.nesting > 0) continue;
    if (type === "test:diagnostic" && last && !TOTALS.test(data.message))
      last.observations.push(data.message);
    if (type !== "test:pass" && type !== "test:fail") continue;
    if (last) yield `${JSON.stringify(last)}\n`;
    last = describe(data, type === "test:fail");
  }
  if (last) yield `${JSON.stringify(last)}\n`;
}

// npm run verify:phase1
//
// Checks this working tree from a clean installation to a running stack and reports
// gates G1 to G9. It creates its own containers, volumes, credentials and ports,
// removes them afterwards, and never uses a .env file or an existing database.
//
//   --fast     only the checks that need neither Docker nor a clean installation
//   --traces   only start a stack, record the three traces, and stop
//
// Both of those say PARTIAL. Only the full command can report that Phase 1 passes.
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { evaluate, testOutcome } from "./lib/gates.mjs";
import { inspectHandoff } from "./lib/handoff.mjs";
import { checkManifests, scanImages } from "./lib/images.mjs";
import { npm, run, stopAll } from "./lib/process.mjs";
import { containsSecret, redact } from "./lib/redact.mjs";
import { inspectSource } from "./lib/scope.mjs";
import { createStack, requireLocalDocker, root } from "./lib/stack.mjs";

const KNOWN_OPTIONS = new Set(["--fast", "--traces"]);
const options = process.argv.slice(2);
const unknown = options.filter((option) => !KNOWN_OPTIONS.has(option));
if (unknown.length || options.length > 1) {
  console.error(`Unknown or combined options: ${options.join(" ")}`);
  process.exit(2);
}
const [mode = "--full"] = options;

const suite = (name) => join(root, "scripts/phase1/suites", `${name}.test.mjs`);
const below = (directory, ending) =>
  readdirSync(join(root, directory))
    .filter((name) => name.endsWith(ending))
    .map((name) => join(root, directory, name));

const PLAN = [
  ["source", ["G1"], "Repository, starting point and scope"],
  ["install", ["G2"], "Clean installs of all three packages"],
  ["lint", ["G2"], "Lint"],
  ["format", ["G2"], "Formatting"],
  ["repository", ["G2"], "Repository check"],
  [
    "scripts",
    ["G2", "G9"],
    "Script tests, including the verifier's own failures",
  ],
  ["appointment", ["G2"], "Appointment service tests"],
  ["notification", ["G2"], "Notification service tests"],
  ["audit-root", ["G2"], "Production audit: root"],
  ["audit-appointment", ["G2"], "Production audit: appointment service"],
  ["audit-notification", ["G2"], "Production audit: notification service"],
  ["compose", ["G2"], "Compose configuration"],
  ["manifests", ["G2"], "Kubernetes manifests"],
  ["build", ["G2"], "Three image builds"],
  ["scan", ["G2"], "Critical image scan"],
  ["start", ["G3", "G9"], "Fresh stack: migrate, seed, become healthy"],
  ["integration", ["G3", "G4", "G6"], "PostgreSQL integration tests"],
  ["openings", ["G4"], "Free times over HTTP"],
  ["journey", ["G4", "G5"], "Patient and staff journey"],
  ["contention", ["G6"], "Races, retries and stale writes"],
  ["traces", ["G8"], "Three recorded scenarios"],
  ["limits", ["G7"], "Rate limit"],
  ["reliability", ["G7"], "Broker, worker, Redis and database outages"],
  ["logs", ["G7"], "Service logs carry no secrets or patient text"],
  ["recreate", ["G3", "G5"], "Containers recreated over the same data"],
  ["restore", ["G3"], "Backup and restore drill"],
  ["handoff", ["G9"], "Handoff names real routes, commands and files"],
  ["cleanup", ["G9"], "Everything this run created is gone"],
  ["unchanged", ["G9"], "The files verified are the files left behind"],
].map(([id, gates, title]) => ({ id, gates, title }));

const MANUAL = [
  "G1: whether each change is justified and nothing unrelated was altered (read the diff)",
  "G9: whether the handoff is clear and complete for its reader",
];

const started = Date.now();
const results = new Map();
const evidence = join(root, "tmp", "phase1", "latest");
const working = join(root, "tmp", "phase1", `run-${started}`);
let stack = null;

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

async function check(id, work) {
  const { title } = PLAN.find((item) => item.id === id);
  const from = Date.now();
  let result;
  try {
    result = await work();
  } catch (error) {
    result = { ok: false, observation: "", problem: error.message };
  }
  result = {
    ...result,
    ms: Date.now() - from,
    observation: redact(result.observation ?? ""),
    problem: result.problem ? redact(result.problem) : undefined,
  };
  results.set(id, result);
  if (result.output)
    writeFileSync(join(working, "logs", `${id}.log`), redact(result.output));
  console.log(
    `${result.ok ? "ok  " : "FAIL"} ${title} (${seconds(result.ms)})${result.observation ? `: ${result.observation}` : ""}`,
  );
  if (!result.ok && result.problem)
    console.log(result.problem.replace(/^/gm, "       "));
  for (const item of result.tests ?? [])
    for (const note of item.observations) console.log(`       ${redact(note)}`);
  return result.ok;
}

// A command that must exit 0. describe turns its output into the observation.
const command = (work, describe) => async () => {
  const result = await work();
  const observation = result.ok ? describe(result) : "";
  return {
    ok: result.ok && Boolean(observation),
    observation,
    output: result.output,
    problem: result.ok ? undefined : result.output.slice(-3000),
  };
};

const reporter = pathToFileURL(
  join(root, "scripts/phase1/lib/reporter.mjs"),
).href;
const testEnv = (extra = {}) => ({
  ...process.env,
  NODE_OPTIONS: `--test-reporter=${reporter}`,
  ...extra,
});

// Runs an existing npm test script unchanged, reading exact results from it.
const npmTests =
  (script, directory, files, extra, timeoutMs = 300000) =>
  async () => {
    const result = await npm(["run", "--silent", script], {
      cwd: join(root, directory),
      env: testEnv(extra),
      timeoutMs,
    });
    return { ...testOutcome(result, files), output: result.output };
  };

const liveSuite = (name, timeoutMs) => async () => {
  const result = await run(
    process.execPath,
    ["--test", "--test-timeout=180000", suite(name)],
    { cwd: root, env: testEnv({ HARBOUR_STACK: stack.file }), timeoutMs },
  );
  return {
    ...testOutcome(result, [suite(name)]),
    output: result.output,
  };
};

async function fingerprint() {
  const listed = await run(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root },
  );
  if (!listed.ok) throw new Error("git could not list the working tree");
  const hash = createHash("sha256");
  let files = 0;
  for (const file of listed.stdout.split("\0").filter(Boolean).sort()) {
    if (!existsSync(join(root, file))) continue;
    hash.update(`${file}\0`).update(readFileSync(join(root, file)));
    files += 1;
  }
  return { files, digest: hash.digest("hex") };
}

const audit = (directory) =>
  command(
    async () => {
      const result = await npm(
        ["audit", "--omit=dev", "--audit-level=high", "--json"],
        { cwd: join(root, directory) },
      );
      let counts = null;
      try {
        counts = JSON.parse(result.stdout).metadata.vulnerabilities;
      } catch {
        result.ok = false;
        result.output = `BLOCKED: no audit result\n${result.output}`;
      }
      return { ...result, counts };
    },
    ({ counts }) =>
      `${counts.high} high, ${counts.critical} critical, ${counts.total} in total`,
  );

function staticChecks() {
  const script = (name) =>
    command(
      () => npm(["run", "--silent", name], { cwd: root }),
      () => "exit 0",
    );
  return [
    check("lint", script("lint")),
    check("format", script("format:check")),
    check("repository", script("verify:repository")),
    check("scripts", npmTests("test:scripts", ".")),
    check("appointment", npmTests("test", "appointment-service")),
    check("notification", npmTests("test", "notification-service")),
    check("audit-root", audit(".")),
    check("audit-appointment", audit("appointment-service")),
    check("audit-notification", audit("notification-service")),
  ];
}

const install = async () => {
  const folders = [".", "appointment-service", "notification-service"];
  const done = await Promise.all(
    folders.map((folder) =>
      npm(["ci", "--no-fund", "--no-audit"], {
        cwd: join(root, folder),
        timeoutMs: 300000,
      }),
    ),
  );
  const failed = done.find((result) => !result.ok);
  return {
    ok: !failed,
    observation: failed ? "" : `npm ci exit 0 in ${folders.length} packages`,
    output: done.map((result) => result.output).join("\n"),
    problem: failed?.output.slice(-2000),
  };
};

const start = async () => {
  await stack.must(["up", "--detach", "--no-build", "--wait"], {
    timeoutMs: 300000,
  });
  await stack.createStaff();
  const published = [];
  for (const [service, port] of Object.entries(stack.ports)) {
    const { NetworkSettings: network } = await stack.container(service);
    for (const binding of Object.values(network.Ports ?? {}).flat()) {
      if (!binding) continue;
      published.push(`${binding.HostIp}:${binding.HostPort}`);
      if (binding.HostIp !== "127.0.0.1" || Number(binding.HostPort) !== port)
        throw new Error(`${service} is published on ${binding.HostIp}`);
    }
  }
  const query = async (sql) =>
    (
      await stack.must([
        "exec",
        "-T",
        "postgres",
        "psql",
        "--username",
        "harbour",
        "--dbname",
        "healthcare",
        "--tuples-only",
        "--no-align",
        "--command",
        sql,
      ])
    ).stdout.trim();
  const applied = Number(await query("SELECT COUNT(*) FROM schema_migrations"));
  const files = below("appointment-service/src/data/migrations", ".sql").length;
  const [clinicians, named] = (
    await query(
      "SELECT COUNT(*), COUNT(DISTINCT full_name) FROM doctors WHERE schedule_time_zone = 'Australia/Melbourne'",
    )
  )
    .split("|")
    .map(Number);
  if (applied !== files)
    throw new Error(`${applied} of ${files} migrations were applied`);
  if (!clinicians || clinicians !== named)
    throw new Error("Seeding did not produce one row for each clinician");
  return {
    ok: true,
    observation: `three API instances started together on an empty database: ${applied} migrations once, ${clinicians} clinicians once; ${published.length} ports, all on 127.0.0.1`,
  };
};

const traces = async () => {
  const folder = join(working, "traces");
  const result = await run(
    process.execPath,
    [join(root, "scripts/phase1/record-traces.mjs"), folder],
    {
      cwd: root,
      env: { ...process.env, HARBOUR_STACK: stack.file },
      timeoutMs: 180000,
    },
  );
  if (!result.ok)
    return { ok: false, output: result.output, problem: result.output };
  // Read back from disk and judge again, so what is reported is what was written.
  const { traceProblems } = await import("./lib/traces.mjs");
  const manifest = JSON.parse(
    readFileSync(join(folder, "manifest.json"), "utf8"),
  );
  const problems = [];
  for (const { file, sha256 } of manifest.files) {
    const text = readFileSync(join(folder, file), "utf8");
    if (createHash("sha256").update(text).digest("hex") !== sha256)
      problems.push(`${file} does not match its checksum`);
    if (containsSecret(text)) problems.push(`${file} contains a secret`);
    problems.push(...traceProblems(JSON.parse(text)));
  }
  const ids = manifest.files.map((item) => item.scenario).join("");
  if (ids !== "ABC") problems.push(`scenarios recorded: ${ids}`);
  return {
    ok: problems.length === 0,
    observation: result.stdout.trim().split("\n").join(" | "),
    output: result.output,
    problem: problems.join("\n") || undefined,
  };
};

const logs = async () => {
  const { stdout } = await stack.must(["logs", "--no-color"]);
  const services = ["appointment-service", "notification-service"];
  const lines = stdout
    .split("\n")
    .filter((line) => services.some((name) => line.startsWith(name)));
  const bad = lines.filter(
    (line) =>
      containsSecret(line) ||
      /Alex Journey|Reliability Patient|Must not be saved|password/i.test(line),
  );
  return {
    ok: lines.length > 0 && bad.length === 0,
    observation: `${lines.length} log lines examined, none with a credential, token, name or note`,
    problem: bad.slice(0, 5).join("\n") || undefined,
  };
};

async function removeStack() {
  if (!stack) return;
  const mine = stack;
  stack = null;
  await mine.remove();
}

async function full() {
  const before = await fingerprint();
  await check("source", () => inspectSource(root));
  const docker = await requireLocalDocker();
  // From here on an older result no longer describes the latest run, even if this one
  // is interrupted before it can report.
  rmSync(evidence, { recursive: true, force: true });
  console.log(`Docker: ${docker}. Node ${process.version}.`);
  stack = await createStack();
  const { project } = stack;
  console.log(`Isolated project: ${project}\n`);

  const [installed, built] = await Promise.all([
    check("install", install),
    check(
      "build",
      command(
        () => stack.compose(["build", "--pull"], { timeoutMs: 900000 }),
        () => "appointment-service, notification-service and frontend built",
      ),
    ),
  ]);
  if (!installed) return;

  await Promise.all([
    ...staticChecks(),
    check(
      "compose",
      command(
        () =>
          run(
            "docker",
            ["compose", "--env-file", ".env.example", "config", "--quiet"],
            { cwd: root },
          ),
        () => "valid with .env.example",
      ),
    ),
    check("manifests", () => checkManifests(root, project)),
    check("handoff", () => inspectHandoff(root)),
  ]);
  if (!built) return;

  const [running] = await Promise.all([
    check("start", start),
    check("scan", () => scanImages(stack)),
  ]);
  if (running) {
    const integrationFiles = below(
      "appointment-service/tests/integration",
      ".test.js",
    );
    await Promise.all([
      check(
        "integration",
        npmTests("test:integration", "appointment-service", integrationFiles, {
          TEST_DATABASE_URL: stack.databaseUrl,
        }),
      ),
      check("journey", liveSuite("journey", 180000)),
    ]);
    await Promise.all([
      check("openings", liveSuite("openings", 180000)),
      check("contention", liveSuite("contention", 240000)),
    ]);
    await Promise.all([
      check("traces", traces),
      check("limits", liveSuite("limits", 90000)),
      check(
        "restore",
        command(
          () =>
            npm(["run", "--silent", "verify:backup-restore"], {
              cwd: root,
              timeoutMs: 240000,
            }),
          ({ output }) =>
            `${(output.match(/^PASS/gm) ?? []).length} comparisons matched in the restored database`,
        ),
      ),
    ]);
    await check("reliability", liveSuite("reliability", 600000));
    await check("logs", logs);
    await check("recreate", liveSuite("recreate", 300000));
  }
  await check("cleanup", async () => {
    await removeStack();
    return {
      ok: true,
      observation: `no container, volume or network of ${project} remains`,
    };
  });
  await check("unchanged", async () => {
    const after = await fingerprint();
    return {
      ok: after.digest === before.digest,
      observation: `${after.files} files, sha256 ${after.digest.slice(0, 16)}${after.digest === before.digest ? ", identical before and after" : ""}`,
      problem:
        after.digest === before.digest
          ? undefined
          : "Files changed while they were being verified",
    };
  });
}

async function tracesOnly() {
  await requireLocalDocker();
  stack = await createStack();
  await stack.must(["up", "--build", "--detach", "--wait"], {
    timeoutMs: 900000,
  });
  await stack.createStaff();
  if (await check("traces", traces)) {
    rmSync(join(evidence, "traces"), { recursive: true, force: true });
    cpSync(join(working, "traces"), join(evidence, "traces"), {
      recursive: true,
    });
  }
}

function report() {
  const verdict = evaluate(PLAN, results);
  const tests = {};
  for (const [id, result] of results)
    if (result.totals) tests[id] = result.totals;
  const summary = {
    passed: verdict.passed,
    finishedAt: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
    node: process.version,
    head: results.get("source")?.head,
    tests,
    gates: verdict.gates,
    observations: Object.fromEntries(
      [...results]
        .filter(([, result]) => result.tests)
        .map(([id, result]) => [
          id,
          result.tests.map((item) => ({
            name: item.name,
            result: item.result,
            observations: item.observations.map(redact),
          })),
        ]),
    ),
    needsManualReview: MANUAL,
  };
  console.log("\nGate results");
  for (const gate of verdict.gates) {
    console.log(`${gate.passed ? "PASS" : "FAIL"} ${gate.id} ${gate.title}`);
    for (const item of gate.checks)
      if (item.status !== "passed")
        console.log(`       ${item.status}: ${item.title}`);
  }
  console.log("\nTests that ran");
  let sum = { passed: 0, failed: 0, skipped: 0 };
  for (const [id, totals] of Object.entries(tests)) {
    console.log(
      `  ${id.padEnd(14)} ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped`,
    );
    sum = Object.fromEntries(
      Object.entries(sum).map(([key, value]) => [key, value + totals[key]]),
    );
  }
  console.log(
    `  ${"all".padEnd(14)} ${sum.passed} passed, ${sum.failed} failed, ${sum.skipped} skipped`,
  );
  console.log("\nNot automated; a person has to judge");
  for (const item of MANUAL) console.log(`  ${item}`);
  const text = `${JSON.stringify({ ...summary, totals: sum }, null, 2)}\n`;
  if (containsSecret(text)) {
    console.log("\nThe summary contained a secret and was not written.");
    return false;
  }
  writeFileSync(join(working, "summary.json"), text);
  cpSync(working, evidence, { recursive: true });
  console.log(`\nEvidence: ${relative(root, evidence)}`);
  return verdict.passed;
}

for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    console.log(`\n${signal}: stopping and cleaning up`);
    stopAll();
    await removeStack().catch((error) => console.error(redact(error.message)));
    process.exit(130);
  });

mkdirSync(join(working, "logs"), { recursive: true });
let passed = false;
try {
  if (mode === "--full") {
    await full();
    passed = report();
    console.log(
      `\n${passed ? "Phase 1 verification passed" : "Phase 1 verification FAILED"} in ${seconds(Date.now() - started)}.`,
    );
  } else {
    if (mode === "--fast") await Promise.all(staticChecks());
    else await tracesOnly();
    passed =
      results.size > 0 && [...results.values()].every((result) => result.ok);
    console.log(
      `\nPARTIAL: ${results.size} checks ${passed ? "passed" : "ran and at least one failed"}. This is not a Phase 1 result.`,
    );
  }
} catch (error) {
  passed = false;
  console.error(`\nVerification stopped: ${redact(error.message)}`);
} finally {
  try {
    await removeStack();
  } catch (error) {
    passed = false;
    console.error(redact(error.message));
  }
  rmSync(working, { recursive: true, force: true });
}
process.exitCode = passed ? 0 : 1;

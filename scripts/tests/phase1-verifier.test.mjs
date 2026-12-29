// The verifier has to be able to say no. Each of these gives it a real failure and
// checks that it cannot come out as a success.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GATES, evaluate, testOutcome } from "../phase1/lib/gates.mjs";
import { handoffProblems } from "../phase1/lib/handoff.mjs";
import { npm, run, until } from "../phase1/lib/process.mjs";
import { redact, registerSecret } from "../phase1/lib/redact.mjs";
import { localEnvironment } from "../local-setup.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const reporter = pathToFileURL(
  join(root, "scripts/phase1/lib/reporter.mjs"),
).href;
// These tests are themselves run by node --test, whose context must not be inherited.
const environment = (extra = {}) => {
  const env = {
    ...process.env,
    NODE_OPTIONS: `--test-reporter=${reporter}`,
    ...extra,
  };
  delete env.NODE_TEST_CONTEXT;
  if (!("TEST_DATABASE_URL" in extra)) delete env.TEST_DATABASE_URL;
  if (!("HARBOUR_STACK" in extra)) delete env.HARBOUR_STACK;
  return env;
};

async function outcomeOf(context, source) {
  const directory = mkdtempSync(join(tmpdir(), "phase1-verifier-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "sample.test.mjs");
  writeFileSync(file, `import test from "node:test";\n${source}\n`);
  const result = await run(process.execPath, ["--test", file], {
    cwd: directory,
    env: environment(),
  });
  return testOutcome(result, [file]);
}

test("a passing suite passes, with its observations", async (context) => {
  const outcome = await outcomeOf(
    context,
    'test("fine", (t) => { t.diagnostic("saw one row"); });',
  );
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.totals, { passed: 1, failed: 0, skipped: 0 });
  assert.deepEqual(outcome.tests[0].observations, ["saw one row"]);
});

test("a broken assertion, a skipped or unfinished test, an empty suite and a crash all fail", async (context) => {
  const ok = 'test("fine", () => {});';
  const samples = {
    "failed: broken": `${ok}\ntest("broken", () => { throw new Error("1 is not 2"); });`,
    "skipped: later": `${ok}\ntest("later", { skip: true }, () => {});`,
    "skipped: someday": `${ok}\ntest("someday", { todo: true }, () => {});`,
    "no test ran": "",
    "1 of 2 written tests ran": `${ok}\nif (process.env.NEVER_SET)\ntest("hidden", () => {});`,
  };
  await Promise.all(
    Object.entries(samples).map(async ([expected, source]) => {
      const outcome = await outcomeOf(context, source);
      assert.equal(outcome.ok, false, expected);
      if (source) assert.ok(outcome.problem.includes(expected), expected);
    }),
  );
  const cutShort = await outcomeOf(
    context,
    `${ok}\nprocess.exit(0);\ntest("never reached", () => {});`,
  );
  assert.equal(cutShort.ok, false);
});

test("the PostgreSQL suite fails, and never skips, without a database or with an unreachable one", async () => {
  const attempt = async (extra) =>
    testOutcome(
      await npm(["run", "--silent", "test:integration"], {
        cwd: join(root, "appointment-service"),
        env: environment(extra),
        timeoutMs: 90000,
      }),
    );
  const [missing, unreachable] = await Promise.all([
    attempt({}),
    attempt({ TEST_DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" }),
  ]);
  for (const outcome of [missing, unreachable]) {
    assert.equal(outcome.ok, false);
    assert.equal(outcome.totals.passed, 0);
    assert.equal(outcome.totals.skipped, 0);
    assert.ok(outcome.totals.failed > 0);
  }
});

test("a live suite fails when it is not given a stack", async () => {
  const file = join(root, "scripts/phase1/suites/journey.test.mjs");
  const result = await run(process.execPath, ["--test", file], {
    env: environment(),
  });
  assert.equal(testOutcome(result, [file]).ok, false);
});

test("the whole command exits with an error for a bad option or an unusable Docker", async () => {
  const command = join(root, "scripts/phase1/verify.mjs");
  const [option, docker] = await Promise.all([
    run(process.execPath, [command, "--everything"], { env: environment() }),
    run(process.execPath, [command], {
      env: environment({ DOCKER_HOST: "tcp://192.0.2.1:2375" }),
      timeoutMs: 60000,
    }),
  ]);
  assert.equal(option.code, 2);
  assert.equal(docker.code, 1);
  assert.match(docker.output, /remote engine/);
  assert.doesNotMatch(docker.output, /verification passed/);
});

test("child failures, missing programs and timeouts are never successes", async () => {
  const node = (source, options) =>
    run(process.execPath, ["-e", source], options);
  assert.equal((await node("process.exit(7)")).code, 7);
  assert.equal((await node("process.exit(7)")).ok, false);
  assert.equal((await run("no-such-program-here", [])).ok, false);
  const slow = await node("setInterval(() => {}, 1000)", { timeoutMs: 300 });
  assert.deepEqual([slow.ok, slow.timedOut], [false, true]);
  assert.ok(slow.ms < 20000);
  await assert.rejects(
    () => until(() => false, "something happens", 50, 10),
    /Timed out waiting until something happens/,
  );
});

test("once a run is stopped only cleanup can start anything", async () => {
  const module = pathToFileURL(join(root, "scripts/phase1/lib/process.mjs"));
  const result = await run(process.execPath, [
    "--input-type=module",
    "--eval",
    `import { run, stopAll } from ${JSON.stringify(module.href)};
     stopAll();
     const work = await run(process.execPath, ["--version"]);
     const cleanup = await run(process.execPath, ["--version"], { cleanup: true });
     console.log(work.ok, cleanup.ok);`,
  ]);
  assert.equal(result.stdout.trim(), "false true");
});

test("a gate needs every one of its checks to run, pass and say what it saw", () => {
  const plan = Object.keys(GATES).map((gate) => ({
    id: `check-${gate}`,
    gates: [gate],
    title: gate,
  }));
  plan.push({ id: "shared", gates: ["G3", "G9"], title: "shared" });
  const good = () =>
    new Map(plan.map(({ id }) => [id, { ok: true, observation: "seen" }]));
  assert.equal(evaluate(plan, good()).passed, true);
  const failing = (change) => {
    const results = good();
    change(results);
    const verdict = evaluate(plan, results);
    assert.equal(verdict.passed, false);
    return verdict.gates.filter((gate) => !gate.passed).map((gate) => gate.id);
  };
  assert.deepEqual(
    failing((all) => all.delete("shared")),
    ["G3", "G9"],
  );
  assert.deepEqual(
    failing((all) => all.set("check-G6", { ok: false, observation: "seen" })),
    ["G6"],
  );
  assert.deepEqual(
    failing((all) => all.set("check-G8", { ok: true, observation: " " })),
    ["G8"],
  );
  assert.equal(evaluate([], new Map()).passed, false);
});

test("secrets are removed from anything printed", () => {
  registerSecret("a-generated-credential");
  const text = redact(
    "password a-generated-credential at postgres://harbour:pw@host/db with Bearer abc.def and eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl",
  );
  assert.doesNotMatch(text, /a-generated-credential|harbour:pw|abc\.def|eyJ/);
});

test("the handoff check notices wrong routes, commands, links and missing sections", () => {
  const facts = {
    routes: new Set(["GET /openings", "PUT /appointments/:id"]),
    scripts: new Set(["verify:phase1"]),
    exists: (link) => link === "openapi.yaml",
  };
  const { problems, named } = handoffProblems(
    "# Start\n`GET /api/openings?doctorIds=1` `PUT /appointments/:id` `GET /slots` npm run verify:phase1 npm run nope [a](openapi.yaml) [b](gone.md)",
    facts,
  );
  assert.equal(named, 3);
  for (const expected of [
    "no such route: GET /slots",
    "npm run nope does not exist",
    "broken link: gone.md",
    'no section about "Routes"',
  ])
    assert.ok(problems.includes(expected), expected);
  assert.equal(
    problems.filter((item) => !item.startsWith("no section")).length,
    3,
  );
});

test("a generated local environment has no placeholder left and matching database credentials", () => {
  const example =
    "# Optional Docker Compose local-development values.\n# Copy this file to .env.\nENV=development\nPOSTGRES_PASSWORD=replace-with-a\nDB_PASSWORD=replace-with-a\nJWT_SECRET=replace-with-b\n";
  const [first, second] = [
    localEnvironment(example),
    localEnvironment(example),
  ];
  assert.doesNotMatch(first, /replace-with|Copy this file/);
  const value = (text, name) =>
    text.match(new RegExp(`^${name}=(.+)$`, "m"))[1];
  assert.equal(value(first, "POSTGRES_PASSWORD"), value(first, "DB_PASSWORD"));
  assert.ok(value(first, "JWT_SECRET").length >= 32);
  assert.notEqual(value(first, "JWT_SECRET"), value(second, "JWT_SECRET"));
});

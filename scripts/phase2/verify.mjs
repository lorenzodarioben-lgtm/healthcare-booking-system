// Checks the website. Each group really runs, and any failure fails the command.
//
//   npm run verify:phase2                everything, against the running local stack
//   npm run verify:phase2 -- --offline   only what needs no stack, as in CI
//
// The connected journeys register invented people and book far-future visits, so run them
// only against a local synthetic stack. BASE_URL chooses another gateway.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { inspectSite } from "./site.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const frontend = join(root, "frontend");
const out = join(root, "tmp/phase2");
const offline = process.argv.includes("--offline");
const base = process.env.BASE_URL ?? "http://localhost:30080";
mkdirSync(out, { recursive: true });

const secrets = [];
/** Staff details come from the ignored local file and only ever travel in the environment. */
function staff() {
  if (process.env.HARBOUR_STAFF_EMAIL && process.env.HARBOUR_STAFF_PASSWORD)
    return {};
  const path = join(root, ".env.access");
  if (!existsSync(path))
    throw new Error(
      "Staff journeys need an account. Run npm run local:access first.",
    );
  const values = Object.fromEntries(
    readFileSync(path, "utf8")
      .split(/\r?\n/)
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [
        line.slice(0, line.indexOf("=")),
        line.slice(line.indexOf("=") + 1).trim(),
      ]),
  );
  secrets.push(values.STAFF_PASSWORD);
  return {
    HARBOUR_STAFF_EMAIL: values.STAFF_EMAIL,
    HARBOUR_STAFF_PASSWORD: values.STAFF_PASSWORD,
  };
}
const clean = (text) =>
  secrets
    .filter(Boolean)
    .reduce((kept, secret) => kept.replaceAll(secret, "[hidden]"), text);

function run(command, args, env = {}) {
  return new Promise((done) => {
    const child = spawn([command, ...args].join(" "), {
      cwd: frontend,
      env: { ...process.env, ...env },
      shell: true,
    });
    let text = "";
    child.stdout.on("data", (data) => (text += data));
    child.stderr.on("data", (data) => (text += data));
    child.on("error", (error) => done({ ok: false, text: String(error) }));
    child.on("close", (code) => done({ ok: code === 0, text: clean(text) }));
  });
}

const results = [];
async function check(group, name, work) {
  const began = Date.now();
  let result;
  try {
    result = await work();
  } catch (error) {
    result = { ok: false, detail: error.message };
  }
  results.push({
    group,
    name,
    ...result,
    seconds: (Date.now() - began) / 1000,
  });
  const { ok, detail = "" } = results.at(-1);
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`,
  );
}
const last = (text, lines = 25) =>
  text.trim().split(/\r?\n/).slice(-lines).join("\n      ");

console.log("Without the stack");
await Promise.all([
  check("offline", "Types", async () => {
    const { ok, text } = await run("npm", ["run", "typecheck", "--silent"]);
    return { ok, detail: ok ? "" : last(text) };
  }),
  check(
    "offline",
    "Unit tests: time, openings, retries, desk, replay",
    async () => {
      const { ok, text } = await run("npm", ["test", "--silent"]);
      const count = (word) =>
        Number(text.match(new RegExp(`${word} (\\d+)`))?.[1]);
      const good = ok && count("pass") > 0 && count("skipped") === 0;
      return {
        ok: good,
        detail: good ? `${count("pass")} passed` : last(text),
      };
    },
  ),
]);
await check("offline", "Production build", async () => {
  const { ok, text } = await run("npx", ["vite", "build"]);
  return { ok, detail: ok ? "" : last(text) };
});
await check("offline", "The built site: policy, secrets, first load", () =>
  inspectSite(frontend, gzipSync),
);

if (!offline) {
  console.log(`\nConnected to ${base}`);
  await check(
    "connected",
    "The gateway serves the site and the API",
    async () => {
      const see = async (path) => {
        const answer = await fetch(base + path, { redirect: "manual" });
        return `${answer.status} ${answer.headers.get("content-type")?.split(";")[0]}`;
      };
      const expected = {
        "/healthz": "200 text/plain",
        "/": "200 text/html",
        "/book": "200 text/html",
        "/admin/people": "200 text/html",
        "/observatory": "200 text/html",
        "/nowhere": "404 text/html",
        "/assets/none.js": "404 text/html",
        "/api/ready": "200 application/json",
        "/api/nowhere": "404 application/json",
      };
      const wrong = [];
      for (const [path, want] of Object.entries(expected)) {
        const got = await see(path);
        if (got !== want) wrong.push(`${path}: ${got}, expected ${want}`);
      }
      return { ok: !wrong.length, detail: wrong.join("\n      ") };
    },
  );
  await check("connected", "Journeys in real browsers", async () => {
    const report = join(out, "journeys.json");
    writeFileSync(report, "{}");
    const { ok, text } = await run("npx", ["playwright", "test"], {
      ...staff(),
      BASE_URL: base,
    });
    writeFileSync(join(out, "journeys.log"), text);
    const { stats, suites = [] } = JSON.parse(readFileSync(report, "utf8"));
    const lines = suites.map((suite) => {
      const specs = [];
      const walk = (item) => {
        specs.push(...(item.specs ?? []));
        (item.suites ?? []).forEach(walk);
      };
      walk(suite);
      const passed = specs.filter((spec) => spec.ok).length;
      const kind = suite.file.startsWith("observatory")
        ? "recorded data, no service"
        : "connected";
      return `${suite.file}: ${passed} of ${specs.length} (${kind})`;
    });
    const good =
      ok &&
      stats?.expected > 0 &&
      !stats.skipped &&
      !stats.unexpected &&
      !stats.flaky;
    return {
      ok: good,
      detail: [...lines, ...(good ? [] : [last(text, 60)])].join("\n      "),
    };
  });
}

const failed = results.filter((item) => !item.ok);
writeFileSync(
  join(out, "summary.json"),
  `${JSON.stringify({ at: new Date().toISOString(), base: offline ? null : base, results }, null, 2)}\n`,
);
console.log(
  `\n${results.length - failed.length} of ${results.length} checks passed.${offline ? " The connected journeys were not run." : ""}`,
);
console.log(
  "Not checked here: how it looks, print, and assistive technology with a person using it.",
);
process.exitCode = failed.length ? 1 : 0;

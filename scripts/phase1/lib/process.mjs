// Runs child processes the same way on Windows and Linux: no shell, a deadline for
// everything, and an exit status that is never lost on the way back.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { redact } from "./redact.mjs";

const running = new Set();
let stopped = false;

export function stopTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

// After this nothing new starts except cleanup, so work that was under way cannot
// create something behind the back of the code that removes it.
export function stopAll() {
  stopped = true;
  for (const child of running) stopTree(child);
}

// Resolves with the outcome and never rejects, so a caller has to look at `ok`. A
// missing program, a signal, and a timeout are all failures.
export function run(
  command,
  args,
  { cwd, env = process.env, input, timeoutMs = 120000, cleanup = false } = {},
) {
  if (stopped && !cleanup)
    return Promise.resolve({
      ok: false,
      code: null,
      timedOut: false,
      ms: 0,
      stdout: "",
      output: `${command}: not started, the run was stopped`,
    });
  return new Promise((resolve) => {
    const started = Date.now();
    let output = "";
    let stdout = "";
    let timedOut = false;
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    running.add(child);
    const timer = setTimeout(() => {
      timedOut = true;
      stopTree(child);
    }, timeoutMs);
    const finish = (code, problem) => {
      clearTimeout(timer);
      running.delete(child);
      resolve({
        ok: code === 0 && !timedOut,
        code,
        timedOut,
        ms: Date.now() - started,
        stdout,
        output: redact(problem ? `${output}\n${problem}` : output),
      });
    };
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", (error) => finish(null, `${command}: ${error.message}`));
    child.on("close", (code) =>
      finish(
        code,
        timedOut ? `Stopped after ${Math.round(timeoutMs / 1000)} s` : "",
      ),
    );
    if (input !== undefined) {
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
  });
}

// npm is a batch file on Windows, which cannot be started without a shell. Running its
// JavaScript entry point avoids the shell and its quoting rules on every platform.
function npmCli() {
  const nodeDirectory = dirname(process.execPath);
  const candidates = [
    process.env.npm_execpath,
    join(nodeDirectory, "node_modules/npm/bin/npm-cli.js"),
    join(nodeDirectory, "../lib/node_modules/npm/bin/npm-cli.js"),
  ];
  const found = candidates.find(
    (path) => path?.endsWith("npm-cli.js") && existsSync(path),
  );
  if (!found) throw new Error("npm was not found beside this Node.js");
  return found;
}

export const npm = (args, options) =>
  run(process.execPath, [npmCli(), ...args], options);

export async function until(check, label, timeoutMs = 60000, everyMs = 250) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    if (Date.now() > deadline)
      throw new Error(
        redact(`Timed out waiting until ${label} (last: ${String(last)})`),
      );
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}

// Automated checks of the working tree itself: where it came from, what it must not
// contain, and whether anything in it looks like a secret.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { run } from "./process.mjs";

const START = "121e01249e0ec704b889b73b423dc979144e208a";
const REPOSITORY =
  /[/:]lorenzodarioben-lgtm\/healthcare-booking-system(\.git)?$/;
// Phase 2 owns the website and its checks. A visual file anywhere else is still a stray.
const WEBSITE = "frontend/";
const VISUAL =
  /\.(html?|css|scss|jsx|tsx|vue|svelte|png|jpe?g|gif|webp|avif|svg|ico|mp4|webm|woff2?|ttf|otf)$/i;
const MARKERS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /AKIA[0-9A-Z]{16}/,
  /(?:ghp|gho|github_pat)_[A-Za-z0-9_]{20,}/,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/,
];

export async function inspectSource(root) {
  const git = async (...args) => {
    const result = await run("git", args, { cwd: root });
    if (!result.ok) throw new Error(`git ${args[0]}: ${result.output.trim()}`);
    return result.stdout;
  };
  const problems = [];
  const origin = (await git("remote", "get-url", "origin")).trim();
  if (!REPOSITORY.test(origin)) problems.push("origin is another repository");
  const ancestry = await run(
    "git",
    ["merge-base", "--is-ancestor", START, "HEAD"],
    { cwd: root },
  );
  if (!ancestry.ok) problems.push("the verified restart is not an ancestor");
  const split = (text) => text.split("\0").filter(Boolean);
  const changed = split(await git("diff", "--name-only", "-z", START));
  const added = split(
    await git("ls-files", "--others", "--exclude-standard", "-z"),
  );
  const touched = [...new Set([...changed, ...added])];
  const visual = touched.filter(
    (file) => !file.startsWith(WEBSITE) && VISUAL.test(file),
  );
  if (visual.length)
    problems.push(`visual files outside the website: ${visual.join(", ")}`);
  if (existsSync(join(root, "README.md")))
    problems.push("a root README exists");
  for (const file of touched) {
    const path = join(root, file);
    if (!existsSync(path) || statSync(path).size > 2_000_000) continue;
    const text = readFileSync(path, "utf8");
    if (MARKERS.some((marker) => marker.test(text)))
      problems.push(`possible secret in ${file}`);
  }
  const whitespace = await run("git", ["diff", "--check"], { cwd: root });
  if (!whitespace.ok) problems.push(whitespace.output.trim());
  const head = (await git("rev-parse", "HEAD")).trim();
  return {
    ok: problems.length === 0,
    head,
    observation: `HEAD ${head.slice(0, 7)}, descends from 121e012; ${changed.length} tracked files changed, ${added.length} new${problems.length ? "" : "; no root README, no visual files outside frontend/, no secret markers"}`,
    problem: problems.join("\n") || undefined,
  };
}

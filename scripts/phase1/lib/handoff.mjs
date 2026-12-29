// Checks the handoff's facts: that the commands, files and routes it names exist. It
// cannot judge whether the document is clear; a person has to read it.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const HANDOFF = "docs/phase-2-handoff.md";
const TOPICS = [
  "Start",
  "Sign in",
  "Routes",
  "Book",
  "Errors",
  "Retry",
  "Traces",
  "Limits",
  "Recover",
  "Checked",
];

export function handoffProblems(text, { routes, scripts, exists }) {
  const problems = [];
  const headings = [...text.matchAll(/^#+ (.+)$/gm)].map((match) => match[1]);
  for (const topic of TOPICS)
    if (!headings.some((heading) => heading.includes(topic)))
      problems.push(`no section about "${topic}"`);
  for (const [, script] of text.matchAll(/npm run ([\w:-]+)/g))
    if (!scripts.has(script)) problems.push(`npm run ${script} does not exist`);
  for (const [, link] of text.matchAll(/\]\((?!https?:|#)([^)#\s]+)[^)]*\)/g))
    if (!exists(link)) problems.push(`broken link: ${link}`);
  let named = 0;
  for (const [, method, path] of text.matchAll(
    /`(GET|POST|PUT|DELETE) (\/[^`\s?]*)[^`]*`/g,
  )) {
    named += 1;
    const plain = path
      .replace(/^\/api(?=\/)/, "")
      .replace(/:\w+|\{\w+\}/g, ":id");
    if (!routes.has(`${method} ${plain}`))
      problems.push(`no such route: ${method} ${path}`);
  }
  if (!named) problems.push("no route is named");
  return { problems, named };
}

export function inspectHandoff(root) {
  const file = join(root, HANDOFF);
  if (!existsSync(file)) throw new Error(`${HANDOFF} is missing`);
  const read = (path) => readFileSync(join(root, path), "utf8");
  const routes = new Set(
    [
      ...read("appointment-service/src/http/routes.js").matchAll(
        /router\.(get|post|put|delete)\("([^"]+)"/g,
      ),
    ].map(([, method, path]) => `${method.toUpperCase()} ${path}`),
  );
  const scripts = new Set(
    ["package.json", "appointment-service/package.json"].flatMap((path) =>
      Object.keys(JSON.parse(read(path)).scripts),
    ),
  );
  const { problems, named } = handoffProblems(readFileSync(file, "utf8"), {
    routes,
    scripts,
    exists: (link) => existsSync(join(dirname(file), link)),
  });
  return {
    ok: problems.length === 0,
    observation: `${named} route references, every npm script and every relative link exist`,
    problem: problems.join("\n") || undefined,
  };
}

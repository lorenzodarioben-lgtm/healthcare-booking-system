// Reads the built site the way a careful visitor could: what runs, what loads first and
// what must never have been bundled.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PRIVATE = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/, "a token"],
  [/postgres(?:ql)?:\/\/|amqps?:\/\/|redis:\/\//, "a service address"],
  [/STAFF_PASSWORD|ADMIN_PASSWORD|JWT_SECRET/, "a secret's name"],
  [
    /[\w.+-]+@(?!example\.(?:test|com)\b)[\w-]+\.[a-z]{2,}/i,
    "an email address",
  ],
];

export function inspectSite(frontend, gzip) {
  const dist = join(frontend, "dist");
  if (!existsSync(dist)) return { ok: false, detail: "There is no build." };
  const problems = [];
  const files = readdirSync(dist, { recursive: true }).map((file) =>
    file.replaceAll("\\", "/"),
  );
  const text = (file) => readFileSync(join(dist, file), "utf8");
  for (const file of files) {
    if (/\.(map|zip|ts|tsx|md)$/.test(file))
      problems.push(`${file} was shipped`);
    if (/\.(js|css|html|json|svg)$/.test(file))
      for (const [pattern, name] of PRIVATE)
        if (pattern.test(text(file))) problems.push(`${file} holds ${name}`);
  }
  const pages = ["index.html", "app.html", "observatory.html"];
  for (const page of pages) {
    if (!files.includes(page)) {
      problems.push(`${page} is missing`);
      continue;
    }
    const html = text(page);
    if (!/<html lang="en-AU"/.test(html))
      problems.push(`${page} has no language`);
    if (!/<title>[^<]+</.test(html)) problems.push(`${page} has no title`);
    if (!/<noscript>/.test(html))
      problems.push(`${page} says nothing without scripts`);
    if (/<script(?![^>]*\bsrc=)|<style|\sstyle=|\son\w+=/.test(html))
      problems.push(`${page} has something inline, which the policy refuses`);
    if (/(?:src|href)="(?:https?:)?\/\//.test(html))
      problems.push(`${page} loads from another site`);
  }
  const policy = readFileSync(join(frontend, "nginx.conf"), "utf8").match(
    /Content-Security-Policy "([^"]+)"/,
  )?.[1];
  if (!policy || /unsafe|\*|https?:/.test(policy))
    problems.push("the content policy is missing or loose");
  // What the front page needs before anything is asked of it.
  const first = [
    ...(files.includes("index.html") ? text("index.html") : "").matchAll(
      /(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g,
    ),
  ].map((match) => match[1]);
  if (first.some((file) => /observatory|glass|staff/i.test(file)))
    problems.push("the front page fetches the desk or the Observatory");
  const size = first.reduce(
    (sum, file) => sum + gzip(readFileSync(join(dist, file))).length,
    0,
  );
  if (size > 60_000)
    problems.push(`the front page needs ${size} bytes of code`);
  return {
    ok: !problems.length,
    detail: problems.length
      ? problems.join("\n      ")
      : `${files.length} files; the front page starts with ${(size / 1000).toFixed(1)} kB of code and styles, compressed`,
  };
}

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { readRuntimeConfig } from "../appointment-service/src/config/env.js";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const targets = [
  "appointment-service/src",
  "appointment-service/tests",
  "notification-service/src",
  "notification-service/tests",
  "scripts",
];
const entryPoints = [
  "appointment-service/server.js",
  "notification-service/server.js",
];

function filesBelow(directory) {
  const absolute = join(root, directory);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? filesBelow(join(directory, entry.name))
      : /\.m?js$/.test(entry.name)
        ? [join(directory, entry.name)]
        : [],
  );
}

for (const file of [...entryPoints, ...targets.flatMap(filesBelow)]) {
  execFileSync(process.execPath, ["--check", file], {
    cwd: root,
    stdio: "inherit",
  });
}

readRuntimeConfig({
  NODE_ENV: "production",
  DB_HOST: "postgres",
  DB_PORT: "5432",
  DB_NAME: "healthcare",
  DB_USER: "healthcare_app",
  DB_PASSWORD: "repository-check-password-that-is-not-real",
  JWT_SECRET: "repository-check-jwt-secret-that-is-long-enough",
  CORS_ORIGIN: "https://care.example.test",
  REDIS_ENABLED: "true",
  REDIS_URL: "redis://redis:6379",
  RABBITMQ_ENABLED: "true",
  RABBITMQ_URL: "amqp://rabbitmq:5672",
});

const example = readFileSync(join(root, ".env.example"), "utf8");
if (!example.includes("JWT_SECRET=") || example.includes("RABBITMQ_URL=http"))
  throw new Error(
    "The local environment example does not match the AMQP/JWT runtime configuration",
  );

const tracked = execFileSync("git", ["ls-files", "-z"], {
  cwd: root,
  encoding: "buffer",
})
  .toString("utf8")
  .split("\0")
  // A tracked file that has been deleted but not yet committed has nothing to read.
  .filter((file) => file && existsSync(join(root, file)));
const secretMarkers = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /AKIA[0-9A-Z]{16}/,
  /(?:ghp|github_pat)_[A-Za-z0-9_]{20,}/,
];
for (const file of tracked) {
  const fullPath = join(root, file);
  const content = readFileSync(fullPath, "utf8");
  if (secretMarkers.some((marker) => marker.test(content)))
    throw new Error(
      `Potential committed secret marker found in ${relative(root, fullPath)}`,
    );
}

console.log(
  "Repository runtime configuration, JavaScript syntax, and secret-marker checks passed.",
);

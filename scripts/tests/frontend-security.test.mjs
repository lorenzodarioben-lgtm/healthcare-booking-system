import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..");

function readRepositoryFile(...segments) {
  return fs.readFileSync(path.join(repositoryRoot, ...segments), "utf8");
}

test("frontend pages keep styles and executable code in external first-party assets", () => {
  for (const [page, stylesheet, script] of [
    ["index.html", "patient.css", "patient.js"],
    ["admin.html", "admin.css", "admin.js"],
  ]) {
    const html = readRepositoryFile("frontend", page);
    const source = readRepositoryFile("frontend", script);
    assert.match(
      html,
      new RegExp(`<link rel="stylesheet" href="/${stylesheet}"`),
    );
    assert.match(html, new RegExp(`<script src="/${script}" defer></script>`));
    assert.doesNotMatch(html, /<style\b/i);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
    assert.doesNotMatch(html, /\sstyle=/i);
    assert.match(source, /const apiBase = "\/api";/);
    assert.doesNotMatch(source, /localhost:30007/);
  }
});

test("frontend proxy uses a strict CSP and cache policy while retaining the application route", () => {
  const nginx = readRepositoryFile("frontend", "nginx.conf");
  const csp = nginx
    .split("\n")
    .find((line) => line.includes("Content-Security-Policy"));
  assert.ok(csp, "a content security policy is required");
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(nginx, /default "no-store"/);
  assert.match(
    nginx,
    /\~\*\\\.\(css\|js\)\$ "public, max-age=31536000, immutable"/,
  );
  assert.match(
    nginx,
    /location \/ \{\s+try_files \$uri \$uri\/ \/index\.html;/s,
  );
  assert.match(
    nginx,
    /location \/api\/ \{\s+proxy_pass http:\/\/appointment-service:3000\//s,
  );
});

test("the compose build and frontend image include each externally served asset", () => {
  const compose = readRepositoryFile("docker-compose.yaml");
  const dockerfile = readRepositoryFile("frontend", "Dockerfile");
  assert.match(compose, /frontend:\s+build:\s+context: \.\/frontend/s);
  for (const asset of [
    "index.html",
    "patient.css",
    "patient.js",
    "admin.html",
    "admin.css",
    "admin.js",
  ]) {
    assert.match(
      dockerfile,
      new RegExp(`COPY ${asset} /usr/share/nginx/html/${asset}`),
    );
  }
});

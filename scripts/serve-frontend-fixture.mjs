import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const frontendDirectory = path.resolve(scriptDirectory, "..", "frontend");
const port = Number(process.env.PLAYWRIGHT_PORT || 4173);
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

export function createFrontendFixtureServer() {
  const server = http.createServer((request, response) => {
    let requestedPath;
    try {
      requestedPath = decodeURIComponent(
        new URL(
          request.url || "/",
          `http://${request.headers.host || "127.0.0.1"}`,
        ).pathname,
      );
    } catch {
      response.writeHead(400).end();
      return;
    }
    const relativePath =
      requestedPath === "/" ? "index.html" : requestedPath.replace(/^\/+/, "");
    const filePath = path.resolve(frontendDirectory, relativePath);
    if (
      !filePath.startsWith(`${frontendDirectory}${path.sep}`) ||
      !fs.existsSync(filePath) ||
      !fs.statSync(filePath).isFile()
    ) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "content-type":
        mimeTypes[path.extname(filePath)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    fs.createReadStream(filePath).pipe(response);
  });
  server.keepAliveTimeout = 1000;
  return server;
}

function closeProcessServer(server) {
  server.close(() => process.exit(0));
  server.closeAllConnections();
  setTimeout(() => process.exit(0), 1000).unref();
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const server = createFrontendFixtureServer();
  server.listen(port, "127.0.0.1", () =>
    process.stdout.write(`Frontend fixture listening on ${port}\n`),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => closeProcessServer(server));
}

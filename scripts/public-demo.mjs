// The public demonstration on Cloudflare: build it, try it here, put it live.
//
//   npm run demo:dev      build, then run the whole thing locally on port 8787
//   npm run demo:deploy   build, then publish (needs `npx wrangler login` once)
//
// docs/public-demo.md says what it is and how it differs from the containers.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const site = join(root, "tmp/public-demo");
const config = join(root, "cloudflare/wrangler.jsonc");
const task = process.argv[2];

function run(command, cwd, env = {}) {
  const { status } = spawnSync(command, {
    cwd,
    env: { ...process.env, ...env },
    shell: true,
    stdio: "inherit",
  });
  if (status !== 0) process.exit(status ?? 1);
}

if (!["build", "dev", "deploy"].includes(task)) {
  console.error("Use build, dev or deploy");
  process.exit(1);
}
run(`npx vite build --outDir "${site}" --emptyOutDir`, join(root, "frontend"), {
  VITE_CLEARED_NIGHTLY: "true",
});
copyFileSync(join(root, "cloudflare/headers.txt"), join(site, "_headers"));
// The README's film. GitHub only offers it as a download, so the clinic plays it.
copyFileSync(
  join(root, "docs/media/harbour-health.mp4"),
  join(site, "film.mp4"),
);

// A key of its own for every local run. The live one is kept by Cloudflare and was set
// with `wrangler secret put JWT_SECRET`; nothing here ever reads it back.
if (task === "dev")
  run(
    `npx --yes wrangler@4 dev --config "${config}" --port 8787 --persist-to "${join(root, "tmp/public-demo-state")}" --var JWT_SECRET:${randomBytes(32).toString("hex")} --var PUBLIC_ORIGIN:http://localhost:8787`,
    root,
  );
if (task === "deploy")
  run(`npx --yes wrangler@4 deploy --config "${config}"`, root);

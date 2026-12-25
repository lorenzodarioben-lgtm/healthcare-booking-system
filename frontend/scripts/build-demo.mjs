import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
const env = { ...process.env, VITE_DEMO_MODE: "true" };

execFileSync(npxCmd, ["tsc", "--noEmit"], { cwd: frontendDir, env, stdio: "inherit", shell: process.platform === "win32" });
execFileSync(npxCmd, ["vite", "build"], { cwd: frontendDir, env, stdio: "inherit", shell: process.platform === "win32" });

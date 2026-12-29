// Prepares this checkout for local use with synthetic accounts.
//
//   npm run local:env      write .env with new random credentials
//   npm run local:access   create one staff and one patient account in the running stack
//
// Neither prints a secret, and neither replaces a file that already exists.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const ENV = join(root, ".env");
const ACCESS = join(root, ".env.access");
const secret = () => randomBytes(24).toString("hex");

export function localEnvironment(example) {
  const database = secret();
  const values = {
    POSTGRES_USER: "harbour",
    POSTGRES_PASSWORD: database,
    DB_USER: "harbour",
    DB_PASSWORD: database,
    RABBITMQ_USER: "harbour",
    RABBITMQ_PASSWORD: secret(),
    JWT_SECRET: secret(),
  };
  const filled = example.replace(
    /^(\w+)=replace-with-.*$/gm,
    (line, name) => `${name}=${values[name] ?? secret()}`,
  );
  return filled.replace(
    /^# Optional Docker Compose[^\n]*\n# Copy this file[^\n]*\n/,
    "# Local development only. Written by npm run local:env; never commit it.\n",
  );
}

function setting(name, fallback) {
  const match = readFileSync(ENV, "utf8").match(
    new RegExp(`^${name}=(.*)$`, "m"),
  );
  return match?.[1].trim() || fallback;
}

function createEnvironment() {
  if (existsSync(ENV)) throw new Error(".env already exists and was kept");
  const example = readFileSync(join(root, ".env.example"), "utf8");
  writeFileSync(ENV, localEnvironment(example), { mode: 0o600, flag: "wx" });
  console.log("Wrote .env with new random credentials.");
}

async function createAccess() {
  if (existsSync(ACCESS))
    throw new Error(".env.access already exists and was kept");
  if (!existsSync(ENV)) throw new Error("Run npm run local:env first");
  const api = `http://127.0.0.1:${setting("API_PORT", "30007")}`;
  const ready = await fetch(`${api}/ready`).catch(() => null);
  if (!ready?.ok)
    throw new Error(`The API is not ready at ${api}. Start the stack first`);
  const suffix = randomBytes(3).toString("hex");
  const staff = { email: `staff.${suffix}@example.test`, password: secret() };
  const patient = {
    email: `patient.${suffix}@example.test`,
    password: secret(),
  };
  // Passed by name, so the password never appears in a process listing.
  const created = spawnSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "--env",
      "ADMIN_EMAIL",
      "--env",
      "ADMIN_PASSWORD",
      "appointment-service",
      "node",
      "src/cli/create-admin.js",
    ],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 60000,
      env: {
        ...process.env,
        ADMIN_EMAIL: staff.email,
        ADMIN_PASSWORD: staff.password,
      },
    },
  );
  if (created.status !== 0)
    throw new Error(
      `The staff account was not created: ${(created.stderr || created.error?.message || "").trim()}`,
    );
  const registered = await fetch(`${api}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...patient, fullName: "Sam Synthetic" }),
  });
  if (!registered.ok)
    throw new Error(`The patient account was refused (${registered.status})`);
  writeFileSync(
    ACCESS,
    `# Synthetic local accounts. Never commit this file.
STAFF_EMAIL=${staff.email}
STAFF_PASSWORD=${staff.password}
PATIENT_EMAIL=${patient.email}
PATIENT_PASSWORD=${patient.password}
`,
    { mode: 0o600, flag: "wx" },
  );
  console.log(
    `Created ${staff.email} (staff) and ${patient.email} (patient). Their passwords are in .env.access.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const action = { env: createEnvironment, access: createAccess }[
    process.argv[2]
  ];
  try {
    if (!action)
      throw new Error("Usage: node scripts/local-setup.mjs env|access");
    await action();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

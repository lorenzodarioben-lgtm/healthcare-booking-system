// One disposable copy of the real Compose stack: its own project name, credentials,
// volumes and loopback ports. It adds two more API instances for race tests and never
// touches a container, volume or network that it did not create.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./process.mjs";
import { registerSecret } from "./redact.mjs";

export const root = fileURLToPath(new URL("../../..", import.meta.url));
export const PROJECT = /^harbour-p1-[0-9a-f]{8}$/;
const secret = () => randomBytes(24).toString("hex");

async function freePorts(count) {
  const servers = await Promise.all(
    Array.from(
      { length: count },
      () =>
        new Promise((resolve, reject) => {
          const server = createServer().once("error", reject);
          server.listen(0, "127.0.0.1", () => resolve(server));
        }),
    ),
  );
  const ports = servers.map((server) => server.address().port);
  await Promise.all(
    servers.map((server) => new Promise((done) => server.close(done))),
  );
  return ports;
}

// Creating containers through a remote engine would put test data on someone else's
// machine, so only a local socket or pipe is accepted.
export async function requireLocalDocker() {
  if (
    process.env.DOCKER_HOST &&
    !/^(unix|npipe):/.test(process.env.DOCKER_HOST)
  )
    throw new Error("DOCKER_HOST names a remote engine; use a local one");
  const context = await run("docker", [
    "context",
    "inspect",
    "--format",
    "{{.Endpoints.docker.Host}}",
  ]);
  if (!context.ok) throw new Error("Docker is not installed or not on PATH");
  if (!/^(unix|npipe):/.test(context.stdout.trim()))
    throw new Error("The current Docker context is not a local engine");
  const engine = await run(
    "docker",
    ["info", "--format", "{{.ServerVersion}} on {{.OSType}}/{{.Architecture}}"],
    { timeoutMs: 30000 },
  );
  if (!engine.ok || !engine.stdout.trim())
    throw new Error("The Docker engine is not running. Start Docker and retry");
  const compose = await run("docker", ["compose", "version", "--short"]);
  if (!compose.ok) throw new Error("Docker Compose v2 is required");
  return `engine ${engine.stdout.trim()}, Compose ${compose.stdout.trim()}`;
}

// Race instances have rate limiting off, because a refused request would look like a
// lost race. The main instance keeps the ordinary limit, with a shorter window so that
// its recovery can be watched.
function overrideFile() {
  const instance = (name) => `
  ${name}:
    extends:
      file: ${JSON.stringify(join(root, "docker-compose.yaml"))}
      service: appointment-service
    build: !reset null
    image: \${COMPOSE_PROJECT_NAME}-appointment-service
    pull_policy: never
    environment:
      RATE_LIMIT_ENABLED: "false"
    ports: !override
      - "127.0.0.1:\${PHASE1_${name === "api-race-a" ? "RACE_A" : "RACE_B"}_PORT}:3000"
`;
  return `services:
  postgres:
    ports:
      - "127.0.0.1:\${PHASE1_POSTGRES_PORT}:5432"
${instance("api-race-a")}${instance("api-race-b")}
  second-worker:
    profiles: [second-worker]
    extends:
      file: ${JSON.stringify(join(root, "docker-compose.yaml"))}
      service: notification-service
    build: !reset null
    image: \${COMPOSE_PROJECT_NAME}-notification-service
    pull_policy: never
    ports: !override
      - "127.0.0.1:\${PHASE1_SECOND_WORKER_PORT}:4000"
`;
}

export async function createStack() {
  const project = `harbour-p1-${randomBytes(4).toString("hex")}`;
  const [api, gateway, notification, rabbit, postgres, raceA, raceB, second] =
    await freePorts(8);
  const password = secret();
  const rabbitPassword = secret();
  const jwtSecret = secret();
  const staffPassword = secret();
  registerSecret(password, rabbitPassword, jwtSecret, staffPassword);
  const settings = {
    ENV: "development",
    APP_NAME: "Harbour verification",
    CORS_ORIGIN: `http://localhost:${gateway}`,
    API_PORT: api,
    GATEWAY_PORT: gateway,
    NOTIFICATION_PORT: notification,
    RABBITMQ_MANAGEMENT_PORT: rabbit,
    POSTGRES_DB: "healthcare",
    POSTGRES_USER: "harbour",
    POSTGRES_PASSWORD: password,
    DB_HOST: "postgres",
    DB_PORT: 5432,
    DB_NAME: "healthcare",
    DB_USER: "harbour",
    DB_PASSWORD: password,
    RABBITMQ_ENABLED: "true",
    RABBITMQ_USER: "harbour",
    RABBITMQ_PASSWORD: rabbitPassword,
    OUTBOX_POLL_SECONDS: 2,
    OUTBOX_RETRY_BASE_SECONDS: 1,
    OUTBOX_RETRY_MAX_SECONDS: 4,
    OUTBOX_MAX_ATTEMPTS: 20,
    OUTBOX_BATCH_SIZE: 20,
    REDIS_ENABLED: "true",
    IDEMPOTENCY_ENABLED: "true",
    IDEMPOTENCY_TTL_SECONDS: 86400,
    RATE_LIMIT_ENABLED: "true",
    RATE_LIMIT_MAX_REQUESTS: 30,
    RATE_LIMIT_WINDOW_SECONDS: 20,
    JWT_SECRET: jwtSecret,
    JWT_TTL: "1h",
    REDIS_SESSION_TTL_SECONDS: 3600,
    PHASE1_POSTGRES_PORT: postgres,
    PHASE1_RACE_A_PORT: raceA,
    PHASE1_RACE_B_PORT: raceB,
    PHASE1_SECOND_WORKER_PORT: second,
  };
  // Credentials live in the system's temporary folder, never in the repository.
  const directory = mkdtempSync(join(tmpdir(), `${project}-`));
  const envFile = join(directory, "stack.env");
  const override = join(directory, "compose.override.yaml");
  writeFileSync(
    envFile,
    Object.entries(settings)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(""),
    { mode: 0o600 },
  );
  writeFileSync(override, overrideFile());
  const local = (port) => `http://127.0.0.1:${port}`;
  const description = {
    project,
    directory,
    envFile,
    override,
    settingNames: Object.keys(settings),
    ports: {
      "appointment-service": api,
      frontend: gateway,
      "notification-service": notification,
      rabbitmq: rabbit,
      postgres,
      "api-race-a": raceA,
      "api-race-b": raceB,
    },
    urls: {
      api: local(api),
      gateway: local(gateway),
      worker: local(notification),
      secondWorker: local(second),
      broker: local(rabbit),
      raceA: local(raceA),
      raceB: local(raceB),
    },
    corsOrigin: settings.CORS_ORIGIN,
    rateLimit: { max: 30, windowSeconds: 20 },
    databaseUrl: `postgres://harbour:${password}@127.0.0.1:${postgres}/healthcare`,
    broker: { user: "harbour", password: rabbitPassword },
    jwtSecret,
    staff: { email: "staff@example.test", password: staffPassword },
  };
  const file = join(directory, "stack.json");
  writeFileSync(file, JSON.stringify(description), { mode: 0o600 });
  return connect({ ...description, file });
}

// Opens the stack that verify.mjs described in HARBOUR_STACK. A suite started without
// one fails here, rather than finding some other service on a familiar port.
export function openStack() {
  const file = process.env.HARBOUR_STACK;
  if (!file)
    throw new Error(
      "HARBOUR_STACK is not set. Run these suites with npm run verify:phase1",
    );
  const description = JSON.parse(readFileSync(file, "utf8"));
  registerSecret(
    description.jwtSecret,
    description.broker.password,
    description.staff.password,
    new URL(description.databaseUrl).password,
  );
  return connect({ ...description, file });
}

function connect(stack) {
  if (!PROJECT.test(stack.project)) throw new Error("Unexpected project name");
  // Compose prefers a shell variable to the env file, so any of the same name is
  // removed: a developer's own POSTGRES_PASSWORD must not reach this stack.
  const env = { ...process.env };
  for (const name of stack.settingNames) delete env[name];
  delete env.COMPOSE_FILE;
  delete env.COMPOSE_PROFILES;
  env.COMPOSE_PROJECT_NAME = stack.project;
  const compose = (args, options = {}) =>
    run(
      "docker",
      [
        "compose",
        "--project-name",
        stack.project,
        "--env-file",
        stack.envFile,
        "--file",
        join(root, "docker-compose.yaml"),
        "--file",
        stack.override,
        ...args,
      ],
      { cwd: root, env, ...options },
    );
  const must = async (args, options) => {
    const result = await compose(args, options);
    if (!result.ok)
      throw new Error(
        `docker compose ${args[0]} failed:\n${result.output.slice(-3000)}`,
      );
    return result;
  };
  const COMPOSE_LABEL = "com.docker.compose.project";
  const HELPER_LABEL = "harbour.phase1";
  const owned = async (kind, labels = [COMPOSE_LABEL, HELPER_LABEL]) => {
    const list = {
      container: ["ps", "--all"],
      volume: ["volume", "ls"],
      network: ["network", "ls"],
    }[kind];
    const found = [];
    for (const label of labels) {
      const result = await run(
        "docker",
        [...list, "--filter", `label=${label}=${stack.project}`, "--quiet"],
        { cleanup: true },
      );
      if (!result.ok) throw new Error(`Could not list ${kind}s`);
      found.push(...result.stdout.split(/\s+/).filter(Boolean));
    }
    return found;
  };
  return {
    ...stack,
    compose,
    must,
    owned,
    async container(service) {
      const { stdout } = await must(["ps", "--all", "--quiet", service]);
      const result = await run("docker", ["inspect", stdout.trim()]);
      return JSON.parse(result.stdout)[0];
    },
    async createStaff() {
      await must(
        [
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
          env: {
            ...env,
            ADMIN_EMAIL: stack.staff.email,
            ADMIN_PASSWORD: stack.staff.password,
          },
        },
      );
    },
    // Removes this project's containers, volumes, network and locally built images, and
    // whatever an interrupted scan left, then checks that nothing with its labels remains.
    async remove() {
      const result = await compose(
        [
          "--profile",
          "second-worker",
          "down",
          "--volumes",
          "--remove-orphans",
          "--rmi",
          "local",
          "--timeout",
          "10",
        ],
        { timeoutMs: 120000, cleanup: true },
      );
      for (const [kind, remove] of [
        ["container", ["rm", "--force", "--volumes"]],
        ["volume", ["volume", "rm", "--force"]],
      ]) {
        const helpers = await owned(kind, [HELPER_LABEL]);
        if (helpers.length)
          await run("docker", [...remove, ...helpers], { cleanup: true });
      }
      const left = [];
      for (const kind of ["container", "volume", "network"])
        left.push(...(await owned(kind)));
      rmSync(stack.directory, { recursive: true, force: true });
      if (!result.ok || left.length)
        throw new Error(
          `Cleanup of ${stack.project} is incomplete: ${left.length} resources left`,
        );
    },
  };
}

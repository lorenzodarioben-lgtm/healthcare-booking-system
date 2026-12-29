// End-to-end restore drill against a disposable PostgreSQL container.
//
//   npm run verify:backup-restore
//
// A backup you have never restored is not a backup. This starts a throwaway
// container, applies the project's migrations, writes known rows, takes a backup
// with scripts/backup-database.mjs, restores it into a second database with
// scripts/restore-database.mjs, and compares the two. Everything it creates is
// removed afterwards, and it never touches a configured or remote database.
//
// Requires Docker. The dump is written to a temporary directory, not the repository.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
// A new name every time, so the drill can only ever remove a container it started.
const CONTAINER = `harbour-restore-drill-${randomBytes(4).toString("hex")}`;
const SOURCE_DB = "healthcare_drill_source";
const RESTORED_DB = "healthcare_drill_restored";

const run = (file, args, options = {}) =>
  execFileSync(file, args, { encoding: "utf8", ...options });
const psql = (database, sql) =>
  run("docker", [
    "exec",
    "--user",
    "postgres",
    CONTAINER,
    "psql",
    "--quiet",
    "--no-align",
    "--tuples-only",
    `--dbname=${database}`,
    "--command",
    sql,
  ]).trim();

function dockerAvailable() {
  try {
    run("docker", ["info", "--format", "{{.ServerVersion}}"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    return true;
  } catch {
    return false;
  }
}

function waitForPostgres() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      // Over TCP: the temporary server that initialises a new volume listens only on
      // its socket, and is about to be stopped.
      run(
        "docker",
        [
          "exec",
          CONTAINER,
          "pg_isready",
          "--host=127.0.0.1",
          "--username=postgres",
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      return;
    } catch {
      execFileSync(process.execPath, ["-e", "setTimeout(() => {}, 1000)"]);
    }
  }
  throw new Error("The disposable PostgreSQL container did not become ready");
}

function teardown(workspace) {
  try {
    run("docker", ["rm", "--force", "--volumes", CONTAINER], {
      stdio: "ignore",
    });
  } catch {
    /* already gone */
  }
  if (workspace) rmSync(workspace, { recursive: true, force: true });
}

async function main() {
  if (!dockerAvailable()) {
    console.error(
      "Docker is not available, so the restore drill cannot run. Start Docker and try again.",
    );
    process.exit(1);
  }

  // A throwaway password for a container that exists for the length of this script,
  // is never published beyond localhost, and is destroyed at the end.
  const password = randomBytes(24).toString("hex");
  const workspace = mkdtempSync(join(tmpdir(), "healthcare-restore-drill-"));
  const dumpPath = join(workspace, "drill.dump");

  try {
    run(
      "docker",
      [
        "run",
        "--detach",
        "--name",
        CONTAINER,
        "--env",
        "POSTGRES_PASSWORD",
        "--env",
        `POSTGRES_DB=${SOURCE_DB}`,
        "--publish",
        "127.0.0.1::5432",
        "postgres:16",
      ],
      {
        stdio: "ignore",
        env: { ...process.env, POSTGRES_PASSWORD: password },
      },
    );
    waitForPostgres();
    const port = run("docker", ["port", CONTAINER, "5432/tcp"])
      .trim()
      .split(":")
      .at(-1);

    const childEnv = {
      ...process.env,
      DB_HOST: "127.0.0.1",
      DB_PORT: port,
      DB_NAME: SOURCE_DB,
      DB_USER: "postgres",
      DB_PASSWORD: password,
      NODE_ENV: "development",
    };
    run(
      process.execPath,
      [join(root, "appointment-service/src/cli/migrate.js")],
      { env: childEnv, stdio: "inherit" },
    );

    // Known rows across the tables this sprint added, so the comparison covers more
    // than an empty schema.
    psql(
      SOURCE_DB,
      "INSERT INTO doctors (full_name, specialty, location) VALUES ('Dr Drill', 'Cardiology', 'Drill Clinic')",
    );
    psql(
      SOURCE_DB,
      "INSERT INTO patients (full_name, email) VALUES ('Drill Patient', 'drill@example.test')",
    );
    psql(
      SOURCE_DB,
      "INSERT INTO appointments (patient_name, specialist, date, status, doctor_id, start_at, end_at) SELECT 'Drill Patient', 'Cardiology', '2031-05-06T09:00:00Z', 'Booked', id, '2031-05-06T09:00:00Z', '2031-05-06T09:30:00Z' FROM doctors WHERE full_name = 'Dr Drill'",
    );
    psql(
      SOURCE_DB,
      "INSERT INTO security_audit_events (action, result, actor, actor_role) VALUES ('auth.login.succeeded', 'success', 'drill@example.test', 'admin')",
    );

    psql(
      SOURCE_DB,
      "UPDATE doctors SET schedule_time_zone = 'Australia/Melbourne'; UPDATE appointments SET version = 3; INSERT INTO appointment_events (event_id, event_type, payload) VALUES (gen_random_uuid(), 'appointment.created', '{}'); INSERT INTO idempotency_keys (scope, operation, idempotency_key, request_fingerprint, response_status, response_body, expires_at) VALUES ('drill', 'appointments.create', 'drill-key', repeat('a', 64), 201, '{\"id\":1}', NOW() + INTERVAL '1 day')",
    );

    // Every column of every table, in a fixed order, so nothing can be lost quietly.
    const TABLES = [
      "doctors",
      "doctor_availability",
      "patients",
      "users",
      "appointments",
      "appointment_events",
      "idempotency_keys",
      "security_audit_events",
      "schema_migrations",
      "development_seed_log",
    ];
    const contents = (database) =>
      TABLES.map(
        (table) =>
          `${table} ${psql(database, `SELECT count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(t)::text, '|' ORDER BY to_jsonb(t)::text)), '-') FROM ${table} t`)}`,
      );
    const sourceContents = contents(SOURCE_DB);
    const before = psql(
      SOURCE_DB,
      "SELECT md5(string_agg(row, '|')) FROM (SELECT concat_ws(':', full_name, specialty) AS row FROM doctors ORDER BY id) d",
    );
    const counts = (database) =>
      psql(
        database,
        "SELECT concat_ws(',', (SELECT count(*) FROM doctors), (SELECT count(*) FROM patients), (SELECT count(*) FROM appointments), (SELECT count(*) FROM security_audit_events), (SELECT count(*) FROM schema_migrations))",
      );
    const sourceCounts = counts(SOURCE_DB);

    run(
      process.execPath,
      [
        join(root, "scripts/backup-database.mjs"),
        "--out",
        dumpPath,
        "--container",
        CONTAINER,
      ],
      { env: childEnv, stdio: "inherit" },
    );
    run(
      process.execPath,
      [
        join(root, "scripts/restore-database.mjs"),
        "--in",
        dumpPath,
        "--database",
        RESTORED_DB,
        "--container",
        CONTAINER,
        "--create",
      ],
      { env: childEnv, stdio: "inherit" },
    );

    const restoredCounts = counts(RESTORED_DB);
    const after = psql(
      RESTORED_DB,
      "SELECT md5(string_agg(row, '|')) FROM (SELECT concat_ws(':', full_name, specialty) AS row FROM doctors ORDER BY id) d",
    );
    const constraint = psql(
      RESTORED_DB,
      "SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.appointments'::regclass AND conname = 'appointments_clinician_no_overlap' AND contype = 'x'",
    );
    const trigger = psql(
      RESTORED_DB,
      "SELECT count(*) FROM pg_trigger WHERE tgname = 'security_audit_events_append_only_trigger'",
    );

    // Present is not the same as enforced, so try to break it.
    let overlap = "accepted";
    try {
      run(
        "docker",
        [
          "exec",
          "--user",
          "postgres",
          CONTAINER,
          "psql",
          "--quiet",
          "--set=VERBOSITY=sqlstate",
          `--dbname=${RESTORED_DB}`,
          "--command",
          "INSERT INTO appointments (patient_name, specialist, date, status, doctor_id, start_at, end_at) SELECT patient_name, specialist, date, 'Booked', doctor_id, start_at + INTERVAL '15 minutes', end_at + INTERVAL '15 minutes' FROM appointments",
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
    } catch (error) {
      overlap = String(error.stderr).match(/ERROR:\s+(\w{5})/)?.[1] ?? "failed";
    }
    // Migrating the restored copy must find nothing left to do.
    const migrated = run(
      process.execPath,
      [join(root, "appointment-service/src/cli/migrate.js")],
      { env: { ...childEnv, DB_NAME: RESTORED_DB } },
    ).trim();

    const checks = [
      [
        "every row of every table matches",
        JSON.stringify(sourceContents) ===
          JSON.stringify(contents(RESTORED_DB)),
        `${TABLES.length} tables`,
      ],
      ["an overlapping insert is refused", overlap === "23P01", overlap],
      [
        "no migration is repeated after a restore",
        migrated.endsWith("none"),
        migrated,
      ],
      [
        "row counts match",
        sourceCounts === restoredCounts,
        `${sourceCounts} vs ${restoredCounts}`,
      ],
      [
        "clinician data matches",
        before === after && before !== "",
        `${before} vs ${after}`,
      ],
      ["overlap exclusion constraint restored", constraint === "1", constraint],
      ["audit append-only trigger restored", trigger === "1", trigger],
    ];

    let failed = false;
    for (const [label, passed, detail] of checks) {
      console.log(`${passed ? "PASS" : "FAIL"}  ${label} (${detail})`);
      if (!passed) failed = true;
    }
    if (failed)
      throw new Error("The restored database did not match the source");
    console.log(
      "\nRestore drill passed. The backup restored into a separate database with matching data and schema objects.",
    );
  } finally {
    teardown(workspace);
  }
}

main().catch((error) => {
  console.error(`Restore drill failed: ${error.message}`);
  process.exit(1);
});

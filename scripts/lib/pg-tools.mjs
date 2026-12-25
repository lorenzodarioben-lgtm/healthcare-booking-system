import { existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readRuntimeConfig } from "../../appointment-service/src/config/env.js";

// PostgreSQL identifiers reach DDL that cannot be parameterised (CREATE DATABASE,
// DROP DATABASE), so they are restricted to a character set that cannot terminate an
// identifier or introduce a second statement.
const IDENTIFIER_PATTERN = /^[A-Za-z0-9_]{1,63}$/;
const CONTAINER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

export function assertIdentifier(value, label) {
  if (!IDENTIFIER_PATTERN.test(String(value ?? ""))) {
    throw new Error(
      `${label} must be 1-63 characters of letters, digits, or underscore`,
    );
  }
  return String(value);
}

export function assertContainerName(value) {
  if (value === undefined || value === null) return null;
  if (!CONTAINER_PATTERN.test(String(value)))
    throw new Error(
      "Container name contains characters that are not valid for a Docker container",
    );
  return String(value);
}

// Reuses the application's own validated environment handling, then additionally
// insists on an explicit password: the runtime falls back to a development default,
// which must never be assumed by a tool that reads or writes a whole database.
export function databaseSettings(env = process.env) {
  if (!env.DB_PASSWORD)
    throw new Error(
      "DB_PASSWORD must be set explicitly before running database backup or restore tooling",
    );
  const { database } = readRuntimeConfig(env);
  assertIdentifier(database.database, "DB_NAME");
  return database;
}

export function assertWritableTarget(outputPath, { force = false } = {}) {
  if (!outputPath)
    throw new Error(
      "An explicit --out path is required; this tool never chooses an output location for you",
    );
  const resolved = resolve(outputPath);
  if (!existsSync(dirname(resolved)))
    throw new Error(
      `The output directory does not exist: ${dirname(resolved)}`,
    );
  if (existsSync(resolved)) {
    if (statSync(resolved).isDirectory())
      throw new Error(`The output path is a directory: ${resolved}`);
    if (!force)
      throw new Error(
        `Refusing to overwrite an existing backup: ${resolved}. Pass --force to replace it.`,
      );
  }
  return resolved;
}

export function assertReadableDump(inputPath) {
  if (!inputPath) throw new Error("An explicit --in path is required");
  const resolved = resolve(inputPath);
  if (!existsSync(resolved) || !statSync(resolved).isFile())
    throw new Error(`Backup file not found: ${resolved}`);
  return resolved;
}

// Every command is returned as a file plus an argument array. Nothing is ever
// concatenated into a shell string, so no value can escape into a shell.
export function backupCommand({ connection, outputPath, container = null }) {
  const dump = [
    "--format=custom",
    "--no-owner",
    "--no-privileges",
    `--username=${connection.user}`,
    `--dbname=${connection.database}`,
  ];
  if (container) {
    return {
      file: "docker",
      args: ["exec", "--user", "postgres", container, "pg_dump", ...dump],
      stdoutTo: outputPath,
    };
  }
  return {
    file: "pg_dump",
    args: [
      ...dump,
      `--host=${connection.host}`,
      `--port=${connection.port}`,
      `--file=${outputPath}`,
    ],
    // The password goes in the child environment, never in argv, so it cannot be read
    // from the host process list.
    env: { PGPASSWORD: connection.password },
  };
}

export function restoreCommand({
  connection,
  inputPath,
  targetDatabase,
  container = null,
  clean = false,
}) {
  const restore = [
    "--no-owner",
    "--no-privileges",
    "--exit-on-error",
    ...(clean ? ["--clean", "--if-exists"] : []),
    `--username=${connection.user}`,
    `--dbname=${assertIdentifier(targetDatabase, "Target database")}`,
  ];
  if (container) {
    return {
      file: "docker",
      args: [
        "exec",
        "--interactive",
        "--user",
        "postgres",
        container,
        "pg_restore",
        ...restore,
      ],
      stdinFrom: inputPath,
    };
  }
  return {
    file: "pg_restore",
    args: [
      ...restore,
      `--host=${connection.host}`,
      `--port=${connection.port}`,
      inputPath,
    ],
    env: { PGPASSWORD: connection.password },
  };
}

// Restoring over the database the application is configured to use is the one
// mistake this tooling exists to prevent, so it needs an explicit override.
export function assertSafeRestoreTarget(
  targetDatabase,
  connection,
  { force = false } = {},
) {
  const target = assertIdentifier(targetDatabase, "Target database");
  if (target === connection.database && !force) {
    throw new Error(
      `Refusing to restore over the configured database "${connection.database}". Restore into a disposable database, or pass --force if you really mean to overwrite it.`,
    );
  }
  return target;
}

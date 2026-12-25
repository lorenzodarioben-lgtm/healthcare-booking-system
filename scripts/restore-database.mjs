// Restores a backup produced by scripts/backup-database.mjs into an explicitly named
// database.
//
//   node scripts/restore-database.mjs --in ./backups/local.dump --database healthcare_restore_check [--container <name>]
//
// The target database is always named on the command line. Restoring over the
// database the application is configured to use requires --force, because that is
// the mistake this tooling exists to prevent.
import { execFileSync } from "node:child_process";
import { openSync, closeSync } from "node:fs";
import {
  assertContainerName,
  assertIdentifier,
  assertReadableDump,
  assertSafeRestoreTarget,
  databaseSettings,
  restoreCommand,
} from "./lib/pg-tools.mjs";
import { parseArguments } from "./lib/arguments.mjs";

function main() {
  const options = parseArguments(process.argv.slice(2), {
    strings: ["in", "database", "container"],
    flags: ["force", "create"],
  });
  const connection = databaseSettings(process.env);
  const container = assertContainerName(options.container);
  const inputPath = assertReadableDump(options.in);
  const targetDatabase = assertSafeRestoreTarget(options.database, connection, {
    force: options.force,
  });

  if (options.create) {
    // Identifier already validated against a strict pattern; DDL cannot be parameterised.
    const statement = `CREATE DATABASE "${assertIdentifier(targetDatabase, "Target database")}"`;
    if (container)
      execFileSync(
        "docker",
        [
          "exec",
          "--user",
          "postgres",
          container,
          "psql",
          `--username=${connection.user}`,
          "--dbname=postgres",
          "--command",
          statement,
        ],
        { stdio: "inherit" },
      );
    else
      execFileSync(
        "psql",
        [
          `--host=${connection.host}`,
          `--port=${connection.port}`,
          `--username=${connection.user}`,
          "--dbname=postgres",
          "--command",
          statement,
        ],
        {
          stdio: "inherit",
          env: { ...process.env, PGPASSWORD: connection.password },
        },
      );
  }

  const command = restoreCommand({
    connection,
    inputPath,
    targetDatabase,
    container,
    clean: Boolean(options.force && !options.create),
  });
  if (command.stdinFrom) {
    const handle = openSync(command.stdinFrom, "r");
    try {
      execFileSync(command.file, command.args, {
        stdio: [handle, "inherit", "inherit"],
      });
    } finally {
      closeSync(handle);
    }
  } else {
    execFileSync(command.file, command.args, {
      stdio: "inherit",
      env: { ...process.env, ...command.env },
    });
  }

  console.log(`Restored ${inputPath} into "${targetDatabase}"`);
}

try {
  main();
} catch (error) {
  console.error(`Restore failed: ${error.message}`);
  process.exit(1);
}

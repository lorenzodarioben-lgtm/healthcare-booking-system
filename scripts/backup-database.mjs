// Local PostgreSQL backup for this project's development stack.
//
//   node scripts/backup-database.mjs --out ./backups/local.dump [--container <name>] [--force]
//
// Connection settings come from the same DB_* variables the appointment service
// validates, and DB_PASSWORD must be set explicitly. --container runs pg_dump inside
// a running container over its local socket, which is how you back up the Compose
// stack without PostgreSQL client tools installed on the host.
import { execFileSync } from "node:child_process";
import { openSync, closeSync, rmSync } from "node:fs";
import {
  assertContainerName,
  assertWritableTarget,
  backupCommand,
  databaseSettings,
} from "./lib/pg-tools.mjs";
import { parseArguments } from "./lib/arguments.mjs";

function main() {
  const options = parseArguments(process.argv.slice(2), {
    strings: ["out", "container"],
    flags: ["force"],
  });
  const connection = databaseSettings(process.env);
  const container = assertContainerName(options.container);
  const outputPath = assertWritableTarget(options.out, {
    force: options.force,
  });
  const command = backupCommand({ connection, outputPath, container });

  if (command.stdoutTo) {
    const handle = openSync(command.stdoutTo, "w");
    let failed = false;
    try {
      execFileSync(command.file, command.args, {
        stdio: ["ignore", handle, "inherit"],
      });
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      closeSync(handle);
      if (failed) rmSync(command.stdoutTo, { force: true });
    }
  } else {
    execFileSync(command.file, command.args, {
      stdio: "inherit",
      env: { ...process.env, ...command.env },
    });
  }

  console.log(
    `Wrote a custom-format backup of "${connection.database}" to ${outputPath}`,
  );
  console.log(
    "This file contains real data. Keep it out of version control and delete it when you are finished.",
  );
}

try {
  main();
} catch (error) {
  console.error(`Backup failed: ${error.message}`);
  process.exit(1);
}

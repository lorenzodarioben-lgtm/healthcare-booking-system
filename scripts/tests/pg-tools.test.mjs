import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertContainerName,
  assertIdentifier,
  assertReadableDump,
  assertSafeRestoreTarget,
  assertWritableTarget,
  backupCommand,
  databaseSettings,
  restoreCommand,
} from "../lib/pg-tools.mjs";
import { parseArguments } from "../lib/arguments.mjs";

const connection = {
  host: "localhost",
  port: 5432,
  database: "healthcare",
  user: "healthcare_app",
  password: "a-local-development-password",
};

function workspace() {
  const directory = mkdtempSync(join(tmpdir(), "pg-tools-test-"));
  test.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("database identifiers reject anything that could break out of DDL", () => {
  assert.equal(
    assertIdentifier("healthcare_restore_check", "Target"),
    "healthcare_restore_check",
  );
  for (const hostile of [
    'healthcare"; DROP DATABASE healthcare; --',
    "healthcare-check",
    "healthcare check",
    "",
    "a".repeat(64),
    "public.healthcare",
    "$(whoami)",
    null,
    undefined,
  ]) {
    assert.throws(
      () => assertIdentifier(hostile, "Target"),
      /1-63 characters/,
      `expected ${JSON.stringify(hostile)} to be rejected`,
    );
  }
});

test("container names reject shell and argument injection attempts", () => {
  assert.equal(
    assertContainerName("healthcare-restore-drill"),
    "healthcare-restore-drill",
  );
  assert.equal(assertContainerName(undefined), null);
  for (const hostile of [
    "--privileged",
    "name; rm -rf /",
    "name && whoami",
    "name value",
    "-x",
    "",
  ]) {
    assert.throws(
      () => assertContainerName(hostile),
      /not valid for a Docker container/,
    );
  }
});

test("an output path must be explicit and is never silently overwritten", () => {
  const directory = workspace();
  assert.throws(
    () => assertWritableTarget(undefined),
    /explicit --out path is required/,
  );
  assert.throws(
    () => assertWritableTarget(join(directory, "missing", "backup.dump")),
    /output directory does not exist/,
  );
  assert.throws(() => assertWritableTarget(directory), /is a directory/);

  const target = join(directory, "backup.dump");
  assert.equal(assertWritableTarget(target).endsWith("backup.dump"), true);
  writeFileSync(target, "existing backup");
  assert.throws(() => assertWritableTarget(target), /Refusing to overwrite/);
  assert.equal(
    assertWritableTarget(target, { force: true }).endsWith("backup.dump"),
    true,
  );
});

test("a restore source must exist and be a file", () => {
  const directory = workspace();
  assert.throws(
    () => assertReadableDump(undefined),
    /explicit --in path is required/,
  );
  assert.throws(
    () => assertReadableDump(join(directory, "nope.dump")),
    /Backup file not found/,
  );
  mkdirSync(join(directory, "a-directory"));
  assert.throws(
    () => assertReadableDump(join(directory, "a-directory")),
    /Backup file not found/,
  );
  const dump = join(directory, "present.dump");
  writeFileSync(dump, "dump");
  assert.equal(assertReadableDump(dump).endsWith("present.dump"), true);
});

test("restoring over the configured database requires an explicit override", () => {
  assert.throws(
    () => assertSafeRestoreTarget("healthcare", connection),
    /Refusing to restore over the configured database/,
  );
  assert.equal(
    assertSafeRestoreTarget("healthcare", connection, { force: true }),
    "healthcare",
  );
  assert.equal(
    assertSafeRestoreTarget("healthcare_restore_check", connection),
    "healthcare_restore_check",
  );
});

test("commands are argument arrays and never place the password in argv", () => {
  const backup = backupCommand({ connection, outputPath: "/tmp/out.dump" });
  assert.equal(backup.file, "pg_dump");
  assert.equal(Array.isArray(backup.args), true);
  assert.equal(backup.args.join(" ").includes(connection.password), false);
  assert.deepEqual(backup.env, { PGPASSWORD: connection.password });
  assert.equal(backup.args.includes("--format=custom"), true);

  const restore = restoreCommand({
    connection,
    inputPath: "/tmp/out.dump",
    targetDatabase: "healthcare_restore_check",
  });
  assert.equal(restore.args.join(" ").includes(connection.password), false);
  assert.equal(restore.args.includes("--exit-on-error"), true);
  assert.equal(
    restore.args.includes("--dbname=healthcare_restore_check"),
    true,
  );
});

test("container mode runs through the container socket and needs no password at all", () => {
  const backup = backupCommand({
    connection,
    outputPath: "/tmp/out.dump",
    container: "healthcare-restore-drill",
  });
  assert.equal(backup.file, "docker");
  assert.deepEqual(backup.args.slice(0, 6), [
    "exec",
    "--user",
    "postgres",
    "healthcare-restore-drill",
    "pg_dump",
    "--format=custom",
  ]);
  assert.equal(backup.env, undefined);
  assert.equal(JSON.stringify(backup).includes(connection.password), false);
  assert.equal(backup.stdoutTo, "/tmp/out.dump");

  const restore = restoreCommand({
    connection,
    inputPath: "/tmp/out.dump",
    targetDatabase: "healthcare_restore_check",
    container: "healthcare-restore-drill",
    clean: true,
  });
  assert.equal(restore.stdinFrom, "/tmp/out.dump");
  assert.equal(restore.args.includes(`--username=${connection.user}`), true);
  assert.equal(restore.args.includes("--clean"), true);
  assert.equal(restore.args.includes("--if-exists"), true);
  assert.equal(JSON.stringify(restore).includes(connection.password), false);
});

test("a restore target is validated before it can reach a command", () => {
  assert.throws(
    () =>
      restoreCommand({
        connection,
        inputPath: "/tmp/out.dump",
        targetDatabase: 'x"; DROP DATABASE healthcare; --',
      }),
    /1-63 characters/,
  );
});

test("database settings demand an explicit password rather than the runtime default", () => {
  assert.throws(
    () => databaseSettings({ NODE_ENV: "development" }),
    /DB_PASSWORD must be set explicitly/,
  );
  const settings = databaseSettings({
    NODE_ENV: "development",
    DB_NAME: "healthcare",
    DB_USER: "healthcare_app",
    DB_PASSWORD: "a-local-development-password",
  });
  assert.equal(settings.database, "healthcare");
  assert.equal(settings.password, "a-local-development-password");
  assert.throws(
    () =>
      databaseSettings({
        NODE_ENV: "development",
        DB_PASSWORD: "x",
        DB_PORT: "not-a-port",
      }),
    /Invalid runtime configuration/,
  );
});

test("unknown or valueless options are rejected instead of ignored", () => {
  assert.deepEqual(
    parseArguments(["--out", "./backup.dump", "--force"], {
      strings: ["out"],
      flags: ["force"],
    }),
    { out: "./backup.dump", force: true },
  );
  assert.throws(
    () =>
      parseArguments(["--unknown", "x"], {
        strings: ["out"],
        flags: ["force"],
      }),
    /Unknown option/,
  );
  assert.throws(
    () => parseArguments(["--out"], { strings: ["out"], flags: [] }),
    /requires a value/,
  );
  assert.throws(
    () =>
      parseArguments(["--out", "--force"], {
        strings: ["out"],
        flags: ["force"],
      }),
    /requires a value/,
  );
  assert.throws(
    () => parseArguments(["positional"], { strings: ["out"], flags: [] }),
    /Unexpected argument/,
  );
});

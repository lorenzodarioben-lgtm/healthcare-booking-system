# Local backup and restore

Tooling for taking a PostgreSQL backup of the local development stack and, more importantly, for proving that the backup can actually be restored. A backup that has never been restored is not yet a backup.

This is local development tooling. It is not a production backup strategy — see [Limitations](#limitations).

## Configuration

Connection settings come from the same `DB_*` variables the appointment service validates, through the same `readRuntimeConfig` code path. `DB_PASSWORD` must be set explicitly: the application falls back to a development default, and a tool that reads or writes an entire database must never assume it.

The password is passed to `pg_dump`/`pg_restore` in the child process environment, never on the command line, so it does not appear in the host process list.

## Taking a backup

```bash
node scripts/backup-database.mjs --out ./backups/local.dump --container healthcare-booking-system-postgres-1
```

- `--out` is required. The tool never picks an output location for you.
- An existing file is never overwritten without `--force`.
- `--container` runs `pg_dump` inside a running container over its local socket. Use it when you do not have PostgreSQL client tools on the host, which is the usual case with the Compose stack. Without it, `pg_dump` must be on your `PATH`.
- Output is PostgreSQL custom format (`--format=custom`), which `pg_restore` can restore selectively.

`backups/`, `*.dump`, and `*.sql.gz` are ignored by git. A dump contains real data — keep it out of version control and delete it when you are done.

## Restoring

```bash
node scripts/restore-database.mjs --in ./backups/local.dump --database healthcare_restore_check --create --container healthcare-booking-system-postgres-1
```

- The target database is always named explicitly.
- Restoring over the database the application is configured to use requires `--force`. That is the mistake this tooling exists to prevent, so it is never the default.
- `--create` creates the target database first.
- Database names are restricted to letters, digits, and underscore, because they reach `CREATE DATABASE` as DDL, which cannot be parameterised.

Both scripts build commands as argument arrays and never as shell strings, so no supplied value can escape into a shell. Unknown options are an error rather than being ignored.

## Verifying a restore

```bash
npm run verify:backup-restore
```

Requires Docker. The drill:

1. Starts a disposable `postgres:16` container under a new random name, on a free port of `127.0.0.1`, with a generated password.
2. Applies the project's migrations and writes known rows, including a clinician time zone, an edited visit, a pending event and a stored replay outcome.
3. Takes a backup using `scripts/backup-database.mjs`.
4. Restores it into a second database using `scripts/restore-database.mjs`.
5. Compares every row of every table across both databases, confirms the overlap constraint and the audit append-only trigger exist in the restored one, tries to insert an overlapping visit there and expects PostgreSQL to refuse it, and runs the migrations again to confirm none is repeated.
6. Removes the container and the temporary dump, whether or not it passed.

It never touches a configured or remote database, and it writes the dump to a temporary directory rather than the repository.

`npm run test:scripts` unit-tests the safety rules themselves — identifier validation, container-name validation, overwrite refusal, restore-target refusal, argument parsing, and the guarantee that the password never reaches `argv`.

## Limitations

- This covers a **local single-database dump and restore only**. There is no scheduling, retention policy, offsite copy, encryption at rest, integrity monitoring, or restore-time objective.
- The drill proves a dump restores into a fresh database on the same PostgreSQL major version. It does not test cross-version restores, partial or point-in-time recovery, or restoring while the application is running.
- Backups are not encrypted. A dump of a real database is as sensitive as the database.
- A real deployment needs continuous archiving or a managed backup service, backups stored separately from the primary, restore drills on a schedule with recorded results, and an owner accountable for them. None of that is implemented here.

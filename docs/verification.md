# Verification

Every command needed to check this project, and what each behaviour is actually proven by.

## Everything, in one command

```bash
npm run verify:phase1
```

It needs Docker with a local engine, Node.js 22 and network access for `npm ci`, the npm audit service and the image scanner's database. It takes about six minutes. It installs from the lockfiles, builds the three images, starts a separate stack with its own name, credentials, volumes and ports, checks it over HTTP and in PostgreSQL, interrupts each dependency in turn, and removes everything it created. It never reads `.env` and does not touch a running local stack.

It reports gates G1 to G9 and exits `0` only if every one passes. A check that fails, is skipped, times out or never runs fails its gate. Two judgements stay with a person, and it says so: whether the change is in scope, and whether the handoff reads well. Results go to `tmp/phase1/latest/`, which Git ignores: `summary.json`, the logs and the recorded traces.

Two shorter commands report `PARTIAL` and can never stand in for it:

- `npm run verify:fast` runs the checks that need no Docker, using the packages already installed.
- `npm run traces:phase1` starts a stack only to record the [three traces](phase-2-handoff.md#traces).

## The parts separately

From the repository root:

```bash
npm ci
npm ci --prefix appointment-service
npm ci --prefix notification-service
npm run lint
npm run format:check
npm run verify:repository
npm run test:scripts
npm test --prefix appointment-service
npm test --prefix notification-service
npm audit --omit=dev --audit-level=high
npm audit --prefix appointment-service --omit=dev --audit-level=high
npm audit --prefix notification-service --omit=dev --audit-level=high
docker compose --env-file .env.example config --quiet
git diff --check
```

The PostgreSQL integration tests need a disposable server and fail without one. See [PostgreSQL integration tests](reliability-and-safety.md#postgresql-integration-tests).

The gateway configuration check is PowerShell:

```bash
pwsh ./scripts/test-frontend.ps1
```

Container builds and image scanning:

```bash
docker build --tag healthcare-appointment:local ./appointment-service
docker build --tag healthcare-notification:local ./notification-service
docker build --tag healthcare-frontend:local ./frontend
```

Kubernetes manifests, matching what CI runs:

```bash
kubeconform -summary -output text -ignore-missing-schemas k8s/*.yaml cloud-deployment/gke/*.yaml
```

Without kubeconform installed, `kubectl apply --dry-run=client -f k8s/` is a reasonable substitute. It will report `BackendConfig` in `cloud-deployment/gke/` as an unknown kind, which is expected: that is a GKE-specific CRD, and it is exactly why CI passes `-ignore-missing-schemas`.

## Operational drills

These need Docker and are not part of the unit suite:

```bash
npm run verify:backup-restore
k6 run -e BASE_URL=http://localhost:30007 load-tests/booking-load.js
```

The load test needs a running, seeded stack with availability published for at least one clinician, and `RATE_LIMIT_ENABLED=false`. See [Load testing](../load-tests/README.md).

## What proves what

| Behaviour                                                                          | Proven by                                                                        |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| The list of free times and the booking check always agree, also when clocks change | `tests/integration/openings.test.js`, `scripts/phase1/suites/openings.test.mjs`  |
| Two API instances cannot both book one time                                        | `tests/integration/booking.test.js`, `scripts/phase1/suites/contention.test.mjs` |
| A lost answer is replayed by another instance, without a second visit              | `tests/integration/booking.test.js`, `contention.test.mjs`                       |
| Migrations upgrade existing data once, whoever starts first                        | `tests/integration/migrations.test.js`                                           |
| Seeding repeats nothing and never undoes an administrator's change                 | `tests/integration/seeding.test.js`                                              |
| A patient and staff journey works over HTTP and through the gateway                | `scripts/phase1/suites/journey.test.mjs`                                         |
| Broker, worker, Redis and database outages behave as documented                    | `scripts/phase1/suites/reliability.test.mjs`                                     |
| Data survives recreating every container                                           | `scripts/phase1/suites/recreate.test.mjs`                                        |
| Recorded traces match the database, and wrong ones are rejected                    | `scripts/phase1/record-traces.mjs`, `scripts/tests/phase1-traces.test.mjs`       |
| The verifier itself cannot report a false success                                  | `scripts/tests/phase1-verifier.test.mjs`                                         |
| Concurrent requests cannot double book a clinician                                 | `appointment-service/tests/appointment-conflict.test.js`                         |
| A conflict returns 409 without leaking constraint or SQL detail                    | `appointment-conflict.test.js`, production-mode error test in `app.test.js`      |
| Repeated bookings with one Idempotency-Key book once                               | `appointment-service/tests/idempotency.test.js`                                  |
| A key reused with a different payload is rejected                                  | `idempotency.test.js`                                                            |
| Failures and authorization errors are never replayed                               | `idempotency.test.js`                                                            |
| An appointment and its notification event commit together                          | `appointment-service/tests/outbox.test.js`                                       |
| Event payloads carry no patient name, notes, or contact detail                     | `outbox.test.js`, `notification-service/tests/delivery-store.test.js`            |
| Outbox delivery retries with bounded backoff, then fails visibly                   | `appointment-service/tests/outbox-delivery.test.js`                              |
| Two instances cannot publish the same pending event                                | `outbox-delivery.test.js` (claim SQL asserts `FOR UPDATE SKIP LOCKED`)           |
| Broker errors never reach logs, metrics, or storage verbatim                       | `outbox-delivery.test.js`                                                        |
| Malformed or oversized correlation ids are replaced, not echoed                    | `appointment-service/tests/correlation.test.js`                                  |
| Correlation ids reach the outbox, AMQP metadata, and the worker                    | `correlation.test.js`, `notification-service/tests/correlation.test.js`          |
| Security actions are audited without secrets or request bodies                     | `appointment-service/tests/audit.test.js`                                        |
| Audit rows are append-only and use fixed vocabularies                              | `audit.test.js` (migration assertions); enforced by migration `009`              |
| Patients and anonymous callers cannot read audit events                            | `appointment-service/tests/audit-search.test.js`                                 |
| Audit search filters are bounded and fully parameterised                           | `audit-search.test.js`                                                           |
| Runtime configuration is validated and bounded                                     | `appointment-service/tests/env.test.js`                                          |
| Backup and restore tooling resists injection and accidental overwrite              | `scripts/tests/pg-tools.test.mjs`                                                |
| A backup actually restores with matching data and schema objects                   | `npm run verify:backup-restore`                                                  |
| The load test refuses unsafe targets and caps its own load                         | `scripts/tests/load-plan.test.mjs`                                               |
| Load-test bookings never conflict with each other or a rerun                       | `load-plan.test.mjs`                                                             |
| Patient and administrator boundaries hold end to end                               | `appointment-service/tests/patient-journey.e2e.test.js`                          |
| No committed secret markers, and runtime config parses                             | `npm run verify:repository`                                                      |

## What is not verified here

- `npm test` uses in-memory repositories and fake clients. It is fast, but the claims about real storage rest on the integration tests and the live suites above.
- There is no automated Kubernetes deployment test. Manifest validation is schema-level only.
- Image scans cover critical vulnerabilities that have a fix, like CI. Lower severities and unfixed findings are not reported.
- The worker records simulated deliveries. No email or message has ever been sent.
- No performance number in this repository should be read as a benchmark. See [Load testing](../load-tests/README.md).

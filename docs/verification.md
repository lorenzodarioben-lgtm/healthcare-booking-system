# Verification

Every command needed to check this project, and what each behaviour is actually proven by.

## Full verification suite

From the repository root:

```bash
npm ci
npm ci --prefix appointment-service
npm ci --prefix notification-service
npm run lint
npm run lint:openapi
npm run test:openapi-contract
npm run format:check
npm run verify:repository
npm run test:scripts
npm test --prefix appointment-service
TEST_DATABASE_URL=postgres://user:password@localhost:5432/healthcare_test npm run test:integration --prefix appointment-service
npm run test:coverage --prefix appointment-service
npm test --prefix notification-service
npm run test:coverage --prefix notification-service
npm audit --omit=dev --audit-level=high
npm audit --prefix appointment-service --omit=dev --audit-level=high
npm audit --prefix notification-service --omit=dev --audit-level=high
docker compose --env-file .env.example config --quiet
git diff --check
```

The CI quality job runs `appointment-service`'s PostgreSQL constraint integration suite against an ephemeral PostgreSQL 16 service. The local command above needs a disposable PostgreSQL database; each test creates and removes its own schema.

## Service coverage

Each service has a pinned `c8` runner that writes ignored `coverage/` reports and enforces at least 70% statements, lines, and functions, plus 60% branches. The appointment-service coverage command includes its unit and PostgreSQL integration test globs; without `TEST_DATABASE_URL`, the integration test remains explicitly skipped. Its `src/cli/` one-shot operator commands are excluded because they are not part of the long-running service process. The notification-service command measures `src/`; its process bootstrap entrypoint remains outside the metric because it only wires process signals and listening, while the service behaviour lives in tested modules.

The frontend smoke suite runs in Chromium with mocked API responses:

```bash
npm run test:frontend
```

It checks the patient and administrator portals' core semantic controls, authenticated rendering against a mocked API, reduced-motion preference wiring, and the absence of serious or critical axe findings. It is a focused regression check, not a claim of WCAG conformance or assistive-technology testing.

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

| Behaviour                                                             | Proven by                                                                   |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Concurrent requests cannot double book a clinician                    | `appointment-service/tests/appointment-conflict.test.js`                    |
| A conflict returns 409 without leaking constraint or SQL detail       | `appointment-conflict.test.js`, production-mode error test in `app.test.js` |
| Repeated bookings with one Idempotency-Key book once                  | `appointment-service/tests/idempotency.test.js`                             |
| A key reused with a different payload is rejected                     | `idempotency.test.js`                                                       |
| Failures and authorization errors are never replayed                  | `idempotency.test.js`                                                       |
| An appointment and its notification event commit together             | `appointment-service/tests/outbox.test.js`                                  |
| Event payloads carry no patient name, notes, or contact detail        | `outbox.test.js`, `notification-service/tests/delivery-store.test.js`       |
| Outbox delivery retries with bounded backoff, then fails visibly      | `appointment-service/tests/outbox-delivery.test.js`                         |
| Two instances cannot publish the same pending event                   | `outbox-delivery.test.js` (claim SQL asserts `FOR UPDATE SKIP LOCKED`)      |
| Broker errors never reach logs, metrics, or storage verbatim          | `outbox-delivery.test.js`                                                   |
| Malformed or oversized correlation ids are replaced, not echoed       | `appointment-service/tests/correlation.test.js`                             |
| Correlation ids reach the outbox, AMQP metadata, and the worker       | `correlation.test.js`, `notification-service/tests/correlation.test.js`     |
| Security actions are audited without secrets or request bodies        | `appointment-service/tests/audit.test.js`                                   |
| Audit rows are append-only and use fixed vocabularies                 | `audit.test.js` (migration assertions); enforced by migration `009`         |
| Patients and anonymous callers cannot read audit events               | `appointment-service/tests/audit-search.test.js`                            |
| Audit search filters are bounded and fully parameterised              | `audit-search.test.js`                                                      |
| Runtime configuration is validated and bounded                        | `appointment-service/tests/env.test.js`                                     |
| Backup and restore tooling resists injection and accidental overwrite | `scripts/tests/pg-tools.test.mjs`                                           |
| A backup actually restores with matching data and schema objects      | `npm run verify:backup-restore`                                             |
| The load test refuses unsafe targets and caps its own load            | `scripts/tests/load-plan.test.mjs`                                          |
| Load-test bookings never conflict with each other or a rerun          | `load-plan.test.mjs`                                                        |
| Patient and administrator boundaries hold end to end                  | `appointment-service/tests/patient-journey.e2e.test.js`                     |
| No committed secret markers, and runtime config parses                | `npm run verify:repository`                                                 |

## What is not verified here

The automated suite runs without Docker or Kubernetes and uses in-memory repositories and fake database clients. That means:

- SQL correctness outside the PostgreSQL constraint integration suite is asserted by shape — statement order, parameterisation, and clauses such as `FOR UPDATE SKIP LOCKED` — rather than by executing every statement in CI. `npm run verify:backup-restore` exercises the migration set against a live database on demand.
- There is no automated Kubernetes deployment test. Manifest validation is schema-level only.
- Container scanning runs in CI via Trivy and is not part of the local suite.
- No performance number in this repository should be read as a benchmark. See [Load testing](../load-tests/README.md).

<h1 align="center">
  <a href="https://harbour-health.lorenzodarioben.workers.dev/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/media/banner-night.svg">
      <source media="(prefers-color-scheme: light)" srcset="docs/media/banner-day.svg">
      <img src="docs/media/banner-day.svg" width="100%" alt="Harbour Health. One clinic slot. Zero double bookings. A Melbourne appointment booking platform, separate staff operations diary, and live Booking Observatory.">
    </picture>
  </a>
</h1>

<p align="center">
  <a href="https://harbour-health.lorenzodarioben.workers.dev/"><img src="https://img.shields.io/badge/Open_Patient_Site-095348?style=for-the-badge&logo=cloudflareworkers&logoColor=white" alt="Open Patient Site"></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/admin"><img src="https://img.shields.io/badge/Open_Staff_Operations-093d34?style=for-the-badge" alt="Open Staff Operations"></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/observatory"><img src="https://img.shields.io/badge/Open_Booking_Observatory-ffad68?style=for-the-badge&logoColor=092f2a" alt="Open Booking Observatory"></a>
</p>

<p align="center"><sub>
  <a href="#run-it-yourself">Run it yourself</a> &nbsp;·&nbsp;
  <a href="docs/architecture.md">Architecture</a> &nbsp;·&nbsp;
  <a href="docs/api-reference.md">API reference</a> &nbsp;·&nbsp;
  <a href="docs/security.md">Security</a> &nbsp;·&nbsp;
  <a href="docs/verification.md">Verification</a>
</sub></p>

<p align="center">
  <a href="https://github.com/lorenzodarioben-lgtm/healthcare-booking-system/actions/workflows/ci.yml"><img src="https://github.com/lorenzodarioben-lgtm/healthcare-booking-system/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main"></a>
  <img src="https://img.shields.io/badge/tests-166_passing-095348?labelColor=041e19" alt="166 automated tests passing">
  <img src="https://img.shields.io/badge/PostgreSQL-16_GiST-aeedca?labelColor=041e19" alt="PostgreSQL 16 GiST exclusion">
  <img src="https://img.shields.io/badge/Redis_7_%2B_RabbitMQ-ffad68?labelColor=041e19" alt="Redis 7 and RabbitMQ">
  <img src="https://img.shields.io/badge/Preact_%2B_TypeScript-strict-aeedca?labelColor=041e19" alt="Preact and strict TypeScript">
</p>

<p align="center"><sub>The banner keeps Melbourne's light. Warm clinic paper in GitHub's light theme, harbour night in the dark theme.</sub></p>

Two patients click Dr Mei Chen's last **4:30 pm** slot at the exact same millisecond. One should walk away with a confirmed Appointment Pass. The other should get an honest apology and the nearest free times — never a double booking, never a duplicate from a dropped connection on a Melbourne tram, and never a lost confirmation event.

**Harbour Health** is a full-stack clinical appointment-booking reference system built around that guarantee: three separately bundled browser workspaces backed by an Express API, PostgreSQL 16 locking and outbox storage, Redis caching and session revocation, a RabbitMQ notification worker, and Prometheus + Grafana observability.

> [!NOTE]
> The [live Cloudflare link](https://harbour-health.lorenzodarioben.workers.dev/) runs all three workspaces as an interactive browser preview with synthetic Melbourne clinic data (bookings made on `/` immediately appear in `/admin`). Running `docker compose up --build` boots the full PostgreSQL 16, Redis 7, RabbitMQ, Nginx, Prometheus, and Grafana stack locally.

## One clinic, three doors

Patients, clinic staff, and engineers inspecting the system never share an entry bundle — visiting `/` never downloads a single line of administrator code. Every card below opens that live workspace.

<p align="center">
  <a href="https://harbour-health.lorenzodarioben.workers.dev/"><img src="docs/media/door-patient.svg" width="32.5%" align="top" alt="01 Patient Booking: browse clinicians in Melbourne daylight, book, reschedule, cancel, and export .ics passes"></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/admin"><img src="docs/media/door-staff.svg" width="32.5%" align="top" alt="02 Staff Operations: separate evergreen clinic diary, clinician hours, patient directory, Ctrl+K search, and audit log"></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/observatory"><img src="docs/media/door-observatory.svg" width="32.5%" align="top" alt="03 Booking Observatory: scrub four recorded reliability traces for concurrency, idempotency, outbox delivery, and correlation"></a>
</p>

<p align="center"><img src="docs/media/divider.svg" width="100%" alt=""></p>

## Your turn: where does the double booking stop?

<p><a href="https://harbour-health.lorenzodarioben.workers.dev/observatory.html#concurrency"><img src="docs/media/race-diagram.svg" width="100%" alt="Recorded concurrency trace: Request A and Request B submit 4:30 pm simultaneously; PostgreSQL clinician advisory lock and GiST exclusion yield 201 Booked for A and 409 Conflict for B, with 1 persisted visit."></a></p>

Two browsers load Dr Mei Chen's Thursday schedule while **4:30 pm** is still free. Both patients tap **Confirm booking** at the exact same millisecond. Which layer actually stops both bookings from succeeding? Pick one.

<details>
<summary><b>The slot picker in the browser</b></summary>
<br>

**Not here.** Both browsers fetched `GET /api/doctors/1/openings` before either patient clicked confirm, so both legitimately saw `4:30 pm` open. UI filtering prevents accidental clicks, never a race between two users.

</details>

<details>
<summary><b>The conflict check in Express before <code>INSERT</code></b></summary>
<br>

**Better, still loses races.** Under concurrent load (or multiple API replicas), two requests can both query `appointments`, both see zero clashes, and both proceed to `INSERT` in the same millisecond.

</details>

<details>
<summary><b>PostgreSQL's clinician advisory lock + GiST exclusion constraint</b></summary>
<br>

**Yes — both work together.** Creation and rescheduling acquire `pg_advisory_xact_lock(8471, doctor_id)` inside the transaction so concurrent writes for Dr Mei Chen serialize cleanly without blocking other clinicians, and migration `004` adds a PostgreSQL `EXCLUDE USING gist` constraint on half-open `[start_at, end_at)` intervals so storage itself rejects any overlap (`23P01` -> HTTP `409`) even if a write arrives from another route.

</details>

## Four traces you can scrub

The [Booking Observatory](https://harbour-health.lorenzodarioben.workers.dev/observatory) replays four deterministic traces generated directly against the Express routes, idempotency store, outbox dispatcher, and notification worker (`node scripts/generate-observatory-traces.mjs`). Click any card to jump straight into that trace — press `Space` to play, `←` / `→` to step, or drag the timeline backwards.

<table>
  <tr>
    <td width="50%"><a href="https://harbour-health.lorenzodarioben.workers.dev/observatory.html#concurrency"><img src="docs/media/story-1-concurrency.svg" width="100%" alt="Story 01 Concurrency: One slot, two requests"></a></td>
    <td width="50%"><a href="https://harbour-health.lorenzodarioben.workers.dev/observatory.html#idempotency"><img src="docs/media/story-2-idempotency.svg" width="100%" alt="Story 02 Idempotency: The reply went missing"></a></td>
  </tr>
  <tr>
    <td width="50%"><a href="https://harbour-health.lorenzodarioben.workers.dev/observatory.html#outbox"><img src="docs/media/story-3-outbox.svg" width="100%" alt="Story 03 Outbox and Delivery: The message waits"></a></td>
    <td width="50%"><a href="https://harbour-health.lorenzodarioben.workers.dev/observatory.html#request-flow"><img src="docs/media/story-4-trace.svg" width="100%" alt="Story 04 Request Trace: Follow one request"></a></td>
  </tr>
</table>

<p align="center"><img src="docs/media/divider.svg" width="100%" alt=""></p>

## How it is wired

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/media/architecture-light.svg">
    <img src="docs/media/architecture-light.svg" width="100%" alt="System topology: three isolated browser bundles through Nginx reverse proxy to Express API, backed by PostgreSQL 16, optional Redis 7, RabbitMQ topic exchange, notification worker, and Prometheus/Grafana.">
  </picture>
</p>

| Decision                                                                  | Why                                                                                    | What it costs                                                              |
| :------------------------------------------------------------------------ | :------------------------------------------------------------------------------------- | :------------------------------------------------------------------------- |
| Enforce overlaps in PostgreSQL (`pg_advisory_xact_lock` + GiST exclusion) | Prevents double booking across concurrent replicas and raw SQL paths                   | Requires `btree_gist` and scoped transaction locking per clinician         |
| Write appointments and pending events in one transactional outbox         | A RabbitMQ outage delays delivery, never loses or blocks a booking                     | Adds an outbox table, `FOR UPDATE SKIP LOCKED` polling, and backoff        |
| Keep broker payloads ID-only (never names, phone numbers, or notes)       | Limits PHI/PII blast radius across queues, logs, and dead-letter queues                | Downstream email/SMS senders must hydrate details from an authorised store |
| Split patient, staff, and Observatory into three Vite entry documents     | Patients never download admin routes; Nginx and the API enforce RBAC separately        | Three entry builds and explicit reverse-proxy rules per document           |
| Compute clinic hours in `Australia/Melbourne` wall-clock rules            | Handles AEDT/AEST daylight-saving transitions accurately regardless of device timezone | Extra calendar arithmetic instead of naive UTC offsets                     |
| Make Redis and RabbitMQ optional with clean degradation                   | Local dev and partial outages keep core PostgreSQL bookings alive                      | In-memory fallbacks are per-instance when Redis is disabled                |

<details>
<summary><b>The same topology as text (Mermaid)</b></summary>
<br>

```mermaid
flowchart LR
  subgraph browser [Browser · 3 separate Vite bundles]
    P["/ Patient booking"]
    A["/admin.html Staff diary"]
    O["/observatory.html Observatory"]
  end
  browser --> N["Nginx edge proxy<br/>CSP · X-Request-Id · /api/*"]
  N --> API["Express Appointment API<br/>JWT · Zod v4 · Idempotency · Clinic-time"]
  API --> PG[("PostgreSQL 16<br/>GiST exclusion · Outbox · Audit")]
  API -. optional .-> R[("Redis 7<br/>Cache · Rate limit · Revocation")]
  API -- "outbox (SKIP LOCKED)" --> MQ[["RabbitMQ<br/>Topic exchange · DLQ"]]
  MQ --> W["Notification worker<br/>Retry · Dedup · Reconnect"]
  PROM["Prometheus"] -- "/metrics" --> API
  GRAF["Grafana"] --> PROM
```

See [docs/architecture.md](docs/architecture.md) for module boundaries, outbox state transitions, and correlation-ID propagation.

</details>

## What is actually proven

166 automated tests run across all four packages without needing Docker, plus a real PostgreSQL 16 constraint integration test in CI and live Docker backup/restore & k6 load drills on demand.

| Guarantee                                                                    | Proven by                                                                                |
| :--------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| Concurrent requests cannot double-book a clinician                           | `appointment-service/tests/appointment-conflict.test.js`, `postgres-constraints.test.js` |
| Retrying with one `Idempotency-Key` books once; payload reuse returns `409`  | `appointment-service/tests/idempotency.test.js`                                          |
| Appointment row and pending outbox event commit atomically with zero PII     | `appointment-service/tests/outbox.test.js`, `outbox-delivery.test.js`                    |
| Worker reconnects cleanly, dead-letters poison payloads, and deduplicates    | `notification-service/tests/amqp-consumer.test.js`, `server.test.js`                     |
| Patient and administrator boundaries hold end to end across UI and API       | `appointment-service/tests/patient-journey.e2e.test.js`, `scripts/test-frontend.ps1`     |
| Melbourne DST transitions, RFC 5545 UTF-8 `.ics` folding, and Demo Mode hold | `frontend/tests/core.test.ts`, `frontend/tests/demo-api.test.ts`, `clinic-time.test.js`  |
| Security audit trail is append-only, bounded, and admin-only                 | `appointment-service/tests/audit.test.js`, `audit-search.test.js`                        |
| Database backup restores identically and load harness caps unsafe targets    | `npm run verify:backup-restore`, `scripts/tests/pg-tools.test.mjs`, `load-plan.test.mjs` |

<p align="center"><img src="docs/media/divider.svg" width="100%" alt=""></p>

## Run it yourself

### 1. Full production-style stack (Docker Compose)

1. Copy `.env.example` to `.env` and replace every `replace-with-*` placeholder (use a unique 32+ character `JWT_SECRET` and a strong PostgreSQL password).
2. Boot PostgreSQL 16, Redis 7, RabbitMQ, the Appointment API, the Notification Worker, and Nginx:

```powershell
docker compose up --build --wait
```

3. Run database migrations, seed the synthetic Melbourne clinic fortnight, and create a local administrator account:

```powershell
docker compose exec appointment-service node src/cli/migrate.js
docker compose exec appointment-service node src/cli/seed.js --demo-visits
docker compose exec -e ADMIN_EMAIL=admin@example.test -e ADMIN_PASSWORD='use-a-long-unique-local-password' appointment-service node src/cli/create-admin.js
```

4. Open the three workspaces (all host ports are bound strictly to `127.0.0.1`):
   - Patient site: `http://localhost:30080/`
   - Staff operations: `http://localhost:30080/admin.html`
   - Booking Observatory: `http://localhost:30080/observatory.html`

Stop with `docker compose down` (add `-v` to wipe local database and broker volumes).

### 2. Zero-Docker local preview

Runs the real Express application in memory with the same validation, openings engine, idempotency store, and synthetic Melbourne data:

```powershell
npm --prefix appointment-service ci
npm --prefix frontend ci
npm --prefix frontend run build
node scripts/local-preview.mjs --bootstrap-local-admin
```

<details>
<summary><b>Run the full verification suite and operational drills</b></summary>
<br>

```powershell
npm ci
npm --prefix appointment-service ci
npm --prefix notification-service ci
npm --prefix frontend ci

npm run lint
npm run format:check
npm run verify:repository
npm run test:scripts
npm --prefix appointment-service test
npm --prefix notification-service test
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run build:demo
.\scripts\test-frontend.ps1
```

Operational drills (require Docker):

```powershell
npm run verify:backup-restore
k6 run -e BASE_URL=http://localhost:30007 load-tests/booking-load.js
```

See [docs/verification.md](docs/verification.md) for the complete command list, security audit checks, and Kubernetes schema validation.

</details>

## Find your way around

| Path                                                              | Contents                                                                                                                                                                                                                                     |
| :---------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`frontend/`](frontend/)                                          | Preact + TypeScript source for `/`, `/admin.html`, `/observatory.html`, Nginx edge config, and demo build                                                                                                                                    |
| [`appointment-service/`](appointment-service/)                    | Express API, JWT/RBAC, Zod v4 schemas, Melbourne clinic-time rules, PostgreSQL migrations, outbox, and 118 tests                                                                                                                             |
| [`notification-service/`](notification-service/)                  | AMQP consumer with reconnect backoff, retry/DLQ topology, bounded delivery store, and health probes                                                                                                                                          |
| [`cloudflare/`](cloudflare/)                                      | Cloudflare Workers Static Assets handler serving the live three-page browser preview with strict security headers                                                                                                                            |
| [`k8s/`](k8s/) & [`cloud-deployment/gke/`](cloud-deployment/gke/) | Kubernetes and GKE manifests with probes, PDBs, HPA, migration job, RBAC, and network policies                                                                                                                                               |
| [`load-tests/`](load-tests/)                                      | Bounded k6 booking workload with explicit safety caps and shared plan helpers                                                                                                                                                                |
| [`scripts/`](scripts/)                                            | Repository checks, local preview server, Observatory trace generator, and PostgreSQL backup/restore drills                                                                                                                                   |
| [`docs/`](docs/)                                                  | [Architecture](docs/architecture.md), [API reference](docs/api-reference.md), [OpenAPI](docs/openapi.yaml), [Security](docs/security.md), [Runbook](docs/runbook.md), [Deployment](docs/deployment.md), [Verification](docs/verification.md) |

<details>
<summary><b>Scope and honest limitations</b></summary>
<br>

- This is an engineering reference and portfolio application — **not** a production medical record, billing, clinical decision, or real SMS/email delivery system.
- Notification delivery is intentionally simulated in the worker; no external messages are sent.
- The live Cloudflare Workers deployment runs an in-browser preview store (`VITE_DEMO_MODE=true`) so visitors can explore all three pages immediately without shared multi-tenant database state; the real PostgreSQL exclusion constraint, Redis revocation, and RabbitMQ outbox run locally via Docker Compose or Kubernetes.
- The implementation follows WCAG 2.2 AA practices (keyboard navigation, visible focus rings, ARIA live regions, reduced-motion support, semantic landmarks), but has not undergone formal third-party accessibility certification or HIPAA/Australian Privacy Act/SOC 2 compliance auditing.
- Kubernetes and GKE manifests are statically validated against schemas; production deployment requires managed secrets, TLS termination, and an environment-specific threat model.

</details>

<p align="center"><img src="docs/media/divider.svg" width="100%" alt=""></p>

<p align="center">
Designed and built by <b>Lorenzo Dario Ben</b>.<br>
<sub>All patients, clinicians, and clinic schedules are fictional Melbourne synthetic data. Set in Newsreader and Hanken Grotesk under the SIL Open Font License.</sub>
</p>

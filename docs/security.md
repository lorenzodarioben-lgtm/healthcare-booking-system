# Security model and limitations

## Implemented controls

- **Identity:** local passwords are hashed with bcrypt; access tokens are HS256 JWTs with issuer/audience checks. PostgreSQL registration serialises case-insensitive email creation and writes the patient and account records in one transaction, so a concurrent sign-up cannot leave an orphan patient record.
- **Authorization:** patients can only list, read, reschedule, or cancel appointments whose `patientId` matches their token; hard deletion (`DELETE /appointments/:id`), patient records, clinician writes, and availability writes require `admin`. Accounts with role `doctor` are refused clinic-wide appointment access until clinician-account linkage is implemented.
- **Input handling:** Zod schemas validate route parameters, query filters, request payloads, and many public responses. PostgreSQL calls use parameterized values.
- **Browser rendering:** dynamic patient-facing clinician and appointment text is HTML-escaped before it is placed into generated markup, so user-entered notes and directory content remain text rather than executable markup.
- **Browser integration:** CORS permits only the request headers used by the documented browser protocol and explicitly exposes correlation, cache, pagination, and idempotency result headers.
- **Errors, browser boundaries, and logs:** error responses avoid infrastructure detail in production. Both the API and the Nginx edge emit anti-framing, MIME-sniffing, referrer, permissions, and cross-origin isolation headers; the edge also provides a restrictive content-security policy. API responses carrying private data are marked `no-store`. Structured request logs redact authorization, cookie, password, token, and secret fields.
- **Abuse control:** Redis-backed rate limiting is bounded and has an explicit status endpoint. Log-in, registration, and appointment-write requests use separate buckets. Registration also rejects common or trivially repeated passwords before hashing. Availability and conflict checks constrain appointment writes, and a PostgreSQL exclusion constraint makes a double booking impossible even under concurrent requests.
- **Replay safety:** `POST /appointments` accepts a bounded, character-restricted `Idempotency-Key`. Keys are scoped to a hash of the account, store only successful outcomes, and expire on a configured bound so the table cannot grow without limit.
- **Audit trail:** sign-in successes and failures, registration, session revocation, authorization denials, appointment creation/rescheduling/cancellation/deletion, availability replacement, and clinician and patient record creation are appended to `security_audit_events`. Each row holds only actor, role, action, target type, target id, result, timestamp, and correlation id — all drawn from fixed vocabularies or length-bounded. A database trigger rejects `UPDATE` and `DELETE`. `GET /audit-events` exposes the trail to administrators only, enforced at the API rather than by admin-UI visibility, with bounded pagination, exact-match filters over indexed columns, a 90-day maximum date range, and a fixed response field list.
- **Sessions:** when Redis is enabled, a signed token must also have an active server-side session; Redis failure is fail-closed for token validation.
- **Messaging:** RabbitMQ uses an AMQP endpoint, durable topic exchange, publisher confirms, retry/dead-letter handling, and idempotency keys. Notification events are written to a transactional outbox in the same transaction as the appointment, and carry only appointment, patient, and clinician identifiers — never patient names, contact details, or clinical notes.
- **Runtime:** application images run non-root; Compose and app Kubernetes manifests use read-only root filesystems, dropped capabilities, no-new-privileges, resource limits, probes, and temporary writable mounts only where needed.
- **Secrets:** `.env*`, key material, common service-account files, database dumps, and build output are ignored. Repository manifests contain placeholders only.
- **Operational tooling:** the backup and restore scripts build commands as argument arrays rather than shell strings, keep the password out of `argv`, restrict database identifiers that reach DDL, refuse to overwrite a backup or restore over the configured database without an explicit override, and reject unknown options. See [Backup and restore](backup-restore.md).

## Trust boundaries

| Boundary                        | Untrusted input crossing it                                                                 | Control at the boundary                                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser to API                  | Bodies, query strings, route parameters, `Authorization`, `Idempotency-Key`, `X-Request-Id` | Zod validation per location, 100 KB body cap, bounded pagination and filters, JWT verification with issuer/audience, server-side role checks |
| API to PostgreSQL               | Values derived from user input                                                              | Parameterised queries only; identifiers never interpolated; overlap and vocabulary constraints enforced in the schema                        |
| API to RabbitMQ                 | Event payloads                                                                              | Identifiers only, never names, contact details, or notes; correlation id already normalised; broker errors reduced to fixed tokens           |
| RabbitMQ to notification worker | Message body and AMQP properties                                                            | Correlation id re-validated rather than trusted; bounded retry with dead-lettering; duplicate events discarded by event id                   |
| Operator to tooling             | CLI arguments and environment                                                               | Argument arrays never shell strings, identifiers restricted, unknown options rejected, passwords kept out of `argv`                          |
| API to Prometheus               | Nothing user-controlled                                                                     | Metric labels come from fixed vocabularies only; no actor, target, correlation id, or route-free-text becomes a label                        |

Values that cross a boundary are never reused as a capability. A correlation id is a log field, a response header, and AMQP metadata — never a file path, database key, or authorization input. An idempotency key is a storage key scoped to a hashed account. Neither is ever a metric label.

## Required deployment work

Before any real deployment, provide unique secrets through a managed secret system; use TLS end to end; configure trusted proxy and CORS origins; implement backup/restore drills; monitor dead-letter queues; establish alert thresholds; test incident response; and perform privacy, legal, threat-model, and penetration-test reviews appropriate to the jurisdiction and data handled.

The Kubernetes network policies are examples. Enforcement depends on the chosen CNI and must be staged in an isolated namespace. The supplied GKE manifests also use placeholder registries, domains, and credentials.

## Deliberate limitations

- No MFA, password-reset, email verification, account lockout, audit-log retention policy, or external identity provider is implemented.
- The audit trail is an engineering record, not a regulatory or clinical compliance artefact. The append-only trigger is a safeguard, not tamper-proof storage: a role with sufficient privilege can drop it, so real immutability needs these rows shipped to append-only external storage. The table stores account email addresses as the actor identifier, records no client IP address, and has no retention or archival policy.
- No clinical consent, medical-record, billing, real reminder, or real notification-provider integration exists.
- Redis rate limiting intentionally fails open to preserve basic service availability; protect public deployment with an edge rate limiter/WAF as well.
- This project has not completed a security audit, penetration test, privacy assessment, availability exercise, or formal WCAG audit. It must not be represented as certified or production-ready for handling sensitive health information without those activities.

# Troubleshooting runbook

What to check when one of the alerts in `k8s/prometheus-configmap.yaml` fires, or when the local stack misbehaves. Every command below is one you can run against the local Compose stack.

Commands assume `docker compose` from the repository root. Replace `appointment-service` with the pod name when working against Kubernetes.

## The service is down or not ready

**Alerts:** `AppointmentServiceDown`, `DatabaseUnreachable`

`/live` reports only that the process is up. `/ready` and `/health` additionally query PostgreSQL, so a ready failure almost always means the database, not the API.

```bash
docker compose ps
curl -s localhost:30007/live
curl -s localhost:30007/ready
docker compose logs --tail=50 appointment-service
docker compose exec postgres pg_isready -U "$POSTGRES_USER"
```

- `/live` fine but `/ready` failing: the database is unreachable or out of connections. Check `docker compose logs postgres` and whether the pool is exhausted by a long-running query.
- The container restarts on boot: configuration failed validation. `readRuntimeConfig` refuses to start on a missing or weak `DB_PASSWORD` or `JWT_SECRET`, and the reason is printed on the first line of the log.

## Requests are failing with 5xx

**Alert:** `ElevatedServerErrors`

Error responses never contain a stack trace, SQL, or infrastructure detail, so the response body will not tell you the cause. Use the correlation id instead: every response carries `X-Request-Id`, and the same value appears as `error.requestId` in the body and in the structured logs.

```bash
curl -si localhost:30007/appointments | grep -i x-request-id
docker compose logs appointment-service | grep <request-id>
```

## Latency has degraded

**Alert:** `ApiLatencyDegraded`

Check which route moved, using the "p95 API latency by route" panel. Expected shape: sign-in is the slowest read path because bcrypt is deliberately expensive at cost 12, and booking is the slowest write path because it takes a clinician advisory lock, re-checks the slot, writes an outbox event in the same transaction, and then attempts delivery.

If booking alone regressed, look for lock contention on one clinician:

```bash
docker compose exec postgres psql -U "$POSTGRES_USER" -d healthcare -c \
  "SELECT wait_event_type, wait_event, count(*) FROM pg_stat_activity WHERE state <> 'idle' GROUP BY 1, 2;"
```

Re-baseline against `load-tests/README.md` before concluding something is slow; the numbers there are environment-specific.

## The outbox backlog is growing

The notification worker's `/health` endpoint is a liveness signal. Its `/ready`
endpoint returns `503` while a configured RabbitMQ consumer is disconnected; use
that endpoint for orchestration and investigate the fixed `rabbitmq.lastError`
status token before restarting the worker.

**Alerts:** `OutboxBacklogGrowing`, `OutboxRetryRateHigh`

Appointments are committed with their notification event in one transaction, so a backlog means delivery is failing, not that bookings are lost. The bookings themselves are fine.

```bash
docker compose exec postgres psql -U "$POSTGRES_USER" -d healthcare -c \
  "SELECT status, count(*), min(created_at), max(attempts) FROM appointment_events GROUP BY status;"
docker compose logs --tail=50 rabbitmq
curl -s localhost:14000/queue/status
```

`last_error` holds a fixed token, never a driver message: `unreachable` (broker not contactable), `rejected_credentials` (bad AMQP user or password), `unavailable` (anything else). Once the broker recovers, pending events drain on the next pass without intervention — the retry backoff means this can take up to `OUTBOX_RETRY_MAX_SECONDS`.

## An event failed permanently

**Alert:** `OutboxEventsFailedPermanently`

An event that exhausted `OUTBOX_MAX_ATTEMPTS` is marked `failed` and is never retried again. It stays in the table so it can be inspected.

```bash
docker compose exec postgres psql -U "$POSTGRES_USER" -d healthcare -c \
  "SELECT event_id, event_type, attempts, last_error, failed_at, correlation_id FROM appointment_events WHERE status = 'failed' ORDER BY failed_at DESC LIMIT 20;"
```

Use `correlation_id` to find the originating request in the logs. Re-queuing is a deliberate manual decision, one event at a time. Confirm the broker is healthy first, or it will simply fail again.

```bash
docker compose exec postgres psql -U "$POSTGRES_USER" -d healthcare -c \
  "UPDATE appointment_events SET status = 'pending', attempts = 0, failed_at = NULL, available_at = NOW() WHERE status = 'failed' AND event_id = '<event-id>';"
```

With the default settings an event gives up after about 75 seconds of failed attempts. Raise `OUTBOX_MAX_ATTEMPTS` if a longer broker outage should heal by itself.

## Bookings are being rejected as conflicts

**Alert:** `BookingConflictRateHigh`

A 409 `APPOINTMENT_CONFLICT` is correct behaviour when a slot is genuinely taken. A sustained high ratio usually means published availability is too narrow for demand, or a client is retrying an already-taken slot instead of choosing another.

```bash
docker compose exec postgres psql -U "$POSTGRES_USER" -d healthcare -c \
  "SELECT doctor_id, count(*) FROM appointments WHERE status <> 'Cancelled' AND start_at > NOW() GROUP BY doctor_id ORDER BY 2 DESC;"
curl -s localhost:30007/doctors/1/availability
curl -s 'localhost:30007/doctors/1/openings?duration=30'
```

The database enforces this with an exclusion constraint, so the ratio cannot be "fixed" by changing application code — widen availability instead. If you see conflicts during a load test, that is a defect: the load test assigns every iteration its own slot.

## Sign-in failures or authorization denials have spiked

**Alerts:** `AuthenticationFailureSpike`, `AuthorizationDenialSpike`

Query the audit trail as an administrator. It records the attempted account, never the submitted password.

```bash
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" \
  "localhost:30007/audit-events?action=auth.login.failed&pageSize=50"
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" \
  "localhost:30007/audit-events?result=denied&pageSize=50"
```

Many failures against one account suggest a brute-force attempt; many across different accounts suggest credential stuffing. Denials from a single account are more often a broken client calling an administrator route with a patient token.

Rate limiting is Redis-backed and **fails open** by design, so it stops helping if Redis is down. Sign-in is refused with `503` in that state:

```bash
curl -s localhost:30007/rate-limit/status
```

## Restoring from a backup

See [Backup and restore](backup-restore.md). Verify the restore path itself with `npm run verify:backup-restore`, which runs the whole drill against a disposable container.

## What this runbook is not

These are the procedures for a local reference stack. There is no on-call rotation, no Alertmanager routing or escalation policy, no incident severity classification, no paging, and no post-incident review process. The alert thresholds are starting points chosen for a local environment, not values derived from production traffic.

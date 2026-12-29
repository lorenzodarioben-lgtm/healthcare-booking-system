# Load testing

A bounded [k6](https://k6.io/) workload that exercises the paths a real patient session uses: liveness and readiness probes, clinician listing, availability lookup, sign-in, and appointment booking.

## Running it

Start the local stack, seed it, and publish availability for at least one clinician, then:

```bash
k6 run -e BASE_URL=http://localhost:30007 load-tests/booking-load.js
```

| Option             | Default | Limit | Meaning                                              |
| ------------------ | ------- | ----- | ---------------------------------------------------- |
| `BASE_URL`         | none    | —     | Required. No default target exists.                  |
| `VUS`              | `5`     | `50`  | Concurrent virtual users.                            |
| `DURATION_SECONDS` | `30`    | `300` | Run length.                                          |
| `BOOKING`          | `true`  | —     | Set `false` for a read-only run that writes nothing. |
| `ALLOW_NON_LOCAL`  | unset   | —     | Required to target anything other than loopback.     |

### Safety rules

- **No default target.** Omitting `BASE_URL` is an error, so a stray `k6 run` cannot generate traffic.
- **Loopback only by default.** Any other host is refused unless you set `ALLOW_NON_LOCAL=true`. Never point this at a production or shared deployment.
- **Bounded load.** `VUS` above 50 or `DURATION_SECONDS` above 300 is refused, as is any non-integer or non-positive value.
- **Disposable account.** `setup()` registers one throwaway patient with a generated password. No credential is committed or reused.
- **No self-inflicted conflicts.** `setup()` reads the clinician's free times from `GET /doctors/:id/openings`, and each iteration is assigned its own 15-minute one. Two virtual users never request the same slot, and a rerun is not offered what the previous run booked. If a long run uses up every free time, the remaining iterations skip the booking step. A `409` in the booking group therefore indicates a real defect, not the test competing with itself.

Enable rate limiting only when you intend to measure it: with `RATE_LIMIT_ENABLED=true` the default 30 requests per minute will reject most of the run, which is correct behaviour and a failed load test.

## Reading the results

Two kinds of threshold. A breach of either exits non-zero.

**Correctness — these are strict and should never fail:**

- `http_req_failed` below 1%.
- `checks` above 99%.
- `booking_success` above 99%. Every booking gets a slot of its own, so anything less means the booking path is broken.
- `booking_conflicts` is reported for visibility and should be zero.

**Latency — regression guards, not performance targets:**

`http_req_duration` is asserted per endpoint via tags (`live`, `ready`, `doctors`, `availability`, `login`, `booking`). The ceilings are set with headroom over what this project's own local stack produces. They exist to catch a change that makes something dramatically slower, not to certify throughput.

### What was actually measured

On one developer machine against the Compose stack — where `docker-compose.yaml` limits the appointment service to **0.5 CPU and 256 MB**, PostgreSQL, Redis, and RabbitMQ share the same host, and other workloads were running — a 30-second run at 5 virtual users produced:

| Endpoint       | p95     |
| -------------- | ------- |
| `live`         | ~208 ms |
| `availability` | ~320 ms |
| `doctors`      | ~490 ms |
| `booking`      | ~2.6 s  |

with 100% of checks passing and 70 of 70 bookings succeeding.

These are the numbers from that machine, in that configuration, at that concurrency. **They are not a performance claim about this service.** A container with a full CPU, a warm connection pool, and no competing workloads behaves differently, and no benchmark has been run on representative hardware. Sign-in is bcrypt-bound at cost 12 and is deliberately expensive; booking is the slowest write path because it takes a clinician advisory lock, re-checks the slot, writes an outbox event in the same transaction, and then attempts delivery.

If you re-baseline the thresholds, record the machine and configuration alongside the numbers, as above.

## Cleaning up

Booked appointments are real rows and are left behind on purpose so you can inspect them. Reset the local database with:

```bash
docker compose down -v
```

## Limitations

- Single-instance local testing only. There is no distributed execution, no soak or spike profile, and no sustained-throughput or capacity measurement.
- The workload models one patient session shape. It does not model administrator traffic, the audit search, or reporting queries.
- Results from a laptop running Docker are not a substitute for measuring a deployed environment.

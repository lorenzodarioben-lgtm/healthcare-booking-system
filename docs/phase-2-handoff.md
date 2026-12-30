# Phase 2 handoff

The backend is ready to build on. This page says how to run it, which calls to make, and what it cannot do. The full contract is in the [API reference](api-reference.md) and [openapi.yaml](openapi.yaml).

Phase 1 made no visual changes. Phase 2 has since built the website in `frontend/`, served by the same gateway. The [README](../README.md) shows it from the outside.

The clinic on the front page is a live 3D room, drawn from `frontend/src/art/place` by the code in `frontend/src/room`. The page opens with a picture of it and swaps to the room without being asked. Where WebGL 2 is missing or lost, or the visitor is saving data, the pictures stay and everything still works. [Making the clinic](../frontend/tools/room/README.md) says how to rebuild it after a change. Staff pages and the Observatory never download it.

The light in that room is a mood and never an hour. The sun in the headline steps through four lights, and the fine ruler across the foot of the first view slides between them: `frontend/src/room/engine.ts` mixes the two nearest while it is held, and it settles on one when it is let go.

The photographs further down, on the sign-in page and on the lost page are not rooms of their own. Each was rendered from the same model with every object whole on its own layer, and `frontend/src/room/relief.ts` slides those layers by their true distance as the pointer or the page moves. They load only when they come near the screen, stop when they leave it, and stay plain pictures with less motion, data saving or no WebGL. The staff entrance uses three flat layers and no graphics context at all.

## Start and stop

Every command below is Windows PowerShell and runs from the root of the repository. It needs Docker Desktop and Node.js 22.

```powershell
npm ci
npm run local:env
docker compose up --build --detach --wait
npm run local:access
docker compose exec appointment-service node src/cli/seed.js --demo-visits
```

`local:env` writes `.env` with random credentials. `local:access` creates a synthetic staff and patient account and writes their passwords to `.env.access`. Git ignores both files, and neither command prints a secret or replaces an existing file. The API migrates the database and adds six fictional clinicians by itself. The last command adds a synthetic fortnight of visits; repeating it changes nothing.

| Address                      | What answers                                                       |
| ---------------------------- | ------------------------------------------------------------------ |
| `http://localhost:30080/api` | The API through the gateway. Use this from a browser.              |
| `http://localhost:30007`     | The API directly, without `/api`. Useful for tests and `/metrics`. |
| `http://localhost:30080/`    | The website. The gateway's own plain `ok` is at `/healthz`.        |

Check it, stop it, and start again with the same data:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/verify-system.ps1
docker compose down
docker compose up --detach --wait
```

To start over, run `docker compose down --volumes` and delete `.env` and `.env.access`. That erases this project's local data only.

## Sign in

```powershell
$api = "http://localhost:30080/api"
$access = @{}
Get-Content .env.access | Where-Object { $_ -match "=" } | ForEach-Object {
  $name, $value = $_ -split "=", 2; $access[$name] = $value
}
$body = @{ email = $access.PATIENT_EMAIL; password = $access.PATIENT_PASSWORD } | ConvertTo-Json
$session = Invoke-RestMethod "$api/auth/login" -Method Post -ContentType "application/json" -Body $body
$patient = @{ Authorization = "Bearer $($session.token)" }
```

Use `STAFF_EMAIL` and `STAFF_PASSWORD` for an administrator. A token lasts one hour (`JWT_TTL`) and there is no refresh: a `401` means sign in again. New patients register with `POST /api/auth/register`, which signs them in at once.

## Routes

Paths are as seen through the gateway. Called directly, leave out `/api`.

| To do this                      | Call                                                                     | Who              | Safe to repeat                       |
| ------------------------------- | ------------------------------------------------------------------------ | ---------------- | ------------------------------------ |
| Register, sign in               | `POST /api/auth/register`, `POST /api/auth/login`                        | Anyone           | Login yes; register gives `409`      |
| Know who is signed in           | `GET /api/auth/me`                                                       | Signed in        | Yes                                  |
| Sign out                        | `POST /api/auth/logout`                                                  | Signed in        | The second gets `401`                |
| Browse clinicians               | `GET /api/doctors`, `GET /api/doctors/:id`                               | Anyone           | Yes                                  |
| Show the next times on a list   | `GET /api/openings?doctorIds=1,2`                                        | Anyone           | Yes                                  |
| Show one clinician's free times | `GET /api/doctors/:id/openings`                                          | Anyone           | Yes                                  |
| Book                            | `POST /api/appointments`                                                 | Patient or staff | Yes, with the same `Idempotency-Key` |
| See visits                      | `GET /api/appointments`, `GET /api/appointments/:id`                     | Own, or staff    | Yes                                  |
| Move, edit or cancel            | `PUT /api/appointments/:id`                                              | Own, or staff    | With `version`: `409`, never twice   |
| Mark completed                  | `PUT /api/appointments/:id`                                              | Staff            | As above                             |
| Erase a visit                   | `DELETE /api/appointments/:id`                                           | Staff            | The second gets `404`                |
| Find or add a patient           | `GET /api/patients`, `GET /api/patients/:id`, `POST /api/patients`       | Staff            | Reads yes; adding, no                |
| Add a clinician                 | `POST /api/doctors`                                                      | Staff            | No                                   |
| Read or replace weekly hours    | `GET /api/doctors/:id/availability`, `PUT /api/doctors/:id/availability` | Anyone, staff    | Yes; the last write stands           |
| Search the audit trail          | `GET /api/audit-events`                                                  | Staff            | Yes                                  |
| Show service state              | `GET /api/live`, `GET /api/ready`, `GET /api/health`                     | Anyone           | Yes                                  |

- **Ids** are integers. A patient's booking is always filed under that patient, whatever the body says. Staff must send `patientId`.
- **Pages:** lists take `page` and `pageSize` (at most 100). The `X-Pagination` response header is JSON: `{"page":1,"pageSize":20,"total":57,"totalPages":3}`.
- **Times:** every instant is UTC, like `2026-12-31T05:30:00.000Z`. Only `from`, `to`, `today` and `date` in a clinician's openings are plain dates, and those are dates at the clinic. Always display with the clinician's `timeZone`, not the browser's.

## Book a visit

This continues from the sign-in above. The responses are from a real local run, with only synthetic data in them.

```powershell
$doctor = (Invoke-RestMethod "$api/doctors?q=Chen")[0]
$week = Invoke-RestMethod "$api/doctors/$($doctor.id)/openings?duration=30"
$slot = ($week.days | Where-Object status -eq "open" | Select-Object -First 1).slots[0]
$visit = @{
  patientName = "Sam Synthetic"; specialist = $doctor.specialty; date = $slot.startAt
  doctorId = $doctor.id; startAt = $slot.startAt; endAt = $slot.endAt
} | ConvertTo-Json
$key = @{ "Idempotency-Key" = [guid]::NewGuid().ToString() }
$booked = Invoke-RestMethod "$api/appointments" -Method Post -ContentType "application/json" -Headers ($patient + $key) -Body $visit
```

`$slot`, then `$booked`:

```json
{
  "startAt": "2026-12-28T21:30:00.000Z",
  "endAt": "2026-12-28T22:00:00.000Z"
}
```

```json
{
  "id": 221,
  "version": 1,
  "patientId": 3,
  "patientName": "Sam Synthetic",
  "doctorId": 1,
  "specialist": "General Practice",
  "date": "2026-12-28T21:30:00.000Z",
  "startAt": "2026-12-28T21:30:00.000Z",
  "endAt": "2026-12-28T22:00:00.000Z",
  "status": "Booked",
  "notes": ""
}
```

That is 8:30 am on 29 December at the clinic, in `Australia/Melbourne`. The week offered 14, 12, 15 and 13 times from Tuesday to Friday, marked the weekend `closed`, and offered 12 on Monday. Sending the same request again returned `201`, the same visit and the header `Idempotency-Replayed: true`.

`patientName`, `specialist` and `date` are required but replaced by the stored patient name, the clinician's specialty and `startAt`.

To move the visit, ask for openings with `excludeAppointmentId` set to it and the owner's token, then send the new time with the version you hold. To cancel:

```powershell
$cancel = @{ status = "Cancelled"; version = $booked.version } | ConvertTo-Json
Invoke-RestMethod "$api/appointments/$($booked.id)" -Method Put -ContentType "application/json" -Headers $patient -Body $cancel
```

## Errors and what to do

Every error has the shape `{"error":{"code":"…","message":"…","requestId":"…"}}`. Decide on `code`, never on the message.

| Status and code                                         | Meaning                                        | What the interface should do                                 |
| ------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| `409 APPOINTMENT_CONFLICT`                              | Someone took the time first                    | Load openings again and offer them. Use a new key            |
| `409 DOCTOR_UNAVAILABLE`                                | The hours changed, or do not cover the time    | Load openings again                                          |
| `409 APPOINTMENT_STALE`                                 | The visit changed since it was read            | Load the visit, show what is different, ask again            |
| `409 APPOINTMENT_LIFECYCLE_INVALID`                     | It is cancelled or completed, or not permitted | Show the current state. Such a visit cannot be reopened      |
| `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`                   | The first attempt is still running             | Wait a second and send the same request and key              |
| `409 IDEMPOTENCY_KEY_REUSED`                            | The key belongs to a different request         | A programming error. One key for each thing the person asked |
| `400 VALIDATION_ERROR`, `400 SCHEDULING_RULE_VIOLATION` | The input is not acceptable                    | Show `fields`, or the message                                |
| `401 UNAUTHORIZED`                                      | No session, or it ended                        | Sign in, then continue                                       |
| `403 FORBIDDEN`, `404 NOT_FOUND`                        | Not allowed; missing or someone else's         | Say it is not available                                      |
| `429 RATE_LIMITED`                                      | Too many attempts                              | Wait for the seconds in `Retry-After`                        |
| `503 DATABASE_UNAVAILABLE`, `503 SESSION_UNAVAILABLE`   | A temporary outage                             | Keep what was typed and retry with the same key              |

### Retry after a lost answer

If a booking request ends without an answer, the visit may or may not exist. Send exactly the same body with the same key. The API either books it now or returns the first result with `Idempotency-Replayed: true`. It never books twice. Keep the key with the unsent form until there is an answer, and make a new one when the person changes anything. Keys belong to one account and last 24 hours. Only booking accepts a key.

## Traces

Three scenarios were recorded from real requests to two API instances sharing one PostgreSQL database:

| File              | What it shows                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `scenario-a.json` | Two patients ask for one opening at the same moment. One visit, one refusal                          |
| `scenario-b.json` | The answer to a booking is lost, another instance replays it, and a changed request is refused       |
| `scenario-c.json` | An overlap is refused, an adjacent time and another clinician are accepted, and a bad move is undone |

They are in `tmp/phase1/latest/traces/`, which Git ignores. Record new ones, or read the ones from the last full verification:

```powershell
npm run traces:phase1
Get-Content tmp\phase1\latest\traces\scenario-a.json
```

The format is `harbour-health/booking-trace`, version 1, defined by the schema in [traces.mjs](../scripts/phase1/lib/traces.mjs). A recording is written only if it fits the schema, agrees with itself and matches the rows in the database. `manifest.json` lists the files with their checksums.

To replay one, copy a reviewed file into the site, check `format` and `version`, and draw `observed.requests` on a timeline from `sentAtMs` to `settledAtMs`. Those are milliseconds on the recording client's clock.

- **Recorded:** who asked for what, when each request left and settled, each HTTP result, and the visits and events stored at the end. All of it is under `observed`.
- **Explained, not recorded:** the sentences under `interpretation`.
- **Not recorded:** the order of locks or any other step inside the server, processing times, delivery of notifications, and all names, keys, tokens and real ids. Each file lists this under `notRecorded`. An animation of those steps is an illustration and should be labelled as one.
- **Do not generalise.** Either patient can win scenario A. The recorder held a lock until both requests were waiting, so its durations include that wait and are not a speed measurement. In scenario B a relay dropped the answer on purpose.

## Limits

- **No notifications are sent.** A worker records simulated deliveries in memory. An event can arrive twice, and a worker restart forgets what it has seen.
- **Broker outages** never affect a booking. With the default settings, an event stops retrying after about 75 seconds of failures and then waits for the manual step in the [runbook](runbook.md).
- **Redis outages** stop sign-in and every signed-in route with `503`. Public pages keep working, without rate limits.
- **Rate limits are shared behind the gateway.** Nginx does not forward the caller's address, so everyone counts together: 30 bookings, 30 sign-ins and 30 changes a minute. Raise `RATE_LIMIT_MAX_REQUESTS` in `.env` for a busy demonstration. The gateway also replaces a caller's `X-Request-Id`.
- **An edit without `version`** is protected only against edits happening at the same moment. Always send it.
- **Replacing weekly hours** has no version, so the last administrator to save wins. Confirmed visits outside the new hours are kept.
- **Not supported:** password reset, email verification, a sign-in for clinicians (the `doctor` role gets `403`), editing or removing a clinician or patient, reopening a visit, waiting lists, recurring visits.
- **Staff may complete a future visit.** The API does not check that its time has passed.
- `GET /api/stats` is public and shows how many visits exist in each state.
- This is a demonstration with fictional people. It is not reviewed for real health data.

## Recover

| Symptom                                     | Do this                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `up` does not become healthy                | `docker compose ps`, then `docker compose logs --tail=50 appointment-service`                          |
| "password authentication failed" in the log | `.env` was replaced while the old volume stayed. Restore that `.env`, or start over as described above |
| A port is taken                             | Change `API_PORT` or `GATEWAY_PORT` in `.env`                                                          |
| A signed-in call suddenly returns `401`     | The hour is over, or Redis lost its data. Sign in again                                                |
| An interrupted verification left something  | Its Docker project is named `harbour-p1-` and eight characters. `docker compose ls --all` shows it     |

## Checked

`npm run verify:phase1` runs everything on a separate disposable stack in about six minutes, and its last result is in `tmp/phase1/latest/summary.json`. [Verification](verification.md) explains the parts.

On 29 December 2026 the full command was run on this code with Node.js 22.19 and Docker 28.4:

| Tests                    | Passed | Failed | Skipped |
| ------------------------ | ------ | ------ | ------- |
| Appointment service      | 128    | 0      | 0       |
| Notification service     | 12     | 0      | 0       |
| Scripts and the verifier | 33     | 0      | 0       |
| PostgreSQL integration   | 35     | 0      | 0       |
| Live stack, over HTTP    | 27     | 0      | 0       |

- Two instances raced for one time in 20 rounds: 20 bookings, 20 `APPOINTMENT_CONFLICT`, and one stored visit and event each time.
- A lost answer was replayed by the other instance as the same visit. Eight simultaneous copies of one request made one visit.
- With the broker off, a booking succeeded, waited through an API restart and was delivered once the broker returned.
- All three production audits found nothing, and the three images had no fixable critical vulnerability.
- The PowerShell steps on this page were followed as written, including `down` and `up` again with the same data.

Not checked: GitHub Actions itself (the workflow changed but was not pushed), a Kubernetes deployment, and Linux or macOS as the computer that runs the verifier.

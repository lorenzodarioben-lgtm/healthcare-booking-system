# API Reference

This documents the runtime HTTP endpoints for the Healthcare Appointment Booking System.

Base URLs:
- **appointment-service** (backend): `http://localhost:30007` (NodePort 30007 -> container 3000)
- **notification-service**: `http://notification-service:4000` - **internal ClusterIP only**,
  not exposed via NodePort. Reach it from inside the cluster (e.g. `kubectl exec` or another
  pod), or view `kubectl logs deployment/notification-service`.
- **RabbitMQ management**: `http://localhost:31672` (NodePort for queue inspection; demo credentials are in `k8s/rabbitmq-secret.yaml`).
- **Prometheus**: `http://localhost:30090`
- **Grafana**: `http://localhost:30300`

All request/response bodies are JSON unless noted. `/metrics` returns plain text.

---

## appointment-service

### GET /health
Demo health endpoint. Queries the database and reports ConfigMap-injected values.

```
GET http://localhost:30007/health
```
```json
{
  "status": "OK",
  "message": "Appointment service is running",
  "appName": "Appointment Service",
  "environment": "development",
  "database": "connected",
  "dbHost": "postgres"
}
```
Returns HTTP 500 with `"database": "disconnected"` if PostgreSQL is unreachable.

### GET /live
Liveness probe. Confirms the Node.js process is alive; does **not** query the database.

```json
{ "status": "alive", "podName": "appointment-service-d4f698b9-dzz52", "uptimeSeconds": 20.7 }
```

### GET /ready
Readiness probe. Runs `SELECT 1` to confirm PostgreSQL connectivity before the pod receives traffic.

```json
{ "status": "ready", "database": "connected", "dbHost": "postgres", "podName": "appointment-service-d4f698b9-dzz52" }
```
Returns HTTP 503 with `"status": "not ready"` if the database is unreachable.

### GET /auth/status
Reports the demo authentication configuration, including Redis-backed session settings.
CRUD remains open unless `AUTH_REQUIRED_FOR_CRUD=true`.

```json
{
  "enabled": true,
  "authRequiredForCrud": false,
  "tokenType": "Bearer",
  "redisSessions": {
    "enabled": true,
    "redisBacked": true,
    "ttlSeconds": 1800,
    "keyPrefix": "healthcare:session"
  }
}
```

### POST /auth/login
Issues a short-lived demo admin bearer token for protected admin endpoints.

```json
{ "username": "replace-with-demo-admin-user", "password": "replace-with-demo-admin-password" }
```

Response:
```json
{ "token": "<jwt>", "tokenType": "Bearer", "expiresInSeconds": 3600 }
```

### POST /auth/session/login
Creates an opaque Redis-backed session ID for the demo admin user. The session is
stored in Redis with a TTL. If Redis is unavailable, this endpoint returns HTTP 503,
but normal appointment CRUD remains unaffected.

```json
{ "username": "replace-with-demo-admin-user", "password": "replace-with-demo-admin-password" }
```

Response:
```json
{
  "sessionId": "64-character-random-session-id",
  "tokenType": "Session",
  "expiresInSeconds": 1800,
  "session": {
    "username": "admin",
    "role": "admin",
    "createdAt": "2026-05-25T06:45:00.000Z",
    "expiresAt": "2026-05-25T07:15:00.000Z",
    "podName": "appointment-service-abc123"
  },
  "storage": {
    "type": "redis",
    "host": "redis",
    "port": 6379,
    "keyPrefix": "healthcare:session"
  }
}
```

### GET /auth/session/status
Reports whether a Redis-backed session is configured and whether the supplied
session ID is authenticated. Provide the session ID with `X-Session-Id` or
`Authorization: Session <sessionId>`.

```json
{
  "enabled": true,
  "redisBacked": true,
  "authenticated": true,
  "ttlSeconds": 1795,
  "session": {
    "username": "admin",
    "role": "admin"
  },
  "redis": {
    "enabled": true,
    "connected": true,
    "host": "redis",
    "port": 6379
  }
}
```

### POST /auth/session/logout
Deletes a Redis-backed session. Provide the session ID with `X-Session-Id`,
`Authorization: Session <sessionId>`, or a JSON body containing `sessionId`.

```json
{ "message": "Session logged out", "deleted": true }
```

### GET /auth/verify
Verifies a bearer token issued by `/auth/login`.

### GET /admin/system-summary
Protected admin endpoint. Requires `Authorization: Bearer <token>` and returns
runtime configuration summary without exposing secret values.

### GET /appointments
Returns all appointments, ordered by id.

```json
[
  { "id": 1, "patientName": "John Smith", "specialist": "Cardiologist", "date": "2026-04-15 10:00 AM", "status": "Booked", "notes": "" }
]
```

### GET /appointments/:id
Returns a single appointment. HTTP 400 for an invalid id, HTTP 404 if not found.

```
GET http://localhost:30007/appointments/1
```
```json
{ "id": 1, "patientName": "John Smith", "specialist": "Cardiologist", "date": "2026-04-15 10:00 AM", "status": "Booked", "notes": "" }
```

### POST /appointments
Creates an appointment. `status` defaults to `Booked` and `notes` to `""` if omitted.
Valid statuses: `Booked`, `Completed`, `Cancelled`.

```
POST http://localhost:30007/appointments
Content-Type: application/json
```
```json
{ "patientName": "Olivia Martin", "specialist": "General Practitioner", "date": "2026-06-01 09:00 AM", "status": "Booked", "notes": "First visit" }
```
Response: HTTP 201 with the created record. Validation errors return HTTP 400:
```json
{ "error": "Invalid appointment request", "details": ["patientName is required"] }
```
On success, the backend also dispatches a guarded, non-blocking confirmation to the
notification path. RabbitMQ is preferred when enabled; direct HTTP notification-service
dispatch remains the fail-open fallback. Notification failures are logged and never block
the response.

### PUT /appointments/:id
Updates an appointment (patientName, specialist, date, status, notes). Same validation as POST.
HTTP 404 if the id does not exist.

```json
{ "patientName": "Olivia Martin", "specialist": "General Practitioner", "date": "2026-06-01 09:00 AM", "status": "Completed", "notes": "Seen" }
```

### DELETE /appointments/:id
Deletes an appointment by id. HTTP 404 if not found.

```json
{ "message": "Appointment deleted successfully" }
```

### GET /patients
Returns all patient records, ordered by id.

```json
[
  { "id": 1, "fullName": "John Smith", "email": "john.smith@example.invalid", "phone": "+61 400 000 001", "dateOfBirth": "1988-02-14", "notes": "" }
]
```

### GET /patients/:id
Returns a single patient. HTTP 400 for an invalid id, HTTP 404 if not found.

### POST /patients
Creates a patient record. Required fields: `fullName`, `email`. Optional fields: `phone`, `dateOfBirth`, `notes`.

```json
{ "fullName": "Olivia Martin", "email": "olivia.martin@example.invalid", "phone": "+61 400 000 009", "dateOfBirth": "1992-07-21", "notes": "Prefers morning appointments" }
```

Response: HTTP 201 with the created record. Duplicate emails return HTTP 409.

### PUT /patients/:id
Updates a patient record. Same validation as POST. HTTP 404 if the id does not exist.

### DELETE /patients/:id
Deletes a patient record by id. HTTP 404 if not found.

```json
{ "message": "Patient deleted successfully" }
```

### GET /doctors
Returns all doctor records, ordered by id.

```json
[
  { "id": 1, "fullName": "Dr Emily Carter", "specialty": "Cardiologist", "location": "Melbourne Clinic", "availableDays": ["Monday", "Wednesday", "Friday"], "notes": "" }
]
```

### GET /doctors/:id
Returns a single doctor. HTTP 400 for an invalid id, HTTP 404 if not found.

### POST /doctors
Creates a doctor record. Required fields: `fullName`, `specialty`, `location`. Optional fields: `availableDays`, `notes`.

```json
{ "fullName": "Dr Amelia Nguyen", "specialty": "General Practitioner", "location": "Melbourne Clinic", "availableDays": ["Tuesday", "Thursday"], "notes": "Accepting new patients" }
```

Response: HTTP 201 with the created record.

### PUT /doctors/:id
Updates a doctor record. Same validation as POST. HTTP 404 if the id does not exist.

### DELETE /doctors/:id
Deletes a doctor record by id. HTTP 404 if not found.

```json
{ "message": "Doctor deleted successfully" }
```

### GET /specialists
Returns the demo specialist list. Redis is used as an optional cache when enabled; the
endpoint falls back to the static specialist list if Redis is unavailable. The response
includes an `X-Cache` header such as `MISS`, `HIT`, or `FALLBACK`.

```json
[
  { "id": 1, "name": "Dr Emily Carter", "specialty": "Cardiologist", "location": "Melbourne Clinic", "availableDays": ["Monday", "Wednesday", "Friday"] }
]
```

### GET /cache/status
Reports optional Redis cache status. Redis caches `/specialists` and is also used for
fail-open rate limiting. Redis is not required for appointment CRUD.

```
GET http://localhost:30007/cache/status
```
```json
{
  "enabled": true,
  "connected": true,
  "host": "redis",
  "port": 6379,
  "cacheKey": "healthcare:specialists",
  "ttlSeconds": 300,
  "cachedEndpoint": "/specialists",
  "lastSpecialistsCache": "hit",
  "lastCheckAt": "2026-05-24T16:20:20.574Z",
  "lastError": null
}
```

### GET /rate-limit/status
Reports Redis-backed rate limiting status. The limiter protects the HPA demo load endpoint
and mutating appointment routes. It is fail-open: if Redis is unavailable, the backend logs
the issue and allows the request rather than breaking CRUD.

Protected routes:
- `GET /load`
- `POST /appointments`
- `PUT /appointments/:id`
- `DELETE /appointments/:id`
- `POST /patients`
- `PUT /patients/:id`
- `DELETE /patients/:id`
- `POST /doctors`
- `PUT /doctors/:id`
- `DELETE /doctors/:id`

```
GET http://localhost:30007/rate-limit/status
```
```json
{
  "enabled": true,
  "failOpen": true,
  "windowSeconds": 60,
  "maxRequests": 30,
  "keyPrefix": "healthcare:rate-limit",
  "redisEnabled": true,
  "redisConnected": true,
  "redisHost": "redis",
  "redisPort": 6379,
  "protectedRoutes": [
    { "method": "GET", "path": "/load", "route": "load-demo" },
    { "method": "POST", "path": "/appointments", "route": "create-appointment" },
    { "method": "PUT", "path": "/appointments/:id", "route": "update-appointment" },
    { "method": "DELETE", "path": "/appointments/:id", "route": "delete-appointment" }
  ],
  "lastDecision": "allowed",
  "lastError": null
}
```

If a protected route exceeds the configured limit, it returns HTTP 429:
```json
{
  "error": "Too many requests",
  "message": "Rate limit exceeded for this endpoint. Please retry later.",
  "limit": 30,
  "windowSeconds": 60,
  "failOpen": true
}
```

### GET /stats
PostgreSQL-backed dashboard statistics.

```json
{
  "totalAppointments": 3,
  "uniqueSpecialists": 3,
  "bookedAppointments": 3,
  "cancelledAppointments": 0,
  "completedAppointments": 0,
  "databaseStatus": "connected",
  "podName": "appointment-service-d4f698b9-dzz52",
  "environment": "development",
  "appName": "Appointment Service"
}
```

### GET /metrics
Prometheus-style plain-text metrics. `Content-Type: text/plain; version=0.0.4`.
No external metrics library is used. A failed DB query is non-fatal and reports
`healthcare_database_connected 0`.

```
GET http://localhost:30007/metrics
```
```
# HELP healthcare_app_info Static information about the appointment service.
# TYPE healthcare_app_info gauge
healthcare_app_info{app_name="Appointment Service",environment="development",pod_name="appointment-service-d4f698b9-dzz52"} 1
# HELP healthcare_appointments_total Total number of appointments stored in PostgreSQL.
# TYPE healthcare_appointments_total gauge
healthcare_appointments_total 3
healthcare_appointments_booked 3
healthcare_appointments_completed 0
healthcare_appointments_cancelled 0
healthcare_unique_specialists_total 3
healthcare_database_connected 1
healthcare_process_uptime_seconds 20.72
```
Note: this Prometheus-compatible endpoint is now scraped by the local Prometheus Deployment
and visualised through the local Grafana Deployment. Production monitoring would still need
persistence, authentication hardening, alerting, and managed-cloud configuration.

### GET /queue/status
Reports RabbitMQ async notification queue status from the backend perspective.

```
GET http://localhost:30007/queue/status
```
```json
{
  "enabled": true,
  "connected": true,
  "failOpen": true,
  "managementUrl": "http://rabbitmq:15672",
  "queue": "appointment.notifications",
  "messagesReady": 0,
  "messagesUnacknowledged": 0,
  "consumers": 0,
  "lastPublish": "queued",
  "lastError": null,
  "fallbackUrl": "http://notification-service:4000"
}
```

RabbitMQ is fail-open: if queue publishing fails, appointment creation still succeeds and
the backend falls back to direct HTTP notification dispatch.

### GET /load
**Demo-only.** Generates bounded CPU work to demonstrate the Horizontal Pod Autoscaler.
It does **not** read or modify appointment data or touch PostgreSQL. Accepts an optional
`durationMs` query parameter (default 3000 ms, clamped to a max of 5000 ms). This endpoint
is protected by Redis-backed fail-open rate limiting.

```
GET http://localhost:30007/load?durationMs=1000
```
```json
{ "status": "completed", "message": "CPU load generated for HPA demonstration", "requestedDurationMs": 1000, "actualDurationMs": 1000, "iterations": 12345678, "podName": "appointment-service-d4f698b9-dzz52" }
```

---

## notification-service (internal ClusterIP, port 4000)

### GET /health
Health/probe endpoint; reports stored notification count, pod name, and RabbitMQ consumer summary.

```json
{ "status": "OK", "service": "notification-service", "notificationsStored": 1, "podName": "notification-service-5d6c4df6c-xdx98", "uptimeSeconds": 41.0, "rabbitmq": { "enabled": true, "connected": true, "queue": "appointment.notifications", "consumedCount": 1, "lastError": null } }
```

### POST /notifications
Records an appointment confirmation event (in-memory, simulated - no real email/SMS).
Kept as the fail-open direct HTTP fallback. In the main runtime, the backend publishes to RabbitMQ first and the notification-service consumes queue messages.

```
POST http://notification-service:4000/notifications
Content-Type: application/json
```
```json
{ "appointmentId": 5, "patientName": "Olivia Martin", "specialist": "General Practitioner", "date": "2026-06-01 09:00 AM", "status": "Booked", "message": "Appointment Booked for Olivia Martin" }
```
Response: HTTP 201 with the stored notification (adds `id`, `timestamp`, `podName`, and `source`).

### GET /notifications
Returns recorded notifications, most recent first.

```json
{
  "count": 1,
  "podName": "notification-service-5d6c4df6c-xdx98",
  "notifications": [
    { "id": 1, "appointmentId": 5, "patientName": "Olivia Martin", "specialist": "General Practitioner", "date": "2026-06-01 09:00 AM", "status": "Booked", "message": "Appointment Booked for Olivia Martin with General Practitioner on 2026-06-01 09:00 AM", "timestamp": "2026-05-24T15:03:27.332Z", "podName": "notification-service-5d6c4df6c-xdx98", "source": "rabbitmq" }
  ]
}
```

### GET /queue/status
Returns notification-service RabbitMQ consumer status.

```json
{
  "enabled": true,
  "connected": true,
  "managementUrl": "http://rabbitmq:15672",
  "queue": "appointment.notifications",
  "pollIntervalMs": 3000,
  "consumedCount": 1,
  "lastMessageAt": "2026-05-24T21:40:47.358Z",
  "lastPollAt": "2026-05-24T21:41:14.343Z",
  "lastError": null
}
```

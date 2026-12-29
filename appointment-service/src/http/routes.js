const express = require("express");
const { appointmentListQuerySchema, appointmentResponseSchema, appointmentUpdateSchema, auditEventResponseSchema, auditSearchQuerySchema, availabilitySlotSchema, availabilityWriteQuerySchema, doctorListQuerySchema, doctorOpeningsQuerySchema, doctorOpeningsResponseSchema, doctorRequestSchema, doctorResponseSchema, idParamsSchema, loginRequestSchema, loginResponseSchema, nextOpeningsQuerySchema, nextOpeningsResponseSchema, patientListQuerySchema, patientRequestSchema, patientResponseSchema, publicDoctorResponseSchema, registrationRequestSchema, schedulingRequestSchema, schedulingResponseSchema, sendValidated, statsResponseSchema, validationMiddleware } = require("./schemas");
const { optionalAuthentication, requireAuthentication, requireRole } = require("../application/auth-service");
const { AppError } = require("./errors");
const { idempotency } = require("../application/idempotency");

// Ninety-six quarter hours a day is the most a non-overlapping week could ever hold.
const MAX_WEEKLY_WINDOWS = 7 * 96;

function asyncRoute(handler) { return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next); }

function createRoutes({ appointmentService, audit, cache, directoryService, openingsService, authService, idempotencyStore, observability, rateLimit, config, database }) {
  const router = express.Router();
  const authenticated = config.auth?.enabled ? requireAuthentication(authService) : (req, res, next) => next();
  const recognised = optionalAuthentication(authService, Boolean(config.auth?.enabled));
  const idempotentBooking = idempotency(idempotencyStore, config.idempotency, "appointments.create");
  async function confirmDatabase() {
    try { await database.query("SELECT 1"); observability.databaseConnected.set(1); }
    catch { observability.databaseConnected.set(0); throw new AppError({ code: "DATABASE_UNAVAILABLE", message: "Database connectivity is temporarily unavailable", status: 503, expose: true }); }
  }
  function dependencyState(status) {
    if (!status?.enabled) return "disabled";
    return status.connected ? "connected" : "degraded";
  }
  async function healthStatus() {
    const redis = config.runtime.redis.status();
    const messaging = config.runtime.dispatcher.status();
    let outbox = null;
    try { outbox = await config.runtime.dispatcher.summary(); } catch { /* Deep health stays available when an optional diagnostic query fails. */ }
    return {
      status: "OK",
      appName: config.appName,
      environment: config.environment,
      database: "connected",
      redis: dependencyState(redis),
      messaging: dependencyState(messaging),
      outbox: { enabled: config.runtime.dispatcher.enabled, pending: outbox?.pending ?? null, failed: outbox?.failed ?? null }
    };
  }
  router.get("/live", (req, res) => res.json({ status: "alive", uptimeSeconds: process.uptime() }));
  router.get("/ready", asyncRoute(async (req, res) => { await confirmDatabase(); res.json({ status: "ready", checks: { database: "connected" } }); }));
  router.get("/health", asyncRoute(async (req, res) => { await confirmDatabase(); res.json(await healthStatus()); }));
  router.get("/metrics", asyncRoute(async (req, res) => { res.set("Content-Type", observability.contentType); res.send(await observability.metrics()); }));
  router.get("/auth/status", (req, res) => res.json(authService.status()));
  router.post("/auth/login", rateLimit.middleware("login"), validationMiddleware(loginRequestSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, loginResponseSchema, await authService.login(req.validated.body, { correlationId: req.correlationId }))));
  router.post("/auth/register", rateLimit.middleware("registration"), validationMiddleware(registrationRequestSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, loginResponseSchema, await authService.registerPatient(req.validated.body, { correlationId: req.correlationId }), 201)));
  router.get("/auth/verify", requireAuthentication(authService), (req, res) => res.json({ valid: true, subject: req.auth.sub, role: req.auth.role }));
  router.get("/auth/me", requireAuthentication(authService), asyncRoute(async (req, res) => {
    // The caller's own display name, so an interface can greet a returning patient.
    const patient = req.auth.patientId ? await directoryService.patients.get(req.auth.patientId).catch((error) => { if (error.code === "NOT_FOUND") return null; throw error; }) : null;
    res.json({ email: req.auth.sub, role: req.auth.role, patientId: req.auth.patientId || null, fullName: patient?.fullName ?? null });
  }));
  router.post("/auth/logout", requireAuthentication(authService), asyncRoute(async (req, res) => { await authService.logout((req.get("authorization") || "").replace(/^Bearer\s+/i, ""), { correlationId: req.correlationId }); res.status(204).end(); }));
  router.get("/cache/status", (req, res) => res.json(cache.status()));
  router.get("/rate-limit/status", (req, res) => res.json(rateLimit.status()));
  router.get("/appointments", authenticated, validationMiddleware(appointmentListQuerySchema, "query"), asyncRoute(async (req, res) => { const result = await appointmentService.list(req.validated.query, req.auth); res.set("X-Pagination", JSON.stringify(result.pagination)); return sendValidated(res, appointmentResponseSchema.array(), result.items); }));
  router.get("/appointments/:id", authenticated, validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => sendValidated(res, appointmentResponseSchema, await appointmentService.get(req.validated.params.id, req.auth))));
  router.post("/appointments", authenticated, rateLimit.middleware("appointment-write"), validationMiddleware(schedulingRequestSchema, "body"), idempotentBooking, asyncRoute(async (req, res) => {
    // Runs inside the booking transaction. Parsing here also means a visit that could not
    // be described to the caller is rolled back instead of being saved and then failing.
    const settle = req.idempotency ? (client, appointment) => req.idempotency.settleWithin(client, 201, schedulingResponseSchema.parse(appointment)) : null;
    return sendValidated(res, schedulingResponseSchema, await appointmentService.create(req.validated.body, req.auth, { correlationId: req.correlationId, settle }), 201);
  }));
  router.put("/appointments/:id", authenticated, rateLimit.middleware("appointment-change"), validationMiddleware(idParamsSchema, "params"), validationMiddleware(appointmentUpdateSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, schedulingResponseSchema, await appointmentService.update(req.validated.params.id, req.validated.body, req.auth, { correlationId: req.correlationId }))));
  router.delete("/appointments/:id", authenticated, rateLimit.middleware("appointment-change"), validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => { await appointmentService.remove(req.validated.params.id, req.auth, { correlationId: req.correlationId }); res.status(204).end(); }));
  router.get("/stats", asyncRoute(async (req, res) => sendValidated(res, statsResponseSchema, await appointmentService.summary())));
  // Authorization is enforced here at the API, independently of anything the admin UI
  // chooses to render. Only the columns named by auditEventResponseSchema are returned.
  router.get("/audit-events", requireAuthentication(authService), requireRole("admin"), validationMiddleware(auditSearchQuerySchema, "query"), asyncRoute(async (req, res) => {
    const { page, pageSize, ...filters } = req.validated.query;
    const result = await audit.search(filters, { page, pageSize });
    res.set("X-Pagination", JSON.stringify(result.pagination));
    return sendValidated(res, auditEventResponseSchema.array(), result.items);
  }));
  router.get("/patients", requireAuthentication(authService), requireRole("admin"), validationMiddleware(patientListQuerySchema, "query"), asyncRoute(async (req, res) => { const result = await directoryService.patients.list(req.validated.query); res.set("X-Pagination", JSON.stringify(result.pagination)); return sendValidated(res, patientResponseSchema.array(), result.items); }));
  router.get("/patients/:id", requireAuthentication(authService), requireRole("admin"), validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => sendValidated(res, patientResponseSchema, await directoryService.patients.get(req.validated.params.id))));
  router.post("/patients", requireAuthentication(authService), requireRole("admin"), validationMiddleware(patientRequestSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, patientResponseSchema, await directoryService.patients.create(req.validated.body, req.auth, { correlationId: req.correlationId }), 201)));
  router.get("/doctors", validationMiddleware(doctorListQuerySchema, "query"), asyncRoute(async (req, res) => { const key = `doctors:${await cache.generation("doctors")}:${JSON.stringify(req.validated.query)}`; const cached = await cache.remember(key, () => directoryService.doctors.list(req.validated.query)); res.set("X-Cache", cached.state); res.set("X-Pagination", JSON.stringify(cached.value.pagination)); return sendValidated(res, publicDoctorResponseSchema.array(), cached.value.items); }));
  router.get("/openings", validationMiddleware(nextOpeningsQuerySchema, "query"), asyncRoute(async (req, res) => sendValidated(res, nextOpeningsResponseSchema, await openingsService.next(req.validated.query))));
  router.get("/doctors/:id/openings", validationMiddleware(idParamsSchema, "params"), validationMiddleware(doctorOpeningsQuerySchema, "query"), recognised, asyncRoute(async (req, res) => sendValidated(res, doctorOpeningsResponseSchema, await openingsService.forDoctor(req.validated.params.id, req.validated.query, req.auth))));
  router.get("/doctors/:id", validationMiddleware(idParamsSchema, "params"), recognised, asyncRoute(async (req, res) => sendValidated(res, req.auth?.role === "admin" ? doctorResponseSchema : publicDoctorResponseSchema, await directoryService.doctors.get(req.validated.params.id))));
  router.get("/doctors/:id/availability", validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => res.json(await appointmentService.availability.listForDoctor(req.validated.params.id))));
  router.put("/doctors/:id/availability", requireAuthentication(authService), requireRole("admin"), validationMiddleware(idParamsSchema, "params"), validationMiddleware(availabilityWriteQuerySchema, "query"), validationMiddleware(availabilitySlotSchema.array().max(MAX_WEEKLY_WINDOWS), "body"), asyncRoute(async (req, res) => {
    const replaced = await appointmentService.availability.replaceForDoctor(req.validated.params.id, req.validated.body, req.auth, { correlationId: req.correlationId }, req.validated.query.timeZone);
    await cache.bump("doctors");
    res.json(replaced);
  }));
  router.post("/doctors", requireAuthentication(authService), requireRole("admin"), validationMiddleware(doctorRequestSchema, "body"), asyncRoute(async (req, res) => {
    const created = await directoryService.doctors.create(req.validated.body, req.auth, { correlationId: req.correlationId });
    await cache.bump("doctors");
    return sendValidated(res, doctorResponseSchema, created, 201);
  }));
  router.get("/specialists", asyncRoute(async (req, res) => res.json((await directoryService.doctors.list({ pageSize: 100, sort: "nameAsc" })).items.map((doctor) => ({ name: doctor.fullName, specialty: doctor.specialty, location: doctor.location, availableDays: doctor.availableDays })) )));
  return router;
}

module.exports = { createRoutes };

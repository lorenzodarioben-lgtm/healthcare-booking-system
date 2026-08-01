const express = require("express");
const { appointmentListQuerySchema, appointmentRequestSchema, appointmentResponseSchema, auditEventResponseSchema, auditSearchQuerySchema, availabilitySlotSchema, doctorListQuerySchema, doctorRequestSchema, doctorResponseSchema, idParamsSchema, loginRequestSchema, loginResponseSchema, patientListQuerySchema, patientRequestSchema, patientResponseSchema, registrationRequestSchema, schedulingRequestSchema, schedulingResponseSchema, sendValidated, statsResponseSchema, validationMiddleware } = require("./schemas");
const { requireAuthentication, requireRole } = require("../application/auth-service");
const { AppError } = require("./errors");
const { idempotency } = require("../application/idempotency");
const { ROUTES } = require("./route-contract");

function asyncRoute(handler) { return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next); }

function createRoutes({ appointmentService, audit, cache, directoryService, authService, idempotencyStore, observability, rateLimit, config, database }) {
  const router = express.Router();
  const authenticated = config.auth?.enabled ? requireAuthentication(authService) : (req, res, next) => next();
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
  router.get(ROUTES.live.path, (req, res) => res.json({ status: "alive", uptimeSeconds: process.uptime() }));
  router.get(ROUTES.ready.path, asyncRoute(async (req, res) => { await confirmDatabase(); res.json({ status: "ready", checks: { database: "connected" } }); }));
  router.get(ROUTES.health.path, asyncRoute(async (req, res) => { await confirmDatabase(); res.json(await healthStatus()); }));
  router.get(ROUTES.metrics.path, asyncRoute(async (req, res) => { res.set("Content-Type", observability.contentType); res.send(await observability.metrics()); }));
  router.get(ROUTES.authStatus.path, (req, res) => res.json(authService.status()));
  router.post(ROUTES.authLogin.path, rateLimit.middleware("login"), validationMiddleware(loginRequestSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, loginResponseSchema, await authService.login(req.validated.body, { correlationId: req.correlationId }))));
  router.post(ROUTES.authRegister.path, rateLimit.middleware("registration"), validationMiddleware(registrationRequestSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, loginResponseSchema, await authService.registerPatient(req.validated.body, { correlationId: req.correlationId }), 201)));
  router.get(ROUTES.authVerify.path, requireAuthentication(authService), (req, res) => res.json({ valid: true, subject: req.auth.sub, role: req.auth.role }));
  router.get(ROUTES.authMe.path, requireAuthentication(authService), (req, res) => res.json({ email: req.auth.sub, role: req.auth.role, patientId: req.auth.patientId || null }));
  router.post(ROUTES.authLogout.path, requireAuthentication(authService), asyncRoute(async (req, res) => { await authService.logout((req.get("authorization") || "").replace(/^Bearer\s+/i, ""), { correlationId: req.correlationId }); res.status(204).end(); }));
  router.get(ROUTES.cacheStatus.path, (req, res) => res.json(cache.status()));
  router.get(ROUTES.rateLimitStatus.path, (req, res) => res.json(rateLimit.status()));
  router.get(ROUTES.appointments.path, authenticated, validationMiddleware(appointmentListQuerySchema, "query"), asyncRoute(async (req, res) => { const result = await appointmentService.list(req.validated.query, req.auth); res.set("X-Pagination", JSON.stringify(result.pagination)); return sendValidated(res, appointmentResponseSchema.array(), result.items); }));
  router.get(ROUTES.appointmentById.path, authenticated, validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => sendValidated(res, appointmentResponseSchema, await appointmentService.get(req.validated.params.id, req.auth))));
  router.post(ROUTES.createAppointment.path, authenticated, rateLimit.middleware("appointment-write"), validationMiddleware(schedulingRequestSchema, "body"), idempotentBooking, asyncRoute(async (req, res) => sendValidated(res, schedulingResponseSchema, await appointmentService.create(req.validated.body, req.auth, { correlationId: req.correlationId }), 201)));
  router.put(ROUTES.updateAppointment.path, authenticated, validationMiddleware(idParamsSchema, "params"), validationMiddleware(schedulingRequestSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, schedulingResponseSchema, await appointmentService.update(req.validated.params.id, req.validated.body, req.auth, { correlationId: req.correlationId }))));
  router.delete(ROUTES.deleteAppointment.path, authenticated, validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => { await appointmentService.remove(req.validated.params.id, req.auth, { correlationId: req.correlationId }); res.status(204).end(); }));
  router.get(ROUTES.stats.path, asyncRoute(async (req, res) => sendValidated(res, statsResponseSchema, await appointmentService.summary())));
  // Authorization is enforced here at the API, independently of anything the admin UI
  // chooses to render. Only the columns named by auditEventResponseSchema are returned.
  router.get(ROUTES.auditEvents.path, requireAuthentication(authService), requireRole("admin"), validationMiddleware(auditSearchQuerySchema, "query"), asyncRoute(async (req, res) => {
    const { page, pageSize, ...filters } = req.validated.query;
    const result = await audit.search(filters, { page, pageSize });
    res.set("X-Pagination", JSON.stringify(result.pagination));
    return sendValidated(res, auditEventResponseSchema.array(), result.items);
  }));
  router.get(ROUTES.patients.path, requireAuthentication(authService), requireRole("admin"), validationMiddleware(patientListQuerySchema, "query"), asyncRoute(async (req, res) => { const result = await directoryService.patients.list(req.validated.query); res.set("X-Pagination", JSON.stringify(result.pagination)); return sendValidated(res, patientResponseSchema.array(), result.items); }));
  router.get(ROUTES.patientById.path, requireAuthentication(authService), requireRole("admin"), validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => sendValidated(res, patientResponseSchema, await directoryService.patients.get(req.validated.params.id))));
  router.post(ROUTES.createPatient.path, requireAuthentication(authService), requireRole("admin"), validationMiddleware(patientRequestSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, patientResponseSchema, await directoryService.patients.create(req.validated.body, req.auth, { correlationId: req.correlationId }), 201)));
  router.get(ROUTES.doctors.path, validationMiddleware(doctorListQuerySchema, "query"), asyncRoute(async (req, res) => { const key = `doctors:${JSON.stringify(req.validated.query)}`; const cached = await cache.remember(key, () => directoryService.doctors.list(req.validated.query)); res.set("X-Cache", cached.state); res.set("X-Pagination", JSON.stringify(cached.value.pagination)); return sendValidated(res, doctorResponseSchema.array(), cached.value.items); }));
  router.get(ROUTES.doctorById.path, validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => sendValidated(res, doctorResponseSchema, await directoryService.doctors.get(req.validated.params.id))));
  router.get(ROUTES.doctorAvailability.path, validationMiddleware(idParamsSchema, "params"), asyncRoute(async (req, res) => res.json(await appointmentService.availability.listForDoctor(req.validated.params.id))));
  router.put(ROUTES.replaceDoctorAvailability.path, requireAuthentication(authService), requireRole("admin"), validationMiddleware(idParamsSchema, "params"), validationMiddleware(availabilitySlotSchema.array(), "body"), asyncRoute(async (req, res) => res.json(await appointmentService.availability.replaceForDoctor(req.validated.params.id, req.validated.body, req.auth, { correlationId: req.correlationId }))));
  router.post(ROUTES.createDoctor.path, requireAuthentication(authService), requireRole("admin"), validationMiddleware(doctorRequestSchema, "body"), asyncRoute(async (req, res) => sendValidated(res, doctorResponseSchema, await directoryService.doctors.create(req.validated.body, req.auth, { correlationId: req.correlationId }), 201)));
  router.get(ROUTES.specialists.path, asyncRoute(async (req, res) => res.json((await directoryService.doctors.list({ pageSize: 100, sort: "nameAsc" })).items.map((doctor) => ({ name: doctor.fullName, specialty: doctor.specialty, location: doctor.location, availableDays: doctor.availableDays })) )));
  return router;
}

module.exports = { createRoutes };

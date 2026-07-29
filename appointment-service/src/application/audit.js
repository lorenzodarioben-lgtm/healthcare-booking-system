// Fixed vocabulary. An action outside this set is a programming mistake and is
// recorded as "unknown" rather than letting caller-supplied text reach the table or
// the logs.
const ACTIONS = Object.freeze({
  loginSucceeded: "auth.login.succeeded",
  loginFailed: "auth.login.failed",
  registered: "auth.register.succeeded",
  sessionRevoked: "auth.session.revoked",
  authorizationDenied: "authorization.denied",
  appointmentCreated: "appointment.created",
  appointmentUpdated: "appointment.updated",
  appointmentCancelled: "appointment.cancelled",
  appointmentDeleted: "appointment.deleted",
  availabilityReplaced: "availability.replaced",
  clinicianCreated: "clinician.created",
  patientRecordCreated: "patient.record.created"
});

const TARGET_TYPES = Object.freeze({ account: "account", session: "session", appointment: "appointment", clinician: "clinician", patient: "patient", route: "route" });

const KNOWN_ACTIONS = new Set(Object.values(ACTIONS));
const RESULTS = new Set(["success", "failure", "denied"]);
const ROLES = new Set(["patient", "doctor", "admin", "anonymous"]);

const LIMITS = { actor: 320, targetType: 64, targetId: 64, correlationId: 128 };

function bounded(value, limit) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text.slice(0, limit) : null;
}

// Normalises every field before it is stored or logged. Nothing here accepts a
// password, token, header, or request body: the recorder simply has no field for
// them, so one cannot be captured by accident.
function auditEvent({ action, result, actor, actorRole, targetType, targetId, correlationId }) {
  return {
    action: KNOWN_ACTIONS.has(action) ? action : "unknown",
    result: RESULTS.has(result) ? result : "failure",
    actor: bounded(actor, LIMITS.actor),
    actorRole: ROLES.has(actorRole) ? actorRole : "anonymous",
    targetType: bounded(targetType, LIMITS.targetType),
    targetId: bounded(targetId, LIMITS.targetId),
    correlationId: bounded(correlationId, LIMITS.correlationId)
  };
}

function actorFrom(auth) {
  return { actor: auth?.sub || null, actorRole: ROLES.has(auth?.role) ? auth.role : "anonymous" };
}

// Recording must never change the outcome of the action being recorded, so a store
// failure is logged and swallowed rather than surfaced to the caller.
function createAuditRecorder(store, logger = null, metrics = null) {
  return {
    actions: ACTIONS,
    targetTypes: TARGET_TYPES,
    // Filters and the page window are validated at the HTTP boundary; the store only
    // ever sees normalised values and returns a fixed set of columns.
    async search(filters, page) {
      if (!store.search) return { items: [], pagination: { ...page, total: 0, totalPages: 1 } };
      return store.search(filters, page);
    },
    async record(details) {
      const event = auditEvent(details);
      try {
        await store.append(event);
      } catch {
        if (logger) logger.warn({ event: "audit_write_failed", action: event.action }, "Security audit event could not be stored");
      }
      if (logger) logger.info({ event: "security_audit", ...event }, "Security audit event");
      // Action and result only: actor and target must never become metric labels.
      if (metrics) metrics.inc({ action: event.action, result: event.result });
      return event;
    }
  };
}

module.exports = { ACTIONS, TARGET_TYPES, actorFrom, auditEvent, createAuditRecorder };

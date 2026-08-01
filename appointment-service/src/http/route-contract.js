const ROUTES = Object.freeze({
  live: { method: "GET", path: "/live" },
  ready: { method: "GET", path: "/ready" },
  health: { method: "GET", path: "/health" },
  metrics: { method: "GET", path: "/metrics" },
  authStatus: { method: "GET", path: "/auth/status" },
  authLogin: { method: "POST", path: "/auth/login" },
  authRegister: { method: "POST", path: "/auth/register" },
  authVerify: { method: "GET", path: "/auth/verify" },
  authMe: { method: "GET", path: "/auth/me" },
  authLogout: { method: "POST", path: "/auth/logout" },
  cacheStatus: { method: "GET", path: "/cache/status" },
  rateLimitStatus: { method: "GET", path: "/rate-limit/status" },
  appointments: { method: "GET", path: "/appointments" },
  appointmentById: { method: "GET", path: "/appointments/:id" },
  createAppointment: { method: "POST", path: "/appointments" },
  updateAppointment: { method: "PUT", path: "/appointments/:id" },
  deleteAppointment: { method: "DELETE", path: "/appointments/:id" },
  stats: { method: "GET", path: "/stats" },
  auditEvents: { method: "GET", path: "/audit-events" },
  patients: { method: "GET", path: "/patients" },
  patientById: { method: "GET", path: "/patients/:id" },
  createPatient: { method: "POST", path: "/patients" },
  doctors: { method: "GET", path: "/doctors" },
  doctorById: { method: "GET", path: "/doctors/:id" },
  doctorAvailability: { method: "GET", path: "/doctors/:id/availability" },
  replaceDoctorAvailability: { method: "PUT", path: "/doctors/:id/availability" },
  createDoctor: { method: "POST", path: "/doctors" },
  specialists: { method: "GET", path: "/specialists" }
});

const ROUTE_MANIFEST = Object.freeze(Object.values(ROUTES));

// These endpoints are intentionally operational or diagnostic. They may be described for
// operators, but are not required to appear in the public OpenAPI contract.
const OPERATIONAL_OPERATION_ALLOWLIST = Object.freeze([
  "GET /live",
  "GET /ready",
  "GET /health",
  "GET /metrics",
  "GET /auth/status",
  "GET /cache/status",
  "GET /rate-limit/status",
  "GET /stats"
]);

module.exports = { OPERATIONAL_OPERATION_ALLOWLIST, ROUTE_MANIFEST, ROUTES };

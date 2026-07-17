const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { AppError } = require("../http/errors");

function createAuthService(config = { enabled: false }, repositories = {}) {
  function disabled() { throw new AppError({ code: "AUTH_DISABLED", message: "Authentication is not configured", status: 503 }); }
  return {
    status: () => ({ enabled: Boolean(config.enabled), tokenType: "Bearer", provider: config.enabled ? "local-demo" : null }),
    issue(user) {
      const token = jwt.sign({ sub: user.email, role: user.role, patientId: user.patientId || undefined }, config.jwtSecret, { algorithm: "HS256", expiresIn: config.jwtTtl, issuer: "healthcare-booking-api", audience: "healthcare-booking-web" });
      return { token, tokenType: "Bearer", expiresIn: config.jwtTtl, user: { email: user.email, role: user.role } };
    },
    async login({ email, password }) {
      if (!config.enabled) disabled();
      const normalisedEmail = email.toLowerCase();
      const user = repositories.users && await repositories.users.findByEmail(normalisedEmail);
      const fallback = config.demoAdminEmail && config.demoAdminPasswordHash && normalisedEmail === config.demoAdminEmail.toLowerCase()
        ? { email: config.demoAdminEmail, passwordHash: config.demoAdminPasswordHash, role: "admin", patientId: null }
        : null;
      const account = user || fallback;
      if (!account || !(await bcrypt.compare(password, account.passwordHash))) throw new AppError({ code: "INVALID_CREDENTIALS", message: "Email or password is incorrect", status: 401 });
      return this.issue(account);
    },
    async registerPatient({ fullName, email, password, phone = "", dateOfBirth = "" }) {
      if (!config.enabled) disabled();
      if (!repositories.users || !repositories.patients) throw new AppError({ code: "ACCOUNT_STORE_UNAVAILABLE", message: "Account storage is not configured", status: 503 });
      const normalisedEmail = email.toLowerCase();
      if (await repositories.users.findByEmail(normalisedEmail)) throw new AppError({ code: "CONFLICT", message: "An account already exists for that email", status: 409 });
      const patient = await repositories.patients.create({ fullName, email: normalisedEmail, phone, dateOfBirth, notes: "" });
      const user = await repositories.users.create({ email: normalisedEmail, passwordHash: await bcrypt.hash(password, 12), role: "patient", patientId: patient.id });
      return this.issue(user);
    },
    verify(token) {
      if (!config.enabled) disabled();
      try { return jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"], issuer: "healthcare-booking-api", audience: "healthcare-booking-web" }); }
      catch { throw new AppError({ code: "UNAUTHORIZED", message: "A valid access token is required", status: 401 }); }
    }
  };
}

function requireAuthentication(authService) {
  return (req, res, next) => {
    const match = (req.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
    try { req.auth = authService.verify(match?.[1]); return next(); } catch (error) { return next(error); }
  };
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) return next(new AppError({ code: "FORBIDDEN", message: "You do not have permission for this action", status: 403 }));
    return next();
  };
}

module.exports = { createAuthService, requireAuthentication, requireRole };

const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { AppError } = require("../http/errors");

function createAuthService(config = { enabled: false }, repositories = {}, sessionStore = { create: async () => {}, isActive: async () => true, revoke: async () => {}, status: () => ({ enabled: false }) }, audit = { actions: {}, record: async () => {} }) {
  function disabled() { throw new AppError({ code: "AUTH_DISABLED", message: "Authentication is not configured", status: 503 }); }
  return {
    status: () => ({ enabled: Boolean(config.enabled), tokenType: "Bearer", provider: config.enabled ? "local" : null, sessions: sessionStore.status() }),
    async issue(user) {
      const sessionId = crypto.randomUUID();
      await sessionStore.create(sessionId, { sub: user.email, role: user.role });
      const token = jwt.sign({ sub: user.email, role: user.role, patientId: user.patientId || undefined, sid: sessionId }, config.jwtSecret, { algorithm: "HS256", expiresIn: config.jwtTtl, issuer: "healthcare-booking-api", audience: "healthcare-booking-web" });
      return { token, tokenType: "Bearer", expiresIn: config.jwtTtl, user: { email: user.email, role: user.role } };
    },
    async login({ email, password }, context = {}) {
      if (!config.enabled) disabled();
      const normalisedEmail = email.toLowerCase();
      const user = repositories.users && await repositories.users.findByEmail(normalisedEmail);
      // The attempted address is recorded so repeated failures against one account are
      // visible. The submitted password is never read into the audit path.
      if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
        await audit.record({ action: audit.actions.loginFailed, result: "failure", actor: normalisedEmail, actorRole: "anonymous", targetType: "account", correlationId: context.correlationId });
        throw new AppError({ code: "INVALID_CREDENTIALS", message: "Email or password is incorrect", status: 401 });
      }
      await audit.record({ action: audit.actions.loginSucceeded, result: "success", actor: normalisedEmail, actorRole: user.role, targetType: "account", targetId: String(user.id), correlationId: context.correlationId });
      return this.issue(user);
    },
    async registerPatient({ fullName, email, password, phone = "", dateOfBirth = "" }, context = {}) {
      if (!config.enabled) disabled();
      if (!repositories.users || !repositories.patients) throw new AppError({ code: "ACCOUNT_STORE_UNAVAILABLE", message: "Account storage is not configured", status: 503 });
      const normalisedEmail = email.toLowerCase();
      const passwordHash = await bcrypt.hash(password, 12);
      let user;
      if (repositories.accounts?.registerPatient) {
        // The Postgres implementation checks the normalised email and creates the
        // patient + user in one transaction, closing the check-then-create race.
        user = await repositories.accounts.registerPatient({ fullName, email: normalisedEmail, phone, dateOfBirth, passwordHash });
      } else {
        if (await repositories.users.findByEmail(normalisedEmail)) throw new AppError({ code: "CONFLICT", message: "An account already exists for that email", status: 409 });
        const patient = await repositories.patients.create({ fullName, email: normalisedEmail, phone, dateOfBirth, notes: "" });
        user = await repositories.users.create({ email: normalisedEmail, passwordHash, role: "patient", patientId: patient.id });
      }
      await audit.record({ action: audit.actions.registered, result: "success", actor: normalisedEmail, actorRole: "patient", targetType: "account", targetId: String(user.id), correlationId: context.correlationId });
      return this.issue(user);
    },
    async verify(token) {
      if (!config.enabled) disabled();
      let claims;
      try { claims = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"], issuer: "healthcare-booking-api", audience: "healthcare-booking-web" }); }
      catch { throw new AppError({ code: "UNAUTHORIZED", message: "A valid access token is required", status: 401 }); }
      if (!(await sessionStore.isActive(claims.sid))) throw new AppError({ code: "UNAUTHORIZED", message: "A valid access token is required", status: 401 });
      return claims;
    },
    async logout(token, context = {}) {
      const claims = await this.verify(token);
      await sessionStore.revoke(claims.sid);
      // The session id identifies the revoked session; the token itself is never recorded.
      await audit.record({ action: audit.actions.sessionRevoked, result: "success", actor: claims.sub, actorRole: claims.role, targetType: "session", targetId: claims.sid, correlationId: context.correlationId });
    }
  };
}

function requireAuthentication(authService) {
  return (req, res, next) => {
    const match = (req.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
    Promise.resolve(authService.verify(match?.[1])).then((claims) => { req.auth = claims; next(); }).catch(next);
  };
}

// For public routes that can say a little more to someone who is signed in. A missing
// token is anonymous; a token that is present must still be valid.
function optionalAuthentication(authService, enabled = true) {
  const required = requireAuthentication(authService);
  return (req, res, next) => (enabled && req.get("authorization") ? required(req, res, next) : next());
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) return next(new AppError({ code: "FORBIDDEN", message: "You do not have permission for this action", status: 403 }));
    return next();
  };
}

module.exports = { createAuthService, optionalAuthentication, requireAuthentication, requireRole };

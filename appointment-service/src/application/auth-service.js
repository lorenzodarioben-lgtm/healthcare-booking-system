const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { AppError } = require("../http/errors");

function createAuthService(config = { enabled: false }) {
  function disabled() { throw new AppError({ code: "AUTH_DISABLED", message: "Authentication is not configured", status: 503 }); }
  return {
    status: () => ({ enabled: Boolean(config.enabled), tokenType: "Bearer", provider: config.enabled ? "local-demo" : null }),
    async login({ email, password }) {
      if (!config.enabled) disabled();
      const matchingEmail = email.toLowerCase() === config.demoAdminEmail.toLowerCase();
      const matchingPassword = matchingEmail && await bcrypt.compare(password, config.demoAdminPasswordHash);
      if (!matchingPassword) throw new AppError({ code: "INVALID_CREDENTIALS", message: "Email or password is incorrect", status: 401 });
      const token = jwt.sign({ sub: config.demoAdminEmail, role: "admin" }, config.jwtSecret, { algorithm: "HS256", expiresIn: config.jwtTtl, issuer: "healthcare-booking-api", audience: "healthcare-booking-web" });
      return { token, tokenType: "Bearer", expiresIn: config.jwtTtl, user: { email: config.demoAdminEmail, role: "admin" } };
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

module.exports = { createAuthService, requireAuthentication };

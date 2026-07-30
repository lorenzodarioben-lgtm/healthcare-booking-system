// Browser-facing policy belongs at the API boundary as well as the reverse
// proxy. This keeps a direct container port from quietly losing important
// protections during local debugging or an infrastructure migration.
function securityHeaders() {
  return (req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-site",
      "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY"
    });
    next();
  };
}

module.exports = { securityHeaders };

const crypto = require("crypto");
const { AppError } = require("../http/errors");

// Bounded and deliberately narrow: the value is only ever used as a stored key,
// never as a path, identifier, metric label, or SQL fragment.
const KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

function fingerprintOf(payload) {
  return crypto.createHash("sha256").update(JSON.stringify(canonical(payload ?? null))).digest("hex");
}

// The account identity is hashed so this operational table never stores an email.
// Requests without an authenticated actor share one scope; production configuration
// always requires authentication, so that path is development and test only.
function scopeFor(auth) {
  return auth?.sub ? `account:${crypto.createHash("sha256").update(String(auth.sub)).digest("hex")}` : "unauthenticated";
}

function idempotency(store, config = { enabled: false, ttlSeconds: 86400 }, operation = "operation") {
  return async (req, res, next) => {
    const supplied = req.get("idempotency-key");
    if (!config.enabled || supplied === undefined) return next();
    const key = supplied.trim();
    if (!KEY_PATTERN.test(key)) return next(new AppError({ code: "IDEMPOTENCY_KEY_INVALID", message: "Idempotency-Key must be 8 to 128 characters using letters, digits, and the characters _ . : -", status: 400 }));

    const reference = { scope: scopeFor(req.auth), operation, key };
    const fingerprint = fingerprintOf(req.validated?.body ?? req.body);
    let reservation;
    try {
      reservation = await store.reserve({ ...reference, fingerprint, ttlSeconds: config.ttlSeconds });
    } catch (error) {
      return next(error);
    }

    if (reservation.state === "mismatch") return next(new AppError({ code: "IDEMPOTENCY_KEY_REUSED", message: "This Idempotency-Key was already used with a different request", status: 409 }));
    if (reservation.state === "in_progress") return next(new AppError({ code: "IDEMPOTENCY_REQUEST_IN_PROGRESS", message: "A request with this Idempotency-Key is still being processed", status: 409 }));
    if (reservation.state === "completed") {
      res.set("Idempotency-Replayed", "true");
      return res.status(reservation.status).json(reservation.body);
    }

    // A booking stores its replayable outcome inside its own transaction through this
    // hook. There is then no moment at which the visit exists but the key cannot say so,
    // whatever happens to this process or connection afterwards.
    const held = { ...reference, token: reservation.token };
    let settled = false;
    req.idempotency = {
      async settleWithin(client, status, body) {
        if (!(await store.complete(held, status, body, client))) throw new AppError({ code: "IDEMPOTENCY_REQUEST_IN_PROGRESS", message: "A request with this Idempotency-Key is still being processed", status: 409 });
        settled = true;
      }
    };

    // Only a successful outcome is replayable. Validation conflicts, authorization
    // failures, and unexpected errors release the key so the caller may retry. Release
    // never touches a stored outcome, so an error raised while the commit was being
    // acknowledged still leaves a committed booking replayable.
    const sendJson = res.json.bind(res);
    res.json = (body) => {
      const status = res.statusCode;
      const succeeded = status >= 200 && status < 300;
      const settle = async () => {
        if (!succeeded) return store.release(held);
        if (!settled) return store.complete(held, status, body);
        return null;
      };
      settle().catch(() => req.log?.warn?.({ event: "idempotency_settle_failed" }, "Idempotency key could not be settled; its lease will expire")).then(() => sendJson(body));
      return res;
    };
    return next();
  };
}

module.exports = { fingerprintOf, idempotency, scopeFor, KEY_PATTERN };

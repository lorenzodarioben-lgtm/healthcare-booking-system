const { createClient } = require("redis");
const { AppError } = require("../http/errors");

// Requests wait this long for Redis at most. Every caller has a documented answer for an
// unavailable Redis, and none of them is to keep the request open until it returns.
const CONNECT_WAIT_MS = 1000;
const OPERATION_TIMEOUT_MS = 1500;

// Driver error messages can include hostnames, ports, or auth details, so status
// endpoints only ever expose a bounded diagnostic token.
function stateOf(error) {
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH/.test(error?.code || error?.message || "")) return "unreachable";
  if (/WRONGPASS|NOAUTH|NOPERM|AUTH/i.test(error?.message || "")) return "rejected_credentials";
  return "unavailable";
}

function within(promise, milliseconds) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("Redis did not answer in time"), { code: "ETIMEDOUT" })), milliseconds); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

function createRedisGateway(config = { enabled: false }, clientFactory = createClient) {
  let client = null; let connecting = null; let lastError = config.enabled ? null : "disabled";
  const ready = () => Boolean(client && (client.isReady ?? client.isOpen));

  async function connection() {
    if (!client) {
      // Without the offline queue a command fails at once while disconnected instead of
      // being held until Redis comes back. The client keeps reconnecting on its own.
      client = clientFactory({ url: config.url, disableOfflineQueue: true, socket: { connectTimeout: 2000, reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, 3000) } });
      client.on?.("error", (error) => { lastError = stateOf(error); });
    }
    if (!client.isOpen && !connecting) {
      const attempt = client.connect().finally(() => { if (connecting === attempt) connecting = null; });
      connecting = attempt;
      // Only the first caller waits, and briefly; later callers fail fast until ready.
      await within(attempt, CONNECT_WAIT_MS);
    }
    if (client.isReady === false) throw Object.assign(new Error("Redis is not connected"), { code: "ECONNREFUSED" });
    return client;
  }

  async function use(operation) {
    if (!config.enabled) return null;
    try {
      const active = await connection();
      const result = await within(operation(active), OPERATION_TIMEOUT_MS);
      lastError = null;
      return result;
    } catch (error) {
      connecting?.catch(() => {});
      lastError = stateOf(error);
      throw error;
    }
  }

  return {
    status: () => ({ enabled: Boolean(config.enabled), connected: ready(), lastError }),
    ping: () => use((active) => active.ping()),
    get: (key) => use((active) => active.get(key)),
    set: (key, value, ttlSeconds) => use((active) => active.set(key, value, { EX: ttlSeconds })),
    remove: (key) => use((active) => active.del(key)),
    increment: (key, ttlSeconds) => use(async (active) => {
      const count = await active.incr(key);
      // A counter left without an expiry, because a process stopped between these two
      // commands, would otherwise block its caller for good.
      if (count === 1 || (typeof active.ttl === "function" && (await active.ttl(key)) < 0)) await active.expire(key, ttlSeconds);
      return count;
    }),
    async close() {
      const active = client;
      client = null;
      if (!active) return;
      if (active.isReady) await within(active.quit(), OPERATION_TIMEOUT_MS).catch(() => active.disconnect?.()?.catch?.(() => {}));
      else await active.disconnect?.()?.catch?.(() => {});
    }
  };
}

function createCache(gateway, { prefix = "healthcare:cache", ttlSeconds = 300 } = {}) {
  return {
    status: () => gateway.status(),
    // A write moves readers to a new generation, so a new clinician appears at once
    // instead of after the cache expires. The counter outlives every entry under it.
    async generation(name) { try { return (await gateway.get(`${prefix}:${name}:generation`)) || "0"; } catch { return "0"; } },
    async bump(name) { try { await gateway.increment(`${prefix}:${name}:generation`, 86400); } catch { /* Entries still expire on their own. */ } },
    async remember(key, producer) {
      let cached = null;
      try { cached = JSON.parse(await gateway.get(`${prefix}:${key}`)); }
      catch { return { value: await producer(), state: "BYPASS" }; }
      if (cached) return { value: cached, state: "HIT" };
      const value = await producer();
      try { await gateway.set(`${prefix}:${key}`, JSON.stringify(value), ttlSeconds); return { value, state: "MISS" }; }
      catch { return { value, state: "BYPASS" }; }
    }
  };
}

function createSessionStore(gateway, { prefix = "healthcare:session", sessionTtlSeconds = 3600, ttlSeconds = sessionTtlSeconds } = {}) {
  const enabled = () => gateway.status().enabled;
  const unavailable = (message) => new AppError({ code: "SESSION_UNAVAILABLE", message, status: 503, expose: true });
  return {
    status: () => ({ ...gateway.status(), ttlSeconds }),
    async create(id, claims) { if (!enabled()) return; try { await gateway.set(`${prefix}:${id}`, JSON.stringify(claims), ttlSeconds); } catch { throw unavailable("Sign-in is temporarily unavailable"); } },
    async isActive(id) { if (!enabled()) return true; try { return Boolean(await gateway.get(`${prefix}:${id}`)); } catch { throw unavailable("Session validation is temporarily unavailable"); } },
    async revoke(id) { if (!enabled()) return; try { await gateway.remove(`${prefix}:${id}`); } catch { throw unavailable("Sign-out is temporarily unavailable"); } }
  };
}

function createRateLimiter(gateway, config = { enabled: false }) {
  const status = { lastDecision: config.enabled ? "not_checked" : "disabled", failOpen: true };
  return {
    status: () => ({ ...gateway.status(), ...status, enabled: Boolean(config.enabled), maxRequests: config.maxRequests, windowSeconds: config.windowSeconds }),
    middleware: (route) => async (req, res, next) => { if (!config.enabled) return next(); try { const count = await gateway.increment(`healthcare:rate:${route}:${req.ip}`, config.windowSeconds); if (count > config.maxRequests) { status.lastDecision = "blocked"; res.set("Retry-After", String(config.windowSeconds)); return next(new AppError({ code: "RATE_LIMITED", message: "Too many requests. Please try again later.", status: 429 })); } status.lastDecision = "allowed"; return next(); } catch { status.lastDecision = "fail_open"; return next(); } }
  };
}

module.exports = { createCache, createRateLimiter, createRedisGateway, createSessionStore };

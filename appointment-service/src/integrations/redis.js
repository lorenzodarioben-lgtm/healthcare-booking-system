const { createClient } = require("redis");
const { AppError } = require("../http/errors");

function createRedisGateway(config = { enabled: false }, clientFactory = createClient) {
  let client; let connecting; let lastError = config.enabled ? null : "Redis disabled by configuration";
  async function connection() {
    if (!config.enabled) return null;
    if (!client) { client = clientFactory({ url: config.url }); client.on?.("error", (error) => { lastError = error.message; }); }
    if (!client.isOpen) { connecting ||= client.connect().catch((error) => { lastError = error.message; throw error; }).finally(() => { connecting = null; }); await connecting; }
    return client;
  }
  async function use(operation) { const active = await connection(); if (!active) return null; try { const result = await operation(active); lastError = null; return result; } catch (error) { lastError = error.message; throw error; } }
  return {
    status: () => ({ enabled: Boolean(config.enabled), connected: Boolean(client?.isOpen), lastError }),
    get: (key) => use((active) => active.get(key)),
    set: (key, value, ttlSeconds) => use((active) => active.set(key, value, { EX: ttlSeconds })),
    remove: (key) => use((active) => active.del(key)),
    increment: async (key, ttlSeconds) => use(async (active) => { const count = await active.incr(key); if (count === 1) await active.expire(key, ttlSeconds); return count; })
  };
}

function createCache(gateway, { prefix = "healthcare:cache", ttlSeconds = 300 } = {}) {
  return {
    status: () => gateway.status(),
    async remember(key, producer) { try { const cached = await gateway.get(`${prefix}:${key}`); if (cached) return { value: JSON.parse(cached), state: "HIT" }; const value = await producer(); await gateway.set(`${prefix}:${key}`, JSON.stringify(value), ttlSeconds); return { value, state: "MISS" }; } catch { return { value: await producer(), state: "BYPASS" }; } }
  };
}

function createSessionStore(gateway, { prefix = "healthcare:session", ttlSeconds = 3600 } = {}) {
  const enabled = () => gateway.status().enabled;
  return {
    status: () => ({ ...gateway.status(), ttlSeconds }),
    async create(id, claims) { if (!enabled()) return; try { await gateway.set(`${prefix}:${id}`, JSON.stringify(claims), ttlSeconds); } catch { throw new AppError({ code: "SESSION_UNAVAILABLE", message: "Sign-in is temporarily unavailable", status: 503 }); } },
    async isActive(id) { if (!enabled()) return true; try { return Boolean(await gateway.get(`${prefix}:${id}`)); } catch { throw new AppError({ code: "SESSION_UNAVAILABLE", message: "Session validation is temporarily unavailable", status: 503 }); } },
    async revoke(id) { if (!enabled()) return; try { await gateway.remove(`${prefix}:${id}`); } catch { throw new AppError({ code: "SESSION_UNAVAILABLE", message: "Sign-out is temporarily unavailable", status: 503 }); } }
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

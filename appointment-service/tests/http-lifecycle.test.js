const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  DEFAULT_HTTP_TIMEOUTS,
  configureHttpServer,
  createGracefulShutdown,
} = require("../src/http-lifecycle");

function createServer() {
  return {
    closeCalls: 0,
    idleCloseCalls: 0,
    forcedCloseCalls: 0,
    close(callback) {
      this.closeCalls += 1;
      queueMicrotask(callback);
    },
    closeAllConnections() {
      this.forcedCloseCalls += 1;
    },
    closeIdleConnections() {
      this.idleCloseCalls += 1;
    },
  };
}

test("HTTP listeners receive bounded request, header, socket, and keep-alive timeouts", () => {
  const server = configureHttpServer(createServer());
  assert.equal(server.headersTimeout, DEFAULT_HTTP_TIMEOUTS.headersTimeoutMs);
  assert.equal(
    server.keepAliveTimeout,
    DEFAULT_HTTP_TIMEOUTS.keepAliveTimeoutMs,
  );
  assert.equal(server.requestTimeout, DEFAULT_HTTP_TIMEOUTS.requestTimeoutMs);
  assert.equal(server.timeout, DEFAULT_HTTP_TIMEOUTS.socketTimeoutMs);
});

test("graceful shutdown stops work, drains HTTP, closes resources, and is idempotent", async () => {
  const server = createServer();
  const events = [];
  const shutdown = createGracefulShutdown({
    server,
    logger: { warn() {} },
    stop: async () => events.push("stop-work"),
    close: async () => events.push("close-resource"),
  });
  const first = shutdown();
  const second = shutdown();
  assert.equal(first, second);
  await first;
  assert.deepEqual(events, ["stop-work", "close-resource"]);
  assert.equal(server.closeCalls, 1);
  assert.equal(server.idleCloseCalls, 1);
  assert.equal(server.forcedCloseCalls, 0);
});

test("resource closure is not skipped when stopping background work fails", async () => {
  const server = createServer();
  let closed = 0;
  const shutdown = createGracefulShutdown({
    server,
    logger: { warn() {} },
    stop: async () => {
      throw new Error("broker stop failed");
    },
    close: async () => {
      closed += 1;
    },
  });
  await assert.rejects(shutdown(), /broker stop failed/);
  assert.equal(closed, 1);
  assert.equal(server.closeCalls, 1);
});

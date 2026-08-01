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
    close(callback) {
      this.closeCalls += 1;
      queueMicrotask(callback);
    },
    closeIdleConnections() {
      this.idleCloseCalls += 1;
    },
  };
}

test("notification HTTP listeners receive bounded request, header, socket, and keep-alive timeouts", () => {
  const server = configureHttpServer(createServer());
  assert.equal(server.headersTimeout, DEFAULT_HTTP_TIMEOUTS.headersTimeoutMs);
  assert.equal(
    server.keepAliveTimeout,
    DEFAULT_HTTP_TIMEOUTS.keepAliveTimeoutMs,
  );
  assert.equal(server.requestTimeout, DEFAULT_HTTP_TIMEOUTS.requestTimeoutMs);
  assert.equal(server.timeout, DEFAULT_HTTP_TIMEOUTS.socketTimeoutMs);
});

test("notification shutdown drains the listener before its broker resources are released", async () => {
  const server = createServer();
  const events = [];
  const shutdown = createGracefulShutdown({
    server,
    logger: { warn() {} },
    stop: async () => events.push("stop-consumer"),
  });
  await shutdown();
  assert.deepEqual(events, ["stop-consumer"]);
  assert.equal(server.closeCalls, 1);
  assert.equal(server.idleCloseCalls, 1);
});

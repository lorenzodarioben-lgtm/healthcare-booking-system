const DEFAULT_HTTP_TIMEOUTS = Object.freeze({
  headersTimeoutMs: 15_000,
  keepAliveTimeoutMs: 5_000,
  requestTimeoutMs: 30_000,
  socketTimeoutMs: 30_000,
});

function configureHttpServer(server, timeouts = DEFAULT_HTTP_TIMEOUTS) {
  server.headersTimeout = timeouts.headersTimeoutMs;
  server.keepAliveTimeout = timeouts.keepAliveTimeoutMs;
  server.requestTimeout = timeouts.requestTimeoutMs;
  server.timeout = timeouts.socketTimeoutMs;
  return server;
}

function closeHttpServer(server, gracePeriodMs, logger) {
  return new Promise((resolve, reject) => {
    const forceCloseTimer = setTimeout(() => {
      logger.warn(
        "HTTP shutdown grace period elapsed; closing active connections",
      );
      server.closeAllConnections?.();
    }, gracePeriodMs);
    forceCloseTimer.unref?.();
    server.close((error) => {
      clearTimeout(forceCloseTimer);
      if (error) reject(error);
      else resolve();
    });
    server.closeIdleConnections?.();
  });
}

function createGracefulShutdown({
  server,
  stop = async () => {},
  close = async () => {},
  gracePeriodMs = 30_000,
  logger = console,
}) {
  let shutdownPromise;
  return () => {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        const serverClosed = closeHttpServer(server, gracePeriodMs, logger);
        try {
          await stop();
        } finally {
          try {
            await serverClosed;
          } finally {
            await close();
          }
        }
      })();
    }
    return shutdownPromise;
  };
}

function installShutdownHandlers(
  shutdown,
  { processRef = process, logger = console } = {},
) {
  const handlers = new Map();
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const handler = () => {
      shutdown().catch((error) => {
        logger.error(`Graceful shutdown failed: ${error.message}`);
        processRef.exitCode = 1;
      });
    };
    handlers.set(signal, handler);
    processRef.once(signal, handler);
  }
  return () => {
    for (const [signal, handler] of handlers)
      processRef.removeListener(signal, handler);
  };
}

module.exports = {
  DEFAULT_HTTP_TIMEOUTS,
  configureHttpServer,
  createGracefulShutdown,
  installShutdownHandlers,
};

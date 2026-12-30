// Stands in for pino, pino-http and prom-client on Cloudflare. Their Node builds need
// worker threads and process statistics that do not exist there, and nobody can reach a
// metrics page on the demonstration. Failures still go to the console, where
// `wrangler tail` shows them. Callers pass only the fields that are safe to log.
const ignore = () => {};
const logger = {
  trace: ignore,
  debug: ignore,
  info: ignore,
  warn: ignore,
  error: (...said) => console.error(...said),
  fatal: (...said) => console.error(...said),
};
class Meter {
  inc() {}
  set() {}
  observe() {}
}
class Registry {
  contentType = "text/plain";
  metrics() {
    return "";
  }
}

module.exports = Object.assign(() => logger, {
  Counter: Meter,
  Gauge: Meter,
  Histogram: Meter,
  Registry,
  collectDefaultMetrics: ignore,
});

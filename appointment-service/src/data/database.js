const { Pool } = require("pg");

// A bounded wait turns an unreachable database or an exhausted pool into an error the
// caller can act on, rather than a request that never finishes.
const CONNECTION_TIMEOUT_MS = 5000;

function createPool(config, { onIdleError = () => console.error("An idle database connection was lost") } = {}) {
  const pool = new Pool({ connectionTimeoutMillis: CONNECTION_TIMEOUT_MS, ...config });
  // Without a listener, a database restart would end this process through an unhandled
  // event. The pool has already removed the client and reconnects on the next query.
  pool.on("error", () => onIdleError());
  return pool;
}

module.exports = { createPool };

import { DurableObject } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import { createServer } from "node:http";
import { createApp } from "../appointment-service/src/app.js";
import {
  createLocalGateway,
  createSqliteRepositories,
} from "../appointment-service/src/data/sqlite-repositories.js";
import {
  nextNight,
  startAgain,
} from "../appointment-service/src/data/sqlite-seed.js";

const PORT = 3000;

// Cloudflare puts the clinic to sleep a few seconds after the last visit and may wake it
// in the same process. The port is therefore opened once, and answers for whoever is up.
let awake;
createServer((request, response) => awake(request, response)).listen(PORT);

function configuration(env) {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32)
    throw new Error("JWT_SECRET must be set to at least 32 characters");
  return {
    environment: "production",
    appName: "Harbour Health",
    corsOrigin: env.PUBLIC_ORIGIN,
    // The Worker is the only way in, and it alone writes the forwarded address.
    trustProxy: true,
    logging: { enabled: false },
    auth: { enabled: true, jwtSecret: env.JWT_SECRET, jwtTtl: "1h" },
    redis: { enabled: true, sessionTtlSeconds: 3600 },
    rateLimit: { enabled: true, maxRequests: 20, windowSeconds: 60 },
    // Nothing is sent from the demonstration, so there is no queue to fill.
    rabbitmq: { enabled: false },
    outbox: {},
    idempotency: { enabled: true, ttlSeconds: 86400 },
  };
}

// One clinic, one writer, one place its diary is kept.
export class ClinicService extends DurableObject {
  constructor(state, env) {
    super(state, env);
    const { sql } = state.storage;
    this.repositories = createSqliteRepositories({
      all: (statement, values) => sql.exec(statement, ...values).toArray(),
      transaction: (work) => state.storage.transaction(work),
    });
    const { db } = this.repositories;
    state.blockConcurrencyWhile(async () => {
      if (
        !db.one(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'appointments'",
        )
      )
        await startAgain(db);
      if ((await state.storage.getAlarm()) === null)
        await state.storage.setAlarm(nextNight());
    });
    awake = createApp({
      config: configuration(env),
      repositories: this.repositories,
      gateway: createLocalGateway(db),
      database: { query: async () => db.one("SELECT 1 AS ok") },
    });
  }

  fetch(request) {
    return handleAsNodeRequest(PORT, request);
  }

  // Every night the clinic is emptied and filled again, visitors' accounts included.
  async alarm() {
    await startAgain(this.repositories.db);
    await this.ctx.storage.setAlarm(nextNight());
  }
}

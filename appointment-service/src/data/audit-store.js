const APPEND_SQL = `INSERT INTO security_audit_events (action, result, actor, actor_role, target_type, target_id, correlation_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7)`;

function createPostgresAuditStore(pool) {
  return {
    async append(event) {
      await pool.query(APPEND_SQL, [event.action, event.result, event.actor, event.actorRole, event.targetType, event.targetId, event.correlationId]);
    }
  };
}

// Used when no PostgreSQL repository is supplied. Bounded so a long-running
// development process cannot grow without limit.
function createMemoryAuditStore({ maxEvents = 500 } = {}) {
  const events = [];
  return {
    async append(event) {
      events.push({ ...event, occurredAt: new Date().toISOString() });
      if (events.length > maxEvents) events.splice(0, events.length - maxEvents);
    },
    list: () => events.map((event) => ({ ...event }))
  };
}

module.exports = { createMemoryAuditStore, createPostgresAuditStore };

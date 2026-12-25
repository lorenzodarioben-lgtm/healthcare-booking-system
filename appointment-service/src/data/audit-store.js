const APPEND_SQL = `INSERT INTO security_audit_events (action, result, actor, actor_role, target_type, target_id, correlation_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7)`;

// Every filter is an equality or range test on an indexed column. There is no LIKE,
// no wildcard, and no caller-supplied ordering or column list, so a search cannot be
// widened into a table scan or made to return a field the endpoint does not publish.
const FILTER_SQL = `FROM security_audit_events
  WHERE ($1::text IS NULL OR action = $1)
    AND ($2::text IS NULL OR result = $2)
    AND ($3::text IS NULL OR actor = $3)
    AND ($4::text IS NULL OR target_type = $4)
    AND ($5::timestamptz IS NULL OR occurred_at >= $5)
    AND ($6::timestamptz IS NULL OR occurred_at < $6)`;

const SEARCH_SQL = `SELECT id, occurred_at AS "occurredAt", action, result, actor, actor_role AS "actorRole",
    target_type AS "targetType", target_id AS "targetId", correlation_id AS "correlationId"
  ${FILTER_SQL}
  ORDER BY occurred_at DESC, id DESC
  LIMIT $7 OFFSET $8`;

const COUNT_SQL = `SELECT COUNT(*)::int AS total ${FILTER_SQL}`;

function filterValues(filters) {
  return [filters.action ?? null, filters.result ?? null, filters.actor ?? null, filters.targetType ?? null, filters.from ?? null, filters.to ?? null];
}

function createPostgresAuditStore(pool) {
  return {
    async append(event) {
      await pool.query(APPEND_SQL, [event.action, event.result, event.actor, event.actorRole, event.targetType, event.targetId, event.correlationId]);
    },
    async search(filters, { page, pageSize }) {
      const values = filterValues(filters);
      const [rows, counted] = await Promise.all([
        pool.query(SEARCH_SQL, [...values, pageSize, (page - 1) * pageSize]),
        pool.query(COUNT_SQL, values)
      ]);
      const total = counted.rows[0].total;
      return { items: rows.rows.map((row) => ({ ...row, occurredAt: new Date(row.occurredAt).toISOString() })), pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
    }
  };
}

// Used when no PostgreSQL repository is supplied. Bounded so a long-running
// development process cannot grow without limit.
function createMemoryAuditStore({ maxEvents = 500 } = {}) {
  const events = [];
  let nextId = 1;
  return {
    async append(event) {
      events.push({ ...event, id: nextId++, occurredAt: new Date().toISOString() });
      if (events.length > maxEvents) events.splice(0, events.length - maxEvents);
    },
    async search(filters, { page, pageSize }) {
      const fromMs = filters.from ? Date.parse(filters.from) : null;
      const toMs = filters.to ? Date.parse(filters.to) : null;
      const matches = events.filter((event) =>
        (!filters.action || event.action === filters.action) &&
        (!filters.result || event.result === filters.result) &&
        (!filters.actor || event.actor === filters.actor) &&
        (!filters.targetType || event.targetType === filters.targetType) &&
        (fromMs === null || Date.parse(event.occurredAt) >= fromMs) &&
        (toMs === null || Date.parse(event.occurredAt) < toMs)
      ).reverse();
      return { items: matches.slice((page - 1) * pageSize, page * pageSize).map((event) => ({ ...event })), pagination: { page, pageSize, total: matches.length, totalPages: Math.max(1, Math.ceil(matches.length / pageSize)) } };
    },
    list: () => events.map((event) => ({ ...event }))
  };
}

module.exports = { createMemoryAuditStore, createPostgresAuditStore };

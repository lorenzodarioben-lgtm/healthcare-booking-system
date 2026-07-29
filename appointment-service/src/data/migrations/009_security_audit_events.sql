-- Application audit trail for security-relevant and administrative actions.
--
-- This is an engineering audit trail, not a regulatory or clinical compliance
-- record. It deliberately stores no passwords, tokens, cookies, authorization
-- headers, request bodies, clinical notes, or client IP addresses. Each row holds
-- who acted, what they did, what they acted on, whether it succeeded, when, and the
-- correlation id that ties it to the originating request.
--
-- action, result, and actor_role are drawn from fixed vocabularies in the
-- application; free-text columns are length-bounded so a row cannot grow without
-- limit.

CREATE TABLE IF NOT EXISTS security_audit_events (
  id BIGSERIAL PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  action TEXT NOT NULL CHECK (length(action) <= 64),
  result TEXT NOT NULL CHECK (result IN ('success', 'failure', 'denied')),
  actor TEXT CHECK (actor IS NULL OR length(actor) <= 320),
  actor_role TEXT NOT NULL DEFAULT 'anonymous' CHECK (actor_role IN ('patient', 'doctor', 'admin', 'anonymous')),
  target_type TEXT CHECK (target_type IS NULL OR length(target_type) <= 64),
  target_id TEXT CHECK (target_id IS NULL OR length(target_id) <= 64),
  correlation_id TEXT CHECK (correlation_id IS NULL OR length(correlation_id) <= 128)
);

CREATE INDEX IF NOT EXISTS security_audit_events_occurred_at_idx ON security_audit_events (occurred_at DESC, id DESC);

-- Append-only enforcement. The application never issues an UPDATE or DELETE against
-- this table, and the trigger stops one that slips through. This is a safeguard, not
-- tamper-proof storage: a role with sufficient privilege can still drop the trigger,
-- so genuine immutability requires shipping these rows to append-only storage.
CREATE OR REPLACE FUNCTION security_audit_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'security_audit_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS security_audit_events_append_only_trigger ON security_audit_events;
CREATE TRIGGER security_audit_events_append_only_trigger
  BEFORE UPDATE OR DELETE ON security_audit_events
  FOR EACH ROW EXECUTE FUNCTION security_audit_events_append_only();

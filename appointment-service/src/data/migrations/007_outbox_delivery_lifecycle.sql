-- Bounded retry state for outbox delivery.
--
-- attempts and available_at drive exponential backoff; an event that exhausts its
-- attempts becomes 'failed' and stays in the table so it can be inspected rather
-- than disappearing. last_error holds a fixed reason token, never a driver message,
-- so the column cannot grow without bound or echo connection detail.
--
-- There is deliberately no claimed_by/claimed_at column: delivery claims rows with
-- SELECT ... FOR UPDATE SKIP LOCKED, so a crashed or restarted instance releases its
-- claims when the transaction ends and no row can be left stuck as claimed.

ALTER TABLE appointment_events ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE appointment_events ADD COLUMN IF NOT EXISTS available_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE appointment_events ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE appointment_events ADD COLUMN IF NOT EXISTS failed_at TIMESTAMPTZ;

ALTER TABLE appointment_events DROP CONSTRAINT IF EXISTS appointment_events_status_check;
ALTER TABLE appointment_events ADD CONSTRAINT appointment_events_status_check
  CHECK (status IN ('pending', 'delivered', 'failed'));

DROP INDEX IF EXISTS appointment_events_pending_idx;
CREATE INDEX IF NOT EXISTS appointment_events_claimable_idx ON appointment_events (available_at, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS appointment_events_failed_idx ON appointment_events (failed_at DESC) WHERE status = 'failed';

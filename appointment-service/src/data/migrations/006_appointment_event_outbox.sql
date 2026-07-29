-- Transactional outbox for appointment notification events.
--
-- The appointment row and its pending event are written in one transaction, so a
-- broker outage can no longer lose an event that the caller was told succeeded.
-- Delivery is a separate step that reads pending rows and marks them delivered.
--
-- event_id is the stable identity carried to RabbitMQ as the message id, which is
-- what lets the notification consumer discard duplicates after a redelivery.

CREATE TABLE IF NOT EXISTS appointment_events (
  id BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS appointment_events_pending_idx ON appointment_events (id) WHERE status = 'pending';

-- Carries the originating request's correlation id with its notification event.
--
-- The value is normalised at the HTTP boundary to a bounded, restricted alphabet
-- before it is ever stored, so this column cannot hold unbounded or hostile text.
-- It is diagnostic only: nothing keys, joins, or authorises on it.

ALTER TABLE appointment_events ADD COLUMN IF NOT EXISTS correlation_id TEXT;

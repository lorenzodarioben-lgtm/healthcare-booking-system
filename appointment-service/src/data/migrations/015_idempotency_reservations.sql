-- Lets an interrupted request give its key back.
--
-- reservation_token identifies the one request that may settle a key. A booking writes
-- its replayable outcome in the same transaction as the visit, and only while it still
-- holds the token. lease_expires_at frees a key whose request died before committing,
-- instead of leaving the caller blocked until the key's full retention ends.
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS reservation_token UUID;
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;

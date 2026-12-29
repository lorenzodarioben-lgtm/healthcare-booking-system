-- A counter that every write to a visit advances, so an edit made from an out-of-date
-- copy can be refused instead of silently replacing someone else's change.
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

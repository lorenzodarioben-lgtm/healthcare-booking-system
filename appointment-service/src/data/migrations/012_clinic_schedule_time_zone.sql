-- Names the clock that a clinician's weekly windows are written in.
--
-- Before this migration the service compared windows with UTC clock strings, so every
-- existing row keeps that meaning explicitly: 'UTC'. No window is reinterpreted and no
-- appointment instant moves. New clinicians are created in the clinic's zone by the
-- application, and an administrator can move an existing clinician across by saving
-- their weekly hours with a time zone.

ALTER TABLE doctors ADD COLUMN IF NOT EXISTS schedule_time_zone TEXT NOT NULL DEFAULT 'UTC';

-- Remembers which development-only seed steps have run, so a second seed (or a service
-- restart) adds nothing twice and never restores hours that someone has since edited.
CREATE TABLE IF NOT EXISTS development_seed_log (
  seed_key TEXT PRIMARY KEY CHECK (length(seed_key) <= 160),
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

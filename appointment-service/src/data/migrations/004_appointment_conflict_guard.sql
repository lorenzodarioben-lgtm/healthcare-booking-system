-- Database-backed protection against concurrent double booking.
--
-- The application still performs a friendly availability/conflict pre-check, but
-- two concurrent requests can both pass that check before either row is written.
-- The exclusion constraint below makes an overlapping booking impossible at the
-- storage layer regardless of how many API instances are running.
--
-- Only scheduled, non-cancelled appointments participate: legacy rows without a
-- clinician or time range, and cancelled rows, are excluded by the predicate.

CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'appointments_clinician_no_overlap'
      AND conrelid = 'appointments'::regclass
  ) THEN
    ALTER TABLE appointments
      ADD CONSTRAINT appointments_clinician_no_overlap
      EXCLUDE USING gist (
        doctor_id WITH =,
        tstzrange(start_at, end_at, '[)') WITH &&
      )
      WHERE (
        doctor_id IS NOT NULL
        AND start_at IS NOT NULL
        AND end_at IS NOT NULL
        AND status <> 'Cancelled'
      );
  END IF;
END
$$;

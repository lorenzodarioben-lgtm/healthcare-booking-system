-- Migrations 004 and 011 looked their constraints up by name alone. A constraint with
-- the same name on another table, or in another schema, made them skip silently and
-- left this table unprotected. Those files are already applied in existing databases,
-- so they stay untouched and this one checks the actual relation instead.
--
-- If the overlap constraint was skipped and conflicting visits were stored meanwhile,
-- this migration stops with an exclusion violation rather than hiding them. Resolve
-- the overlapping rows, then start again.
DO $$
DECLARE
  target CONSTANT regclass := 'appointments'::regclass;
  found_type "char";
BEGIN
  SELECT contype INTO found_type FROM pg_constraint
    WHERE conrelid = target AND conname = 'appointments_clinician_no_overlap';
  IF found_type IS NULL THEN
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
  ELSIF found_type <> 'x' THEN
    RAISE EXCEPTION 'appointments_clinician_no_overlap exists but is not an exclusion constraint';
  END IF;

  found_type := NULL;
  SELECT contype INTO found_type FROM pg_constraint
    WHERE conrelid = target AND conname = 'appointments_scheduled_range_consistent';
  IF found_type IS NULL THEN
    ALTER TABLE appointments
      ADD CONSTRAINT appointments_scheduled_range_consistent
      CHECK (
        (doctor_id IS NULL AND start_at IS NULL AND end_at IS NULL)
        OR (doctor_id IS NOT NULL AND start_at IS NOT NULL AND end_at IS NOT NULL AND start_at < end_at)
      ) NOT VALID;
  ELSIF found_type <> 'c' THEN
    RAISE EXCEPTION 'appointments_scheduled_range_consistent exists but is not a check constraint';
  END IF;
END
$$;

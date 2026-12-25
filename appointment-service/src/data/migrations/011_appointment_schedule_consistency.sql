-- Preserve a single valid representation for scheduled appointments even when a
-- data import or maintenance query bypasses application validation. Legacy
-- unscheduled appointments remain valid, while a schedule must supply all three
-- fields and use a positive time range.
--
-- NOT VALID avoids blocking an upgrade on historic data. PostgreSQL still checks
-- every new or changed row immediately; an operator can validate the constraint
-- after cleaning any pre-existing inconsistent rows.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'appointments_scheduled_range_consistent'
      AND conrelid = 'appointments'::regclass
  ) THEN
    ALTER TABLE appointments
      ADD CONSTRAINT appointments_scheduled_range_consistent
      CHECK (
        (doctor_id IS NULL AND start_at IS NULL AND end_at IS NULL)
        OR (doctor_id IS NOT NULL AND start_at IS NOT NULL AND end_at IS NOT NULL AND start_at < end_at)
      ) NOT VALID;
  END IF;
END
$$;

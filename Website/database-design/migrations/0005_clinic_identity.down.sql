-- REPLICA · Migration 0005 · DOWN (before go-live only). Restores the revision-4 guard rules.
-- It does NOT relabel data back: identity_migration_log is dropped with its contents, so take a
-- backup first. Rename replica_clinic back to replica_synthetic only if the data is relabelled back.
BEGIN;

DROP TABLE IF EXISTS identity_migration_log;

CREATE OR REPLACE FUNCTION is_synthetic_database() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT current_database() = 'replica_synthetic' $$;
COMMENT ON FUNCTION is_synthetic_database() IS NULL;

CREATE OR REPLACE FUNCTION doctors_enforce_workspace() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF is_synthetic_database() THEN
    IF NEW.account_type <> 'synthetic' OR NEW.email NOT LIKE '%@synthetic.invalid' THEN
      RAISE EXCEPTION 'Only synthetic accounts (@synthetic.invalid) are allowed in the replica_synthetic database.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.account_type <> 'clinical' OR NEW.email LIKE '%.invalid' THEN
      RAISE EXCEPTION 'Synthetic accounts are not allowed in the clinical database.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION patients_validate() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  first_visit date;
BEGIN
  IF NEW.date_of_birth IS NOT NULL AND NEW.date_of_birth > replica_today() THEN
    RAISE EXCEPTION 'Date of birth cannot be in the future.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.baseline_date IS NOT NULL AND NEW.baseline_date > replica_today() THEN
    RAISE EXCEPTION 'Baseline date cannot be in the future.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.baseline_date IS DISTINCT FROM OLD.baseline_date
     AND NEW.baseline_date IS NOT NULL THEN
    SELECT min(visit_date) INTO first_visit FROM visits WHERE patient_id = NEW.id;
    IF first_visit IS NOT NULL AND NEW.baseline_date > first_visit THEN
      RAISE EXCEPTION 'Baseline cannot be later than an existing visit.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.doctor_id <> OLD.doctor_id THEN
    RAISE EXCEPTION 'Patients cannot be reassigned to another doctor.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.reference, NEW.public_id, NEW.created_at) IS DISTINCT FROM (OLD.reference, OLD.public_id, OLD.created_at) THEN
    RAISE EXCEPTION 'Patient ID code and identifiers cannot be changed.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF is_synthetic_database() AND NEW.reference NOT LIKE 'SYN-%' THEN
    RAISE EXCEPTION 'Synthetic patient references must start with SYN-.' USING ERRCODE = 'check_violation';
  ELSIF NOT is_synthetic_database() AND NEW.reference LIKE 'SYN-%' THEN
    RAISE EXCEPTION 'The SYN- prefix is reserved for the replica_synthetic database.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

COMMIT;

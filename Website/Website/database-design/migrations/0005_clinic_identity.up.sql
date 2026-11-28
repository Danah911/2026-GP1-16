-- =============================================================================
-- REPLICA · Migration 0005 · REPLICA Clinic identity (revision 5)
--
-- The fixed fictional research roster now lives in the database replica_clinic, under
-- operational-looking identifiers (logins <name>@replica.local, patient references REP-0001…).
-- Provenance is recorded in the schema and in ../data-provenance.md, not in identifiers.
--
--   1. is_synthetic_database() now means "this is replica_clinic, the roster database".
--   2. Workspace guard: replica_clinic accepts only roster accounts (@replica.local) and
--      references REP-0001…; the clinical database (neondb) refuses both.
--   3. identity_migration_log: append-only record of every value changed by the one-time
--      relabelling (seed/migrate_to_replica_clinic.sql), with old and new values.
--
-- Run as the owner role in BOTH databases on the branch, after 0001–0004.
-- Run the database rename (replica_synthetic -> replica_clinic) BEFORE this file.
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION is_synthetic_database() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT current_database() = 'replica_clinic' $$;
COMMENT ON FUNCTION is_synthetic_database() IS
  'True only in replica_clinic, the database that holds the fixed fictional research roster (data-provenance.md). Internal; never shown to users.';

CREATE OR REPLACE FUNCTION doctors_enforce_workspace() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF is_synthetic_database() THEN
    IF NEW.account_type <> 'synthetic' OR NEW.email NOT LIKE '%@replica.local' THEN
      RAISE EXCEPTION 'Only REPLICA Clinic roster accounts (@replica.local) are allowed in the replica_clinic database.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.account_type <> 'clinical' OR NEW.email LIKE '%@replica.local' OR NEW.email LIKE '%.invalid' THEN
      RAISE EXCEPTION 'REPLICA Clinic roster accounts are not allowed in the clinical database.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- Identical to 0002 except the final reference rule (REP-#### is reserved for replica_clinic).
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
  IF is_synthetic_database() AND NEW.reference !~ '^REP-[0-9]{4}$' THEN
    RAISE EXCEPTION 'REPLICA Clinic patient references have the form REP-0001.' USING ERRCODE = 'check_violation';
  ELSIF NOT is_synthetic_database() AND NEW.reference ~ '^REP-[0-9]{4}$' THEN
    RAISE EXCEPTION 'References of the form REP-0001 are reserved for the replica_clinic database.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TABLE identity_migration_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  migration    text        NOT NULL,
  table_name   text        NOT NULL,
  row_id       bigint      NOT NULL,
  public_id    uuid,
  column_name  text        NOT NULL,
  old_value    text,
  new_value    text,
  migrated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT identity_migration_log_table_chk CHECK (table_name IN ('doctors', 'patients', 'visits', 'reports')),
  CONSTRAINT identity_migration_log_change_chk CHECK (old_value IS DISTINCT FROM new_value)
);
CREATE INDEX identity_migration_log_row_idx ON identity_migration_log (table_name, row_id);
COMMENT ON TABLE identity_migration_log IS
  'Append-only record of values changed by one-time identity migrations (old and new value). Administrators and backups only.';
CREATE TRIGGER identity_migration_log_no_update BEFORE UPDATE ON identity_migration_log
  FOR EACH ROW EXECUTE FUNCTION no_update_guard();
CREATE TRIGGER identity_migration_log_no_delete BEFORE DELETE ON identity_migration_log
  FOR EACH ROW EXECUTE FUNCTION no_delete_guard();
CREATE TRIGGER identity_migration_log_no_truncate BEFORE TRUNCATE ON identity_migration_log
  FOR EACH STATEMENT EXECUTE FUNCTION no_delete_guard();
-- The website role gets no access; the backup role reads it (no RLS on this table).
GRANT SELECT ON identity_migration_log TO replica_backup;
GRANT SELECT ON SEQUENCE identity_migration_log_id_seq TO replica_backup;

COMMIT;

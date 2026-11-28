-- =============================================================================
-- REPLICA · One-time login relabel @replica.local -> @replica.com (revision 5.1)
-- Run ONCE, as the owner role, in replica_clinic, after migration 0006. One transaction.
-- Changes only doctors.email (5 values, each logged in identity_migration_log first).
-- Passwords, sessions, ids, timestamps (updated_at preserved) and all other data are unchanged.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_database() <> 'replica_clinic' THEN
    RAISE EXCEPTION 'Refused: run this in replica_clinic, not %.', current_database();
  END IF;
  IF pg_get_functiondef('doctors_enforce_workspace'::regproc) NOT LIKE '%@replica.com%' THEN
    RAISE EXCEPTION 'Refused: apply migration 0006 first.';
  END IF;
  IF EXISTS (SELECT 1 FROM identity_migration_log WHERE migration = 'replica-clinic-login-domain') THEN
    RAISE EXCEPTION 'Refused: this relabelling has already been applied.';
  END IF;
  IF (SELECT array_agg(email ORDER BY id) FROM doctors) IS DISTINCT FROM ARRAY['ahmed.alharbi@replica.local', 'sara.alqahtani@replica.local',
       'khalid.alotaibi@replica.local', 'nora.alghamdi@replica.local', 'faisal.almutairi@replica.local'] THEN
    RAISE EXCEPTION 'Refused: the doctor logins are not in the expected revision-5 state.';
  END IF;
END
$$;

SET LOCAL replica.roster_provisioning = 'on';

INSERT INTO identity_migration_log (migration, table_name, row_id, public_id, column_name, old_value, new_value)
SELECT 'replica-clinic-login-domain', 'doctors', id, NULL, 'email', email, replace(email, '@replica.local', '@replica.com')
FROM doctors ORDER BY id;

ALTER TABLE doctors DISABLE TRIGGER doctors_set_updated_at;
UPDATE doctors SET email = replace(email, '@replica.local', '@replica.com');
ALTER TABLE doctors ENABLE TRIGGER doctors_set_updated_at;

DO $$
BEGIN
  IF (SELECT array_agg(email ORDER BY id) FROM doctors) IS DISTINCT FROM ARRAY['ahmed.alharbi@replica.com', 'sara.alqahtani@replica.com',
       'khalid.alotaibi@replica.com', 'nora.alghamdi@replica.com', 'faisal.almutairi@replica.com'] THEN
    RAISE EXCEPTION 'Doctor logins are not as expected.';
  END IF;
  IF (SELECT count(*) FROM identity_migration_log WHERE migration = 'replica-clinic-login-domain') <> 5 THEN
    RAISE EXCEPTION 'Expected 5 logged changes.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
             WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND t.tgenabled <> 'O') THEN
    RAISE EXCEPTION 'A trigger is not enabled.';
  END IF;
END
$$;

COMMIT;

-- REPLICA · Rollback 0004 (revision 4) · PROPOSED — NOT APPLIED. No data loss.
-- Removes policies, row-level security, helper functions and the privileges of
-- replica_app and replica_backup in THIS database. The roles are shared by all
-- databases on the branch; drop them manually only after running this rollback in
-- every database (and after dropping their login roles):
--   DROP ROLE replica_app;  DROP ROLE replica_backup;
BEGIN;

DO $$
DECLARE
  p record;
BEGIN
  FOR p IN SELECT policyname, tablename FROM pg_policies WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP POLICY %I ON %I', p.policyname, p.tablename);
  END LOOP;
END
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity LOOP
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', t);
  END LOOP;
END
$$;

-- Table-level REVOKE also removes the column-level grants made in 0004.
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM replica_app, replica_backup;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM replica_app, replica_backup;
REVOKE ALL ON SCHEMA public FROM replica_app, replica_backup;

DROP FUNCTION IF EXISTS purge_stale_sessions();
DROP FUNCTION IF EXISTS app_doctor_may_sign_in(bigint);
DROP FUNCTION IF EXISTS auth_credentials_for_email(text);
DROP FUNCTION IF EXISTS app_owns_run(bigint);
DROP FUNCTION IF EXISTS app_owns_patient(bigint);
DROP FUNCTION IF EXISTS app_doctor_cleared();

COMMIT;

-- REPLICA · Rollback 0002 (revision 2) · PROPOSED — NOT APPLIED. Removes triggers only; no data loss.
-- Roll back 0003 first if it was applied (its triggers call assert_patient_owner).
BEGIN;
DROP TRIGGER  IF EXISTS audit_events_no_update    ON audit_events;
DROP TRIGGER  IF EXISTS reports_protect_snapshot  ON reports;
DROP TRIGGER  IF EXISTS follow_up_flags_validate  ON follow_up_flags;
DROP TRIGGER  IF EXISTS visits_validate           ON visits;
DROP TRIGGER  IF EXISTS patients_validate         ON patients;
DROP TRIGGER  IF EXISTS doctors_enforce_workspace ON doctors;
DROP TRIGGER  IF EXISTS doctors_identity_immutable ON doctors;
DROP TRIGGER  IF EXISTS patients_roster_guard     ON patients;
DROP TRIGGER  IF EXISTS doctors_roster_guard      ON doctors;
DROP TRIGGER  IF EXISTS patient_revisions_no_update ON patient_revisions;
DROP TRIGGER  IF EXISTS patients_record_revision   ON patients;
DROP FUNCTION IF EXISTS patients_record_revision();
DROP TRIGGER  IF EXISTS doctors_password_lifecycle ON doctors;
DROP FUNCTION IF EXISTS doctors_password_lifecycle();
DROP TRIGGER  IF EXISTS visit_revisions_no_update  ON visit_revisions;
DROP TRIGGER  IF EXISTS visits_no_reason_on_insert ON visits;
DROP TRIGGER  IF EXISTS visits_record_revision     ON visits;
DROP FUNCTION IF EXISTS no_update_guard();
DROP FUNCTION IF EXISTS visits_no_reason_on_insert();
DROP FUNCTION IF EXISTS visits_record_revision();
DROP TRIGGER  IF EXISTS sessions_validate         ON sessions;
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['doctors', 'patients', 'patient_revisions', 'visits', 'follow_up_flags', 'reports',
                           'audit_events', 'roster_policy', 'visit_revisions'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_delete', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_truncate', t);
  END LOOP;
END
$$;
DROP FUNCTION IF EXISTS sessions_validate();
DROP FUNCTION IF EXISTS no_delete_guard();
DROP FUNCTION IF EXISTS roster_violations();
DROP FUNCTION IF EXISTS doctors_identity_immutable();
DROP FUNCTION IF EXISTS roster_guard();
DROP FUNCTION IF EXISTS roster_provisioning_active();
DROP FUNCTION IF EXISTS audit_events_no_update();
DROP FUNCTION IF EXISTS reports_protect_snapshot();
DROP FUNCTION IF EXISTS follow_up_flags_validate();
DROP FUNCTION IF EXISTS visits_validate();
DROP FUNCTION IF EXISTS patients_validate();
DROP FUNCTION IF EXISTS assert_patient_owner(bigint, bigint);
DROP FUNCTION IF EXISTS doctors_enforce_workspace();
DROP FUNCTION IF EXISTS is_synthetic_database();
DROP FUNCTION IF EXISTS app_current_doctor_id();
COMMIT;

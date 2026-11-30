-- =============================================================================
-- REPLICA · Migration 0004 · Access control (least privilege + row-level security)
-- STATUS: PROPOSED (revision 4) — NOT APPLIED. Requires 0001–0003. Apply to both databases.
--
-- Layering (decisions D17–D19, see ../access-control.md):
--   1. Backend authorization (primary): every route checks the session and loads
--      patients only through "WHERE id = $1 AND doctor_id = <signed-in doctor>".
--   2. Privileges (this file): the runtime role replica_app has NO INSERT on doctors or
--      patients, NO DELETE or TRUNCATE on any table, cannot read password hashes, and
--      cannot UPDATE doctor_id / reference / email.
--   3. Row-level security (this file): rows are visible/writable only for the doctor
--      named in the transaction setting replica.current_doctor_id; clinical rows stay
--      hidden while that doctor still has to change an administrator-issued password.
--   4. Triggers (0002/0003): roster guard, no hard deletion, immutable identifiers,
--      password lifecycle, change histories.
--
-- Roles (NOLOGIN group roles, created here if missing — roles are shared by all
-- databases on a Neon branch):
--   replica_app     privileges for the website at runtime
--   replica_backup  read-only privileges for pg_dump (D25)
-- Login roles that use them are created with SQL by the owner, NOT in the Neon console
-- (console-created roles join neon_superuser), and their passwords are set with psql's
-- \password so they never appear in a file:  see ../operations.md §1.
-- Migrations, provisioning, password activation/reset, model registration and restores
-- run as the owner role (neondb_owner), which owns the tables and is not subject to RLS.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'replica_app') THEN
    CREATE ROLE replica_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'replica_backup') THEN
    CREATE ROLE replica_backup NOLOGIN;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- Helper functions
-- app_current_doctor_id() is defined in 0002. The backend sets it per transaction:
--   SELECT set_config('replica.current_doctor_id', $1, true);
-- -----------------------------------------------------------------------------

-- The signed-in doctor has no pending administrator-issued password (D26).
-- Evaluated as the invoker (replica_app can read these doctor columns).
CREATE FUNCTION app_doctor_cleared() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT EXISTS (SELECT 1 FROM doctors WHERE id = app_current_doctor_id() AND NOT password_change_required) $$;

-- Evaluated as the invoker, so the patients/prediction_runs policies apply inside them.
CREATE FUNCTION app_owns_patient(p_patient_id bigint) RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT EXISTS (SELECT 1 FROM patients WHERE id = p_patient_id AND doctor_id = app_current_doctor_id()) $$;

CREATE FUNCTION app_owns_run(p_run_id bigint) RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT EXISTS (SELECT 1 FROM prediction_runs r WHERE r.id = p_run_id AND app_owns_patient(r.patient_id)) $$;

-- Sign-in and password verification. replica_app cannot SELECT password_hash; this
-- returns the credentials of ONE account by e-mail (the website's sign-in and
-- "current password" checks). SECURITY DEFINER, fixed search_path.
CREATE FUNCTION auth_credentials_for_email(p_email text)
RETURNS TABLE (doctor_id bigint, password_hash text, password_change_required boolean, password_expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id, password_hash, password_change_required, password_expires_at
  FROM doctors
  WHERE email = lower(btrim(p_email)) AND password_hash IS NOT NULL
$$;
REVOKE ALL ON FUNCTION auth_credentials_for_email(text) FROM PUBLIC;

-- A session may only be created for an activated account whose temporary password
-- (if any) has not expired. Used by the sessions INSERT policy.
CREATE FUNCTION app_doctor_may_sign_in(p_doctor_id bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM doctors
                 WHERE id = p_doctor_id AND password_hash IS NOT NULL
                   AND (password_expires_at IS NULL OR password_expires_at > now()))
$$;
REVOKE ALL ON FUNCTION app_doctor_may_sign_in(bigint) FROM PUBLIC;

-- Session retention (D27): sessions are technical records. A session that expired or was
-- revoked more than 30 days ago is removed. Called by the website at sign-in (as today)
-- and/or by a daily job. The ONLY delete path in the schema; it cannot touch other tables.
CREATE FUNCTION purge_stale_sessions() RETURNS integer
LANGUAGE sql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH removed AS (
    DELETE FROM sessions
    WHERE least(expires_at, coalesce(revoked_at, expires_at)) < now() - interval '30 days'
    RETURNING 1)
  SELECT count(*)::integer FROM removed
$$;
REVOKE ALL ON FUNCTION purge_stale_sessions() FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- Privileges for replica_app
-- -----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO replica_app;
GRANT EXECUTE ON FUNCTION auth_credentials_for_email(text), app_doctor_may_sign_in(bigint), purge_stale_sessions()
  TO replica_app;

-- Accounts: read everything EXCEPT password_hash; edit own profile; set own new password.
GRANT SELECT (id, account_type, display_name, email, password_change_required, password_expires_at,
              password_changed_at, clinic, specialty, created_at, updated_at) ON doctors TO replica_app;
GRANT UPDATE (display_name, clinic, specialty, password_hash) ON doctors TO replica_app;

-- Sessions: create own; sign-out / revoke = set revoked_at. No DELETE (cleanup = purge_stale_sessions).
GRANT SELECT, INSERT ON sessions TO replica_app;
GRANT UPDATE (revoked_at) ON sessions TO replica_app;

-- Patients: view and edit existing information (with optional change note). No INSERT,
-- no DELETE, no UPDATE of id, public_id, doctor_id, reference or created_at.
GRANT SELECT ON patients TO replica_app;
GRANT UPDATE (recorded_condition, date_of_birth, gender, education_years, apoe4_allele_count, contact_phone,
              baseline_date, trajectory_classification, clinical_history, medications, allergies, care_plan,
              change_note)
  ON patients TO replica_app;
GRANT SELECT ON patient_revisions TO replica_app;     -- written only by the SECURITY DEFINER trigger (D28)

-- Visits / assessments: add and correct (with reason). No DELETE.
GRANT SELECT ON visits TO replica_app;
GRANT INSERT (patient_id, visit_date, visit_code, cdr_memory, cdr_orientation, cdr_judgment, cdr_community, cdr_home,
              cdr_personal_care, cdr_sb, mmse, adas_cog13, faq, npi_total, clinician_notes, created_by_doctor_id)
  ON visits TO replica_app;
GRANT UPDATE (visit_date, visit_code, cdr_memory, cdr_orientation, cdr_judgment, cdr_community, cdr_home,
              cdr_personal_care, cdr_sb, mmse, adas_cog13, faq, npi_total, clinician_notes, correction_reason)
  ON visits TO replica_app;
GRANT SELECT ON visit_revisions TO replica_app;       -- written only by the SECURITY DEFINER trigger (D23)

-- Follow-up flags: mark, edit reason, resolve. No DELETE (resolved flags are kept, D3).
GRANT SELECT ON follow_up_flags TO replica_app;
GRANT INSERT (patient_id, reason, flagged_by_doctor_id) ON follow_up_flags TO replica_app;
GRANT UPDATE (reason, resolved_at, resolved_by_doctor_id) ON follow_up_flags TO replica_app;

-- Reports: create snapshots and record confirmed delivery. No DELETE (D22).
GRANT SELECT ON reports TO replica_app;
GRANT INSERT (patient_id, created_by_doctor_id, title, content) ON reports TO replica_app;
GRANT UPDATE (delivery_status, delivery_confirmed_at) ON reports TO replica_app;

-- Activity history: append and read own.
GRANT SELECT, INSERT ON audit_events TO replica_app;

-- Reference data (written only by the owner role).
GRANT SELECT ON roster_policy, model_versions, model_features, model_horizon_calibrations TO replica_app;

-- Forecasts: request and record. No DELETE.
GRANT SELECT ON prediction_runs TO replica_app;
GRANT INSERT (patient_id, model_version_id, requested_by_doctor_id, request_sha256) ON prediction_runs TO replica_app;
GRANT UPDATE (status, completed_at, error_message) ON prediction_runs TO replica_app;
GRANT SELECT, INSERT ON prediction_input_visits, prediction_input_values, prediction_static_inputs, predictions TO replica_app;
GRANT SELECT ON released_forecasts TO replica_app;

-- -----------------------------------------------------------------------------
-- Privileges for replica_backup (read-only; used with pg_dump --enable-row-security)
-- -----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO replica_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO replica_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO replica_backup;

-- -----------------------------------------------------------------------------
-- Row-level security (applies to replica_app and replica_backup; the owner bypasses it)
-- -----------------------------------------------------------------------------
ALTER TABLE doctors                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE patients                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_revisions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE visits                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_revisions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE follow_up_flags          ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events             ENABLE ROW LEVEL SECURITY;
ALTER TABLE prediction_runs          ENABLE ROW LEVEL SECURITY;
ALTER TABLE prediction_input_visits  ENABLE ROW LEVEL SECURITY;
ALTER TABLE prediction_input_values  ENABLE ROW LEVEL SECURITY;
ALTER TABLE prediction_static_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE predictions              ENABLE ROW LEVEL SECURITY;

-- doctors: any account's non-secret columns can be read (session lookup joins doctors);
-- only the signed-in doctor's own row can be updated.
CREATE POLICY doctors_read        ON doctors FOR SELECT TO replica_app USING (true);
CREATE POLICY doctors_update_self ON doctors FOR UPDATE TO replica_app
  USING (id = app_current_doctor_id()) WITH CHECK (id = app_current_doctor_id());

-- sessions: lookup by token hash; create only for an account allowed to sign in; revoke own.
CREATE POLICY sessions_read        ON sessions FOR SELECT TO replica_app USING (true);
CREATE POLICY sessions_insert_self ON sessions FOR INSERT TO replica_app
  WITH CHECK (doctor_id = app_current_doctor_id() AND app_doctor_may_sign_in(doctor_id));
CREATE POLICY sessions_revoke_self ON sessions FOR UPDATE TO replica_app
  USING (doctor_id = app_current_doctor_id()) WITH CHECK (doctor_id = app_current_doctor_id());

-- patients: own assigned patients only, and only after any required password change (D26).
-- Every other clinical policy reaches patients through app_owns_patient(), so the same gate
-- applies to visits, histories, flags, reports and forecasts.
CREATE POLICY patients_read_own   ON patients FOR SELECT TO replica_app
  USING (doctor_id = app_current_doctor_id() AND app_doctor_cleared());
CREATE POLICY patients_update_own ON patients FOR UPDATE TO replica_app
  USING (doctor_id = app_current_doctor_id() AND app_doctor_cleared())
  WITH CHECK (doctor_id = app_current_doctor_id());

CREATE POLICY patient_revisions_read_own ON patient_revisions FOR SELECT TO replica_app
  USING (app_owns_patient(patient_id));

-- visits
CREATE POLICY visits_read_own   ON visits FOR SELECT TO replica_app USING (app_owns_patient(patient_id));
CREATE POLICY visits_insert_own ON visits FOR INSERT TO replica_app
  WITH CHECK (app_owns_patient(patient_id) AND created_by_doctor_id = app_current_doctor_id());
CREATE POLICY visits_update_own ON visits FOR UPDATE TO replica_app
  USING (app_owns_patient(patient_id)) WITH CHECK (app_owns_patient(patient_id));

-- visit_revisions: readable for the owner of the visit's patient; no write policy (trigger writes as owner).
CREATE POLICY visit_revisions_read_own ON visit_revisions FOR SELECT TO replica_app
  USING (EXISTS (SELECT 1 FROM visits v WHERE v.id = visit_id));   -- visits' own policy limits this to own patients

-- follow_up_flags
CREATE POLICY flags_read_own   ON follow_up_flags FOR SELECT TO replica_app USING (app_owns_patient(patient_id));
CREATE POLICY flags_insert_own ON follow_up_flags FOR INSERT TO replica_app
  WITH CHECK (app_owns_patient(patient_id) AND flagged_by_doctor_id = app_current_doctor_id());
CREATE POLICY flags_update_own ON follow_up_flags FOR UPDATE TO replica_app
  USING (app_owns_patient(patient_id))
  WITH CHECK (app_owns_patient(patient_id)
              AND (resolved_by_doctor_id IS NULL OR resolved_by_doctor_id = app_current_doctor_id()));

-- reports
CREATE POLICY reports_read_own   ON reports FOR SELECT TO replica_app USING (app_owns_patient(patient_id));
CREATE POLICY reports_insert_own ON reports FOR INSERT TO replica_app
  WITH CHECK (app_owns_patient(patient_id) AND created_by_doctor_id = app_current_doctor_id());
CREATE POLICY reports_update_own ON reports FOR UPDATE TO replica_app
  USING (app_owns_patient(patient_id)) WITH CHECK (app_owns_patient(patient_id));

-- audit_events (also allowed while a password change is pending, so that change is logged)
CREATE POLICY audit_read_own   ON audit_events FOR SELECT TO replica_app USING (doctor_id = app_current_doctor_id());
CREATE POLICY audit_insert_own ON audit_events FOR INSERT TO replica_app WITH CHECK (doctor_id = app_current_doctor_id());

-- prediction_runs and their children
CREATE POLICY runs_read_own   ON prediction_runs FOR SELECT TO replica_app USING (app_owns_patient(patient_id));
CREATE POLICY runs_insert_own ON prediction_runs FOR INSERT TO replica_app
  WITH CHECK (app_owns_patient(patient_id) AND requested_by_doctor_id = app_current_doctor_id());
CREATE POLICY runs_update_own ON prediction_runs FOR UPDATE TO replica_app
  USING (app_owns_patient(patient_id)) WITH CHECK (app_owns_patient(patient_id));

CREATE POLICY input_visits_read_own    ON prediction_input_visits  FOR SELECT TO replica_app USING (app_owns_run(prediction_run_id));
CREATE POLICY input_visits_insert_own  ON prediction_input_visits  FOR INSERT TO replica_app WITH CHECK (app_owns_run(prediction_run_id));
CREATE POLICY input_values_read_own    ON prediction_input_values  FOR SELECT TO replica_app USING (app_owns_run(prediction_run_id));
CREATE POLICY input_values_insert_own  ON prediction_input_values  FOR INSERT TO replica_app WITH CHECK (app_owns_run(prediction_run_id));
CREATE POLICY static_inputs_read_own   ON prediction_static_inputs FOR SELECT TO replica_app USING (app_owns_run(prediction_run_id));
CREATE POLICY static_inputs_insert_own ON prediction_static_inputs FOR INSERT TO replica_app WITH CHECK (app_owns_run(prediction_run_id));
CREATE POLICY predictions_read_own     ON predictions              FOR SELECT TO replica_app USING (app_owns_run(prediction_run_id));
CREATE POLICY predictions_insert_own   ON predictions              FOR INSERT TO replica_app WITH CHECK (app_owns_run(prediction_run_id));

-- replica_backup: read every row of every RLS-protected table (pg_dump --enable-row-security).
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
  LOOP
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO replica_backup USING (true)', t || '_backup_read', t);
  END LOOP;
END
$$;

COMMIT;

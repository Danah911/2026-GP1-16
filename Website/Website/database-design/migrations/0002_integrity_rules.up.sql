-- =============================================================================
-- REPLICA · Migration 0002 · Cross-row integrity rules (triggers)
-- STATUS: PROPOSED (revision 3.1) — NOT APPLIED. Requires 0001. Apply to both databases.
-- These rules cannot be expressed as simple CHECK constraints because they
-- depend on "today" (Asia/Riyadh) or on other rows. The website validates the
-- same rules; the database is the final safeguard.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Request identity. The backend sets it at the start of every transaction, AFTER
-- validating the session cookie:
--   SELECT set_config('replica.current_doctor_id', $1, true);   -- true = transaction-local
-- Transaction-local settings are safe with Neon's pooled (transaction-mode) connections.
-- Used by the visit-correction audit trail (below) and row-level security (0004).
-- -----------------------------------------------------------------------------
CREATE FUNCTION app_current_doctor_id() RETURNS bigint
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('replica.current_doctor_id', true), '')::bigint $$;

-- -----------------------------------------------------------------------------
-- Synthetic / clinical separation (decision D11).
-- Synthetic project data lives ONLY in the database named 'replica_synthetic'; clinical data lives
-- ONLY in any other database (neondb). current_database() cannot be spoofed by
-- application input, so a misconfigured connection string cannot mix the two.
-- -----------------------------------------------------------------------------
CREATE FUNCTION is_synthetic_database() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT current_database() = 'replica_synthetic' $$;

CREATE FUNCTION doctors_enforce_workspace() RETURNS trigger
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

CREATE TRIGGER doctors_enforce_workspace
  BEFORE INSERT OR UPDATE ON doctors
  FOR EACH ROW EXECUTE FUNCTION doctors_enforce_workspace();

-- -----------------------------------------------------------------------------
-- Fixed roster (decision D17).
-- Doctors and patients are created ONLY by the provisioning script, which opts in with:
--   SET LOCAL replica.roster_provisioning = 'on';
-- They are never deleted (no_delete_guard below, D22).
-- This is a guard against accidental code paths (including the owner role).
-- The security boundary is 0004: the application role has no INSERT/DELETE
-- privilege on these tables and cannot change ownership.
-- -----------------------------------------------------------------------------
CREATE FUNCTION roster_provisioning_active() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT coalesce(current_setting('replica.roster_provisioning', true), '') = 'on' $$;

CREATE FUNCTION roster_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT roster_provisioning_active() THEN
    RAISE EXCEPTION '% on % is not allowed: the doctor/patient roster is fixed.', TG_OP, TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER doctors_roster_guard  BEFORE INSERT ON doctors
  FOR EACH ROW EXECUTE FUNCTION roster_guard();
CREATE TRIGGER patients_roster_guard BEFORE INSERT ON patients
  FOR EACH ROW EXECUTE FUNCTION roster_guard();

-- -----------------------------------------------------------------------------
-- No hard deletion of project records (decision D22, refined by D27).
-- Clinical and project tables (doctors, patients, visits, flags, reports, both
-- revision histories, activity history, roster policy) refuse row DELETE and
-- TRUNCATE for every role, including the owner. Removing such data would require
-- deliberately dropping these triggers (DDL) in a reviewed migration.
-- 0003 attaches the same guard to the forecast tables.
-- NOT guarded: sessions — a technical record with its own retention policy (D27,
-- purge_stale_sessions in 0004).
-- -----------------------------------------------------------------------------
CREATE FUNCTION no_delete_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: REPLICA records are never deleted.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['doctors', 'patients', 'patient_revisions', 'visits', 'follow_up_flags', 'reports',
                           'audit_events', 'roster_policy', 'visit_revisions'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION no_delete_guard()',
                   t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION no_delete_guard()',
                   t || '_no_truncate', t);
  END LOOP;
END
$$;

-- Sessions are revoked, not deleted; a revoked session stays revoked and its identity is fixed.
CREATE FUNCTION sessions_validate() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.token_hash, NEW.doctor_id, NEW.created_at, NEW.expires_at)
     IS DISTINCT FROM (OLD.token_hash, OLD.doctor_id, OLD.created_at, OLD.expires_at)
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'A session can only be revoked once; its other fields are fixed.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER sessions_validate BEFORE UPDATE ON sessions
  FOR EACH ROW EXECUTE FUNCTION sessions_validate();

-- Account identity cannot be changed after provisioning.
CREATE FUNCTION doctors_identity_immutable() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.id, NEW.email, NEW.account_type, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.email, OLD.account_type, OLD.created_at)
     AND NOT roster_provisioning_active() THEN
    RAISE EXCEPTION 'Doctor email and account type are fixed.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER doctors_identity_immutable BEFORE UPDATE ON doctors
  FOR EACH ROW EXECUTE FUNCTION doctors_identity_immutable();

-- -----------------------------------------------------------------------------
-- Password lifecycle (decision D26).
--   * Administrator (owner role) sets a password -> activation or reset: the doctor must
--     change it at next sign-in, and the temporary password expires after 72 hours.
--   * Doctor changes own password through the website (replica_app) -> requirement cleared.
--   * Administrator sets password_hash to NULL -> sign-in disabled.
-- The website cannot set these state columns itself (no privilege, and refused here).
-- -----------------------------------------------------------------------------
CREATE FUNCTION doctors_password_lifecycle() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  by_application boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'replica_app')
                            AND pg_has_role(current_user, 'replica_app', 'USAGE');
BEGIN
  IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
    IF by_application THEN
      IF NEW.password_hash IS NULL THEN
        RAISE EXCEPTION 'The website cannot remove a password.' USING ERRCODE = 'insufficient_privilege';
      END IF;
      NEW.password_change_required := false;
      NEW.password_expires_at      := NULL;
    ELSIF NEW.password_hash IS NULL THEN
      NEW.password_change_required := false;     -- administrator disabled sign-in
      NEW.password_expires_at      := NULL;
    ELSE
      NEW.password_change_required := true;      -- administrator activation or reset
      NEW.password_expires_at      := now() + interval '72 hours';
    END IF;
    NEW.password_changed_at := now();
  ELSIF by_application
        AND (NEW.password_change_required, NEW.password_expires_at, NEW.password_changed_at)
            IS DISTINCT FROM (OLD.password_change_required, OLD.password_expires_at, OLD.password_changed_at) THEN
    RAISE EXCEPTION 'Password state is managed by the database.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER doctors_password_lifecycle BEFORE UPDATE ON doctors
  FOR EACH ROW EXECUTE FUNCTION doctors_password_lifecycle();

-- Compares the actual roster with roster_policy. Returns one row per problem; empty = compliant.
CREATE FUNCTION roster_violations() RETURNS TABLE (problem text)
LANGUAGE sql STABLE
AS $$
  WITH policy AS (SELECT expected_doctors, patients_per_doctor FROM roster_policy),
       per_doctor AS (
         SELECT d.id, d.email, count(p.id) AS patients
         FROM doctors d LEFT JOIN patients p ON p.doctor_id = d.id
         GROUP BY d.id, d.email)
  SELECT 'No roster_policy row has been provisioned.'
  WHERE NOT EXISTS (SELECT 1 FROM policy)
  UNION ALL
  SELECT format('Expected %s doctors, found %s.', p.expected_doctors, (SELECT count(*) FROM doctors))
  FROM policy p WHERE (SELECT count(*) FROM doctors) <> p.expected_doctors
  UNION ALL
  SELECT format('Doctor %s has %s patients, expected %s.', d.email, d.patients, p.patients_per_doctor)
  FROM per_doctor d CROSS JOIN policy p WHERE d.patients <> p.patients_per_doctor
$$;

-- -----------------------------------------------------------------------------
-- Ownership: the acting doctor must own the patient (single-owner model).
-- Relax this if shared clinical teams are introduced later (decision D6).
-- -----------------------------------------------------------------------------
CREATE FUNCTION assert_patient_owner(p_patient_id bigint, p_doctor_id bigint) RETURNS void
LANGUAGE plpgsql STABLE
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM patients WHERE id = p_patient_id AND doctor_id = p_doctor_id) THEN
    RAISE EXCEPTION 'Doctor % does not own patient %', p_doctor_id, p_patient_id
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- patients: dates not in the future; baseline not later than first visit
-- -----------------------------------------------------------------------------
CREATE FUNCTION patients_validate() RETURNS trigger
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

  -- Fixed assignment (D17): no reassignment, and the patient ID code is the record's identity.
  IF TG_OP = 'UPDATE' AND NEW.doctor_id <> OLD.doctor_id THEN
    RAISE EXCEPTION 'Patients cannot be reassigned to another doctor.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.reference, NEW.public_id, NEW.created_at) IS DISTINCT FROM (OLD.reference, OLD.public_id, OLD.created_at) THEN
    RAISE EXCEPTION 'Patient ID code and identifiers cannot be changed.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Synthetic patients are visibly marked; clinical references may not imitate them (D11).
  IF is_synthetic_database() AND NEW.reference NOT LIKE 'SYN-%' THEN
    RAISE EXCEPTION 'Synthetic patient references must start with SYN-.' USING ERRCODE = 'check_violation';
  ELSIF NOT is_synthetic_database() AND NEW.reference LIKE 'SYN-%' THEN
    RAISE EXCEPTION 'The SYN- prefix is reserved for the replica_synthetic database.' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER patients_validate
  BEFORE INSERT OR UPDATE ON patients
  FOR EACH ROW EXECUTE FUNCTION patients_validate();

-- -----------------------------------------------------------------------------
-- visits: date not in the future, not before baseline; creator owns patient
-- -----------------------------------------------------------------------------
CREATE FUNCTION visits_validate() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  patient_baseline date;
BEGIN
  IF NEW.visit_date > replica_today() THEN
    RAISE EXCEPTION 'Visit date cannot be in the future.' USING ERRCODE = 'check_violation';
  END IF;

  -- FOR SHARE serialises against a concurrent baseline_date update on the same patient.
  SELECT baseline_date INTO patient_baseline FROM patients WHERE id = NEW.patient_id FOR SHARE;
  IF patient_baseline IS NOT NULL AND NEW.visit_date < patient_baseline THEN
    RAISE EXCEPTION 'The visit cannot be before the patient''s baseline date.' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM assert_patient_owner(NEW.patient_id, NEW.created_by_doctor_id);
  ELSIF NEW.patient_id <> OLD.patient_id OR NEW.created_by_doctor_id <> OLD.created_by_doctor_id
        OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'A visit cannot be moved to another patient or re-attributed.' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER visits_validate
  BEFORE INSERT OR UPDATE ON visits
  FOR EACH ROW EXECUTE FUNCTION visits_validate();

-- -----------------------------------------------------------------------------
-- Visit corrections with an audit trail (decision D23, your answer to Q26).
-- Every UPDATE that changes a clinical field of a visit must:
--   * be made by the signed-in doctor who owns the patient (replica.current_doctor_id), and
--   * carry a reason in visits.correction_reason.
-- The previous values, author, time and reason are written to visit_revisions, and
-- correction_reason is cleared again. SECURITY DEFINER so that the application role
-- can trigger the history row but cannot write or forge history rows itself.
-- If any later rule rejects the correction, the history row is rolled back with it.
-- -----------------------------------------------------------------------------
CREATE FUNCTION visits_record_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor        bigint := app_current_doctor_id();
  next_number  integer;
  changed      text[] := ARRAY[]::text[];
BEGIN
  IF NEW.visit_date        IS DISTINCT FROM OLD.visit_date        THEN changed := array_append(changed, 'visit_date');        END IF;
  IF NEW.visit_code        IS DISTINCT FROM OLD.visit_code        THEN changed := array_append(changed, 'visit_code');        END IF;
  IF NEW.cdr_memory        IS DISTINCT FROM OLD.cdr_memory        THEN changed := array_append(changed, 'cdr_memory');        END IF;
  IF NEW.cdr_orientation   IS DISTINCT FROM OLD.cdr_orientation   THEN changed := array_append(changed, 'cdr_orientation');   END IF;
  IF NEW.cdr_judgment      IS DISTINCT FROM OLD.cdr_judgment      THEN changed := array_append(changed, 'cdr_judgment');      END IF;
  IF NEW.cdr_community     IS DISTINCT FROM OLD.cdr_community     THEN changed := array_append(changed, 'cdr_community');     END IF;
  IF NEW.cdr_home          IS DISTINCT FROM OLD.cdr_home          THEN changed := array_append(changed, 'cdr_home');          END IF;
  IF NEW.cdr_personal_care IS DISTINCT FROM OLD.cdr_personal_care THEN changed := array_append(changed, 'cdr_personal_care'); END IF;
  IF NEW.cdr_sb            IS DISTINCT FROM OLD.cdr_sb            THEN changed := array_append(changed, 'cdr_sb');            END IF;
  IF NEW.mmse              IS DISTINCT FROM OLD.mmse              THEN changed := array_append(changed, 'mmse');              END IF;
  IF NEW.adas_cog13        IS DISTINCT FROM OLD.adas_cog13        THEN changed := array_append(changed, 'adas_cog13');        END IF;
  IF NEW.faq               IS DISTINCT FROM OLD.faq               THEN changed := array_append(changed, 'faq');               END IF;
  IF NEW.npi_total         IS DISTINCT FROM OLD.npi_total         THEN changed := array_append(changed, 'npi_total');         END IF;
  IF NEW.clinician_notes   IS DISTINCT FROM OLD.clinician_notes   THEN changed := array_append(changed, 'clinician_notes');   END IF;

  IF cardinality(changed) = 0 THEN
    NEW.correction_reason := NULL;           -- nothing clinical changed: no revision needed
    RETURN NEW;
  END IF;

  IF actor IS NULL THEN
    RAISE EXCEPTION 'A visit correction must be made by a signed-in doctor.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM assert_patient_owner(OLD.patient_id, actor);
  IF NEW.correction_reason IS NULL OR btrim(NEW.correction_reason) = '' THEN
    RAISE EXCEPTION 'A reason is required to correct a recorded visit.' USING ERRCODE = 'check_violation';
  END IF;

  SELECT coalesce(max(revision_number), 0) + 1 INTO next_number
  FROM visit_revisions WHERE visit_id = OLD.id;      -- the visit row is locked by this UPDATE

  INSERT INTO visit_revisions (
    visit_id, revision_number, corrected_by_doctor_id, correction_reason, changed_fields,
    previous_visit_date, previous_visit_code, previous_cdr_memory, previous_cdr_orientation, previous_cdr_judgment,
    previous_cdr_community, previous_cdr_home, previous_cdr_personal_care, previous_cdr_sb, previous_mmse,
    previous_adas_cog13, previous_faq, previous_npi_total, previous_clinician_notes, previous_updated_at)
  VALUES (
    OLD.id, next_number, actor, btrim(NEW.correction_reason), changed,
    OLD.visit_date, OLD.visit_code, OLD.cdr_memory, OLD.cdr_orientation, OLD.cdr_judgment,
    OLD.cdr_community, OLD.cdr_home, OLD.cdr_personal_care, OLD.cdr_sb, OLD.mmse,
    OLD.adas_cog13, OLD.faq, OLD.npi_total, OLD.clinician_notes, OLD.updated_at);

  NEW.correction_reason := NULL;
  RETURN NEW;
END
$$;

-- Fires before visits_set_updated_at and visits_validate (triggers run in name order);
-- the whole statement, including the history row, fails if visits_validate rejects it.
CREATE TRIGGER visits_record_revision
  BEFORE UPDATE ON visits
  FOR EACH ROW EXECUTE FUNCTION visits_record_revision();

-- A recorded visit always records the clinical values given at insert time; a reason is
-- only meaningful for corrections.
CREATE FUNCTION visits_no_reason_on_insert() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.correction_reason := NULL;
  RETURN NEW;
END
$$;

CREATE TRIGGER visits_no_reason_on_insert
  BEFORE INSERT ON visits
  FOR EACH ROW EXECUTE FUNCTION visits_no_reason_on_insert();

-- History rows can never be changed (and never deleted: no_delete_guard).
CREATE FUNCTION no_update_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Rows in % are append-only.', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER visit_revisions_no_update
  BEFORE UPDATE ON visit_revisions
  FOR EACH ROW EXECUTE FUNCTION no_update_guard();

-- -----------------------------------------------------------------------------
-- Patient clinical-detail history (decision D28).
-- Every UPDATE that changes an editable patient field (condition, birth date, gender,
-- education, APOE e4, phone, baseline, trajectory label, history, medications,
-- allergies, care plan) must come from the signed-in doctor who owns the patient.
-- The previous values, changed field names, author, time and optional note
-- (patients.change_note) go to patient_revisions. SECURITY DEFINER for the same
-- reason as visits_record_revision: the website can cause history, never write it.
-- -----------------------------------------------------------------------------
CREATE FUNCTION patients_record_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor        bigint := app_current_doctor_id();
  next_number  integer;
  changed      text[] := ARRAY[]::text[];
BEGIN
  IF NEW.recorded_condition        IS DISTINCT FROM OLD.recorded_condition        THEN changed := array_append(changed, 'recorded_condition');        END IF;
  IF NEW.date_of_birth             IS DISTINCT FROM OLD.date_of_birth             THEN changed := array_append(changed, 'date_of_birth');             END IF;
  IF NEW.gender                    IS DISTINCT FROM OLD.gender                    THEN changed := array_append(changed, 'gender');                    END IF;
  IF NEW.education_years           IS DISTINCT FROM OLD.education_years           THEN changed := array_append(changed, 'education_years');           END IF;
  IF NEW.apoe4_allele_count        IS DISTINCT FROM OLD.apoe4_allele_count        THEN changed := array_append(changed, 'apoe4_allele_count');        END IF;
  IF NEW.contact_phone             IS DISTINCT FROM OLD.contact_phone             THEN changed := array_append(changed, 'contact_phone');             END IF;
  IF NEW.baseline_date             IS DISTINCT FROM OLD.baseline_date             THEN changed := array_append(changed, 'baseline_date');             END IF;
  IF NEW.trajectory_classification IS DISTINCT FROM OLD.trajectory_classification THEN changed := array_append(changed, 'trajectory_classification'); END IF;
  IF NEW.clinical_history          IS DISTINCT FROM OLD.clinical_history          THEN changed := array_append(changed, 'clinical_history');          END IF;
  IF NEW.medications               IS DISTINCT FROM OLD.medications               THEN changed := array_append(changed, 'medications');               END IF;
  IF NEW.allergies                 IS DISTINCT FROM OLD.allergies                 THEN changed := array_append(changed, 'allergies');                 END IF;
  IF NEW.care_plan                 IS DISTINCT FROM OLD.care_plan                 THEN changed := array_append(changed, 'care_plan');                 END IF;

  IF cardinality(changed) = 0 THEN
    NEW.change_note := NULL;
    RETURN NEW;
  END IF;

  IF actor IS NULL THEN
    RAISE EXCEPTION 'Patient details can only be changed by a signed-in doctor.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM assert_patient_owner(OLD.id, actor);

  SELECT coalesce(max(revision_number), 0) + 1 INTO next_number
  FROM patient_revisions WHERE patient_id = OLD.id;   -- the patient row is locked by this UPDATE

  INSERT INTO patient_revisions (
    patient_id, revision_number, changed_by_doctor_id, changed_fields, change_note,
    previous_recorded_condition, previous_date_of_birth, previous_gender, previous_education_years,
    previous_apoe4_allele_count, previous_contact_phone, previous_baseline_date,
    previous_trajectory_classification, previous_clinical_history, previous_medications,
    previous_allergies, previous_care_plan, previous_updated_at)
  VALUES (
    OLD.id, next_number, actor, changed, nullif(btrim(NEW.change_note), ''),
    OLD.recorded_condition, OLD.date_of_birth, OLD.gender, OLD.education_years,
    OLD.apoe4_allele_count, OLD.contact_phone, OLD.baseline_date,
    OLD.trajectory_classification, OLD.clinical_history, OLD.medications,
    OLD.allergies, OLD.care_plan, OLD.updated_at);

  NEW.change_note := NULL;
  RETURN NEW;
END
$$;

-- Name order: patients_record_revision fires before patients_set_updated_at and
-- patients_validate; a rejected edit rolls back its history row too.
CREATE TRIGGER patients_record_revision
  BEFORE UPDATE ON patients
  FOR EACH ROW EXECUTE FUNCTION patients_record_revision();

CREATE TRIGGER patient_revisions_no_update
  BEFORE UPDATE ON patient_revisions
  FOR EACH ROW EXECUTE FUNCTION no_update_guard();

-- -----------------------------------------------------------------------------
-- follow_up_flags: flagging/resolving doctor owns the patient
-- -----------------------------------------------------------------------------
CREATE FUNCTION follow_up_flags_validate() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM assert_patient_owner(NEW.patient_id, NEW.flagged_by_doctor_id);
  ELSIF NEW.patient_id <> OLD.patient_id OR NEW.flagged_by_doctor_id <> OLD.flagged_by_doctor_id
        OR NEW.flagged_at <> OLD.flagged_at THEN
    RAISE EXCEPTION 'Flag patient and author cannot be changed.' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.resolved_by_doctor_id IS NOT NULL
     AND NEW.resolved_by_doctor_id IS DISTINCT FROM OLD.resolved_by_doctor_id THEN
    PERFORM assert_patient_owner(NEW.patient_id, NEW.resolved_by_doctor_id);
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.resolved_at IS NOT NULL AND NEW.reason <> OLD.reason THEN
    RAISE EXCEPTION 'A resolved flag cannot be edited.' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER follow_up_flags_validate
  BEFORE INSERT OR UPDATE ON follow_up_flags
  FOR EACH ROW EXECUTE FUNCTION follow_up_flags_validate();

-- -----------------------------------------------------------------------------
-- reports: creator owns patient; snapshot fields are immutable after creation.
-- Only the delivery status may change (and only by a confirmed delivery).
-- Reports cannot be deleted (no_delete_guard, D22; the website's "Delete report" is removed).
-- -----------------------------------------------------------------------------
CREATE FUNCTION reports_protect_snapshot() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM assert_patient_owner(NEW.patient_id, NEW.created_by_doctor_id);
    RETURN NEW;
  END IF;

  IF NEW.patient_id           <> OLD.patient_id
  OR NEW.created_by_doctor_id <> OLD.created_by_doctor_id
  OR NEW.title                <> OLD.title
  OR NEW.content              <> OLD.content
  OR NEW.created_at           <> OLD.created_at THEN
    RAISE EXCEPTION 'Report snapshots are immutable; create a new report instead.' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER reports_protect_snapshot
  BEFORE INSERT OR UPDATE ON reports
  FOR EACH ROW EXECUTE FUNCTION reports_protect_snapshot();

-- -----------------------------------------------------------------------------
-- audit_events: append-only (no UPDATE here; no DELETE via no_delete_guard).
-- -----------------------------------------------------------------------------
CREATE FUNCTION audit_events_no_update() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Activity history rows cannot be modified.' USING ERRCODE = 'check_violation';
END
$$;

CREATE TRIGGER audit_events_no_update
  BEFORE UPDATE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_no_update();

COMMIT;

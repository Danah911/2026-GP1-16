-- =============================================================================
-- REPLICA · One-time identity relabelling to REPLICA Clinic (revision 5)
--
-- Run ONCE, as the owner role, in the database replica_clinic (renamed from
-- replica_synthetic), after migration 0005. One transaction: all or nothing.
--
-- Changes ONLY identifiers and development labels. Nothing is deleted or re-seeded:
--   doctors   email, display_name, clinic
--   patients  reference (SYN-A01 -> REP-0001 … SYN-E10 -> REP-0050), clinical_history
--             (removes the "Synthetic project case (fictional). " prefix)
--   visits    visit_code (SYN-A01-V1 -> REP-0001-V1)
--   reports   title and content of the 5 seeded snapshots (same three substitutions)
-- Every old and new value is written to identity_migration_log first.
-- Unchanged: all ids and public_id UUIDs, created_at/updated_at, every clinical value,
-- flags, sessions, revisions, audit events, model and forecast tables, grants and policies.
--
-- Triggers paused for this transaction only (re-enabled and verified before COMMIT):
--   history triggers (a relabel is not a clinical correction), set_updated_at (keeps the
--   clinical timeline), patients_validate (reference lock), reports_protect_snapshot.
--   doctors_identity_immutable is passed with replica.roster_provisioning; the workspace
--   guard stays active and checks every new login.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_database() <> 'replica_clinic' THEN
    RAISE EXCEPTION 'Refused: run this in replica_clinic, not %.', current_database();
  END IF;
  IF NOT is_synthetic_database() OR to_regclass('identity_migration_log') IS NULL THEN
    RAISE EXCEPTION 'Refused: apply migration 0005 first.';
  END IF;
  IF EXISTS (SELECT 1 FROM identity_migration_log WHERE migration = 'replica-clinic-identity') THEN
    RAISE EXCEPTION 'Refused: this relabelling has already been applied.';
  END IF;
  IF (SELECT count(*) FROM doctors) <> 5 OR (SELECT count(*) FROM patients) <> 50
     OR EXISTS (SELECT 1 FROM doctors WHERE email !~ '^doctor\.[a-e]@synthetic\.invalid$')
     OR EXISTS (SELECT 1 FROM patients WHERE reference !~ '^SYN-[A-E](0[1-9]|10)$')
     OR EXISTS (SELECT 1 FROM patients p JOIN doctors d ON d.id = p.doctor_id
                WHERE lower(substr(p.reference, 5, 1)) <> substr(d.email, 8, 1))
     OR EXISTS (SELECT 1 FROM visits v JOIN patients p ON p.id = v.patient_id
                WHERE v.visit_code !~ '^SYN-[A-E][0-9]{2}-V[0-9]+$' OR substr(v.visit_code, 1, 7) <> p.reference) THEN
    RAISE EXCEPTION 'Refused: the roster is not in the expected revision-4 state.';
  END IF;
END
$$;

SET LOCAL replica.roster_provisioning = 'on';

CREATE TEMP TABLE doctor_map (old_email text PRIMARY KEY, new_email text NOT NULL, new_name text NOT NULL) ON COMMIT DROP;
INSERT INTO doctor_map VALUES
  ('doctor.a@synthetic.invalid', 'ahmed.alharbi@replica.local',    'Dr. Ahmed Alharbi'),
  ('doctor.b@synthetic.invalid', 'sara.alqahtani@replica.local',   'Dr. Sara Alqahtani'),
  ('doctor.c@synthetic.invalid', 'khalid.alotaibi@replica.local',  'Dr. Khalid Alotaibi'),
  ('doctor.d@synthetic.invalid', 'nora.alghamdi@replica.local',    'Dr. Nora Alghamdi'),
  ('doctor.e@synthetic.invalid', 'faisal.almutairi@replica.local', 'Dr. Faisal Almutairi');

CREATE TEMP TABLE patient_map ON COMMIT DROP AS
SELECT id, reference AS old_ref,
       'REP-' || lpad(((ascii(substr(reference, 5, 1)) - 65) * 10 + substr(reference, 6, 2)::int)::text, 4, '0') AS new_ref
FROM patients;

-- 1. Log every change (old and new value) before making it.
INSERT INTO identity_migration_log (migration, table_name, row_id, public_id, column_name, old_value, new_value)
SELECT 'replica-clinic-identity', 'doctors', d.id, NULL, c.col, c.old, c.new
FROM doctors d JOIN doctor_map m ON m.old_email = d.email
CROSS JOIN LATERAL (VALUES ('email', d.email, m.new_email), ('display_name', d.display_name, m.new_name),
                           ('clinic', d.clinic, 'REPLICA Clinic')) AS c(col, old, new)
WHERE c.old IS DISTINCT FROM c.new
ORDER BY d.id, c.col;

INSERT INTO identity_migration_log (migration, table_name, row_id, public_id, column_name, old_value, new_value)
SELECT 'replica-clinic-identity', 'patients', p.id, p.public_id, c.col, c.old, c.new
FROM patients p JOIN patient_map m ON m.id = p.id
CROSS JOIN LATERAL (VALUES ('reference', p.reference, m.new_ref),
       ('clinical_history', p.clinical_history, regexp_replace(p.clinical_history, '^Synthetic project case \(fictional\)\. ', ''))) AS c(col, old, new)
WHERE c.old IS DISTINCT FROM c.new
ORDER BY p.id, c.col;

INSERT INTO identity_migration_log (migration, table_name, row_id, public_id, column_name, old_value, new_value)
SELECT 'replica-clinic-identity', 'visits', v.id, v.public_id, 'visit_code', v.visit_code, m.new_ref || substr(v.visit_code, 8)
FROM visits v JOIN patient_map m ON m.id = v.patient_id
ORDER BY v.id;

CREATE TEMP TABLE report_map ON COMMIT DROP AS
SELECT r.id, r.public_id, r.title AS old_title, r.content AS old_content,
       replace(r.title, m.old_ref, m.new_ref) AS new_title,
       replace(replace(replace(r.content, 'REPLICA — SYNTHETIC PROJECT RECORD (FICTIONAL)', 'REPLICA Clinic'),
                       'Synthetic project case (fictional). ', ''), m.old_ref, m.new_ref) AS new_content
FROM reports r JOIN patient_map m ON m.id = r.patient_id;

INSERT INTO identity_migration_log (migration, table_name, row_id, public_id, column_name, old_value, new_value)
SELECT 'replica-clinic-identity', 'reports', id, public_id, c.col, c.old, c.new
FROM report_map CROSS JOIN LATERAL (VALUES ('title', old_title, new_title), ('content', old_content, new_content)) AS c(col, old, new)
WHERE c.old IS DISTINCT FROM c.new
ORDER BY id, c.col;

-- 2. Apply the changes with only the listed triggers paused.
ALTER TABLE doctors  DISABLE TRIGGER doctors_set_updated_at;
ALTER TABLE patients DISABLE TRIGGER patients_validate;
ALTER TABLE patients DISABLE TRIGGER patients_record_revision;
ALTER TABLE patients DISABLE TRIGGER patients_set_updated_at;
ALTER TABLE visits   DISABLE TRIGGER visits_record_revision;
ALTER TABLE visits   DISABLE TRIGGER visits_set_updated_at;
ALTER TABLE reports  DISABLE TRIGGER reports_protect_snapshot;

UPDATE doctors d SET email = m.new_email, display_name = m.new_name, clinic = 'REPLICA Clinic'
FROM doctor_map m WHERE d.email = m.old_email;

UPDATE patients p SET reference = m.new_ref,
       clinical_history = regexp_replace(p.clinical_history, '^Synthetic project case \(fictional\)\. ', '')
FROM patient_map m WHERE m.id = p.id;

UPDATE visits v SET visit_code = m.new_ref || substr(v.visit_code, 8)
FROM patient_map m WHERE m.id = v.patient_id;

UPDATE reports r SET title = x.new_title, content = x.new_content FROM report_map x WHERE x.id = r.id;

ALTER TABLE doctors  ENABLE TRIGGER doctors_set_updated_at;
ALTER TABLE patients ENABLE TRIGGER patients_validate;
ALTER TABLE patients ENABLE TRIGGER patients_record_revision;
ALTER TABLE patients ENABLE TRIGGER patients_set_updated_at;
ALTER TABLE visits   ENABLE TRIGGER visits_record_revision;
ALTER TABLE visits   ENABLE TRIGGER visits_set_updated_at;
ALTER TABLE reports  ENABLE TRIGGER reports_protect_snapshot;

-- 3. Post-conditions: abort (and roll back everything) unless all hold.
DO $$
DECLARE
  problems text;
BEGIN
  SELECT string_agg(problem, ' ') INTO problems FROM roster_violations();
  IF problems IS NOT NULL THEN RAISE EXCEPTION 'Roster check failed: %', problems; END IF;
  IF (SELECT array_agg(email ORDER BY id) FROM doctors) IS DISTINCT FROM ARRAY['ahmed.alharbi@replica.local', 'sara.alqahtani@replica.local',
       'khalid.alotaibi@replica.local', 'nora.alghamdi@replica.local', 'faisal.almutairi@replica.local'] THEN
    RAISE EXCEPTION 'Doctor logins are not as expected.';
  END IF;
  IF (SELECT array_agg(reference ORDER BY reference) FROM patients)
     IS DISTINCT FROM (SELECT array_agg('REP-' || lpad(n::text, 4, '0') ORDER BY n) FROM generate_series(1, 50) n) THEN
    RAISE EXCEPTION 'Patient references are not exactly REP-0001 … REP-0050.';
  END IF;
  IF EXISTS (SELECT 1 FROM patients p JOIN doctors d ON d.id = p.doctor_id
             WHERE (substr(p.reference, 5)::int - 1) / 10 + 1 <> d.id) THEN
    RAISE EXCEPTION 'A patient reference does not match its doctor''s block of ten.';
  END IF;
  IF EXISTS (SELECT 1 FROM visits v JOIN patients p ON p.id = v.patient_id WHERE v.visit_code !~ ('^' || p.reference || '-V[0-9]+$')) THEN
    RAISE EXCEPTION 'A visit code does not match its patient reference.';
  END IF;
  IF EXISTS (SELECT 1 FROM doctors WHERE concat_ws(' ', email, display_name, clinic, specialty) ~* '(synthetic|fictional|SYN-|\.invalid|demo)')
     OR EXISTS (SELECT 1 FROM patients WHERE concat_ws(' ', reference, recorded_condition, clinical_history, medications, allergies, care_plan, contact_phone) ~* '(synthetic|fictional|SYN-|\.invalid|demo)')
     OR EXISTS (SELECT 1 FROM visits WHERE concat_ws(' ', visit_code, clinician_notes) ~* '(synthetic|fictional|SYN-|\.invalid|demo)')
     OR EXISTS (SELECT 1 FROM follow_up_flags WHERE reason ~* '(synthetic|fictional|SYN-|\.invalid|demo)')
     OR EXISTS (SELECT 1 FROM reports WHERE concat_ws(' ', title, content) ~* '(synthetic|fictional|SYN-|\.invalid|demo)') THEN
    RAISE EXCEPTION 'A development label remains in a record shown to doctors.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
             WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND t.tgenabled <> 'O') THEN
    RAISE EXCEPTION 'A trigger is not enabled.';
  END IF;
  IF (SELECT count(*) FROM identity_migration_log WHERE migration = 'replica-clinic-identity') <> 349 THEN
    RAISE EXCEPTION 'Expected 349 logged changes, found %.', (SELECT count(*) FROM identity_migration_log WHERE migration = 'replica-clinic-identity');
  END IF;
  IF EXISTS (SELECT 1 FROM patient_revisions) OR EXISTS (SELECT 1 FROM visit_revisions) THEN
    RAISE EXCEPTION 'The relabelling must not create clinical history rows.';
  END IF;
END
$$;

COMMIT;

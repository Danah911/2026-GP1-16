-- REPLICA · revision 5 identity migration · verification queries (read-only)
-- Query 1 (INVARIANTS): must return identical values before and after the relabelling.
-- It covers everything except the relabelled columns: ids, UUIDs, timestamps, every clinical value,
-- flags, sessions, history, activity and model/forecast tables.
SELECT 'inv.doctors' AS item, count(*)::text || ':' || md5(string_agg(concat_ws('~', id, account_type, specialty, password_hash, password_change_required,
         password_expires_at, password_changed_at, created_at, updated_at), '|' ORDER BY id)) AS value FROM doctors
UNION ALL SELECT 'inv.patients', count(*)::text || ':' || md5(string_agg(concat_ws('~', id, public_id, doctor_id, recorded_condition, date_of_birth, gender,
         education_years, apoe4_allele_count, contact_phone, baseline_date, trajectory_classification, medications, allergies, care_plan,
         created_at, updated_at), '|' ORDER BY id)) FROM patients
UNION ALL SELECT 'inv.visits', count(*)::text || ':' || md5(string_agg(concat_ws('~', id, public_id, patient_id, visit_date, cdr_memory, cdr_orientation,
         cdr_judgment, cdr_community, cdr_home, cdr_personal_care, cdr_sb, mmse, adas_cog13, faq, npi_total, clinician_notes,
         created_by_doctor_id, created_at, updated_at), '|' ORDER BY id)) FROM visits
UNION ALL SELECT 'inv.follow_up_flags', count(*)::text || ':' || md5(coalesce(string_agg(t::text, '|' ORDER BY id), '')) FROM follow_up_flags t
UNION ALL SELECT 'inv.reports', count(*)::text || ':' || md5(string_agg(concat_ws('~', id, public_id, patient_id, created_by_doctor_id, delivery_status,
         delivery_confirmed_at, created_at), '|' ORDER BY id)) FROM reports
UNION ALL SELECT 'inv.other_rows', format('sessions=%s patient_rev=%s visit_rev=%s audit=%s models=%s runs=%s predictions=%s roster_policy=%s',
         (SELECT count(*) FROM sessions), (SELECT count(*) FROM patient_revisions), (SELECT count(*) FROM visit_revisions),
         (SELECT count(*) FROM audit_events), (SELECT count(*) FROM model_versions), (SELECT count(*) FROM prediction_runs),
         (SELECT count(*) FROM predictions), (SELECT md5(t::text) FROM roster_policy t));

-- Query 2 (CONTENT): the relabelled columns. Equal on every branch after migration, and equal to a
-- fresh provisioning with seed/replica_clinic_roster.sql made on the same calendar day.
SELECT 'content.doctors' AS item, md5(string_agg(concat_ws('~', id, account_type, display_name, email, clinic, specialty), '|' ORDER BY id)) AS value FROM doctors
UNION ALL SELECT 'content.patients', md5(string_agg(concat_ws('~', id, doctor_id, reference, recorded_condition, date_of_birth, gender, education_years,
         apoe4_allele_count, baseline_date, trajectory_classification, clinical_history, medications, allergies, care_plan), '|' ORDER BY id)) FROM patients
UNION ALL SELECT 'content.visits', md5(string_agg(concat_ws('~', id, patient_id, visit_date, visit_code, cdr_memory, cdr_orientation, cdr_judgment,
         cdr_community, cdr_home, cdr_personal_care, cdr_sb, mmse, adas_cog13, faq, npi_total, clinician_notes, created_by_doctor_id, created_at), '|' ORDER BY id)) FROM visits
UNION ALL SELECT 'content.flags', md5(string_agg(concat_ws('~', id, patient_id, reason, flagged_by_doctor_id, resolved_at IS NULL, resolved_by_doctor_id), '|' ORDER BY id)) FROM follow_up_flags
UNION ALL SELECT 'content.reports', md5(string_agg(concat_ws('~', id, patient_id, created_by_doctor_id, title, content, delivery_status), '|' ORDER BY id)) FROM reports;

-- =============================================================================
-- REPLICA Clinic · Roster and access-control verification · READ-ONLY (SELECT statements only)
-- Run in replica_clinic (as the owner role) after replica_clinic_roster.sql, or after the revision-5
-- relabelling (migrate_to_replica_clinic.sql). Every "ok" column should be true.
-- The expected roster size is read from roster_policy, not hard-coded here.
-- =============================================================================

-- 1. Roster matches roster_policy (empty result = compliant).
SELECT * FROM roster_violations();

-- 2. Roster shape and separation.
SELECT current_database() = 'replica_clinic'                                       AS ok_database,
       (SELECT count(*) FROM roster_policy) = 1                                     AS ok_policy_present,
       -- account_type 'synthetic' is the internal provenance flag (data-provenance.md); never displayed.
       (SELECT bool_and(account_type = 'synthetic' AND email LIKE '%@replica.com') FROM doctors) AS ok_roster_accounts,
       (SELECT bool_and(reference ~ '^REP-[0-9]{4}$') FROM patients)                AS ok_patient_references,
       (SELECT count(*) FROM prediction_runs) = 0                                   AS ok_no_seeded_predictions;

-- 3. Sign-in status (activated by an administrator, never by the seed; D26).
SELECT email, display_name,
       password_hash IS NOT NULL AS sign_in_activated,
       password_change_required  AS must_change_at_next_sign_in,
       password_expires_at       AS temporary_password_expires
FROM doctors ORDER BY email;

-- 4. Per-doctor overview.
SELECT d.display_name, d.email,
       count(DISTINCT p.id)                                              AS patients,
       count(v.id)                                                       AS visits,
       count(DISTINCT p.id) FILTER (WHERE p.recorded_condition ILIKE '%mild cognitive%') AS mci,
       count(DISTINCT p.id) FILTER (WHERE p.recorded_condition ILIKE '%alzheimer%')      AS dementia
FROM doctors d
LEFT JOIN patients p ON p.doctor_id = d.id
LEFT JOIN visits v   ON v.patient_id = p.id
GROUP BY d.id ORDER BY d.email;

-- 5. Score rules (all must be zero).
SELECT count(*) FILTER (WHERE num_nonnulls(cdr_memory, cdr_orientation, cdr_judgment, cdr_community, cdr_home, cdr_personal_care) NOT IN (0, 6)) AS partial_boxes,
       count(*) FILTER (WHERE cdr_personal_care = 0.5)                                                       AS care_half_point,
       count(*) FILTER (WHERE cdr_memory IS NOT NULL AND cdr_sb <> cdr_memory + cdr_orientation + cdr_judgment
                                                     + cdr_community + cdr_home + cdr_personal_care)        AS sum_mismatch,
       count(*) FILTER (WHERE visit_date > replica_today())                                                  AS future_visits
FROM visits;

-- 6. Access control: the application role cannot create, delete or reassign patients or doctors.
--    has_any_column_privilege also catches column-level grants; DELETE exists only at table level.
SELECT NOT has_any_column_privilege('replica_app', 'patients', 'INSERT')            AS ok_no_patient_insert,
       NOT has_table_privilege('replica_app', 'patients', 'DELETE')                 AS ok_no_patient_delete,
       NOT has_column_privilege('replica_app', 'patients', 'doctor_id', 'UPDATE')   AS ok_no_reassignment,
       NOT has_column_privilege('replica_app', 'patients', 'reference', 'UPDATE')   AS ok_no_reference_change,
       has_column_privilege('replica_app', 'patients', 'clinical_history', 'UPDATE') AS ok_can_edit_patient,
       NOT has_any_column_privilege('replica_app', 'doctors', 'INSERT')             AS ok_no_doctor_insert,
       NOT has_table_privilege('replica_app', 'doctors', 'DELETE')                  AS ok_no_doctor_delete,
       NOT has_column_privilege('replica_app', 'doctors', 'email', 'UPDATE')        AS ok_no_email_change,
       NOT has_table_privilege('replica_app', 'visits', 'DELETE')                   AS ok_no_visit_delete,
       has_any_column_privilege('replica_app', 'visits', 'INSERT')                  AS ok_can_add_visit,
       NOT has_table_privilege('replica_app', 'follow_up_flags', 'DELETE')          AS ok_flags_resolved_not_deleted,
       NOT has_column_privilege('replica_app', 'doctors', 'password_hash', 'SELECT') AS ok_hash_not_readable,
       NOT has_any_column_privilege('replica_app', 'patient_revisions', 'INSERT')   AS ok_history_not_writable,
       NOT has_any_column_privilege('replica_backup', 'patients', 'UPDATE')         AS ok_backup_read_only,
       has_table_privilege('replica_backup', 'patients', 'SELECT')                  AS ok_backup_can_read,
       (SELECT count(*) FROM information_schema.table_privileges
         WHERE grantee = 'replica_app' AND privilege_type IN ('DELETE', 'TRUNCATE')) = 0 AS ok_no_delete_anywhere;

-- 6b. Every table except sessions (technical record, D27) carries both no-delete guards (expected: no rows).
SELECT c.relname AS table_missing_guard
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> 'sessions'
  AND (NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = c.relname || '_no_delete')
    OR NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = c.relname || '_no_truncate'));

-- 7. Row-level security is enabled on every doctor-scoped table (expected: no rows).
SELECT relname AS table_without_rls
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN ('doctors', 'sessions', 'patients', 'patient_revisions', 'visits', 'visit_revisions', 'follow_up_flags',
                  'reports', 'audit_events', 'prediction_runs', 'prediction_input_visits', 'prediction_input_values',
                  'prediction_static_inputs', 'predictions')
  AND NOT relrowsecurity
ORDER BY relname;

-- 8. Neon login roles must not bypass RLS (see migration-review.md, live test L3). Expected: no rows.
SELECT r.rolname AS login_role_that_bypasses_rls
FROM pg_roles r
WHERE r.rolcanlogin
  -- USAGE, not MEMBER: neondb_owner keeps an ADMIN-only membership in both group roles and must not be listed.
  AND (pg_has_role(r.oid, 'replica_app', 'USAGE') OR pg_has_role(r.oid, 'replica_backup', 'USAGE'))
  AND (r.rolbypassrls OR r.rolsuper
       OR EXISTS (SELECT 1 FROM pg_roles s WHERE s.rolname = 'neon_superuser' AND pg_has_role(r.oid, s.oid, 'MEMBER')));

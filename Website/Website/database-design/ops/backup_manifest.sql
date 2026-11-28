-- =============================================================================
-- REPLICA · Backup / restore manifest · READ-ONLY
-- Run with the owner role immediately after each pg_dump, and again after a restore.
-- The two outputs must match exactly (same database content).
--   psql "<owner connection>" -At -F ',' -f backup_manifest.sql > <dump name>.manifest.csv
-- =============================================================================

SELECT 'database'         AS item, current_database()            AS value
UNION ALL SELECT 'server_version', current_setting('server_version_num')
UNION ALL SELECT 'roster_violations', coalesce((SELECT string_agg(problem, ' | ') FROM roster_violations()), 'none')
UNION ALL SELECT 'rows.doctors',                    count(*)::text FROM doctors
UNION ALL SELECT 'rows.sessions',                   count(*)::text FROM sessions
UNION ALL SELECT 'rows.patients',                   count(*)::text FROM patients
UNION ALL SELECT 'rows.visits',                     count(*)::text FROM visits
UNION ALL SELECT 'rows.visit_revisions',            count(*)::text FROM visit_revisions
UNION ALL SELECT 'rows.follow_up_flags',            count(*)::text FROM follow_up_flags
UNION ALL SELECT 'rows.reports',                    count(*)::text FROM reports
UNION ALL SELECT 'rows.audit_events',               count(*)::text FROM audit_events
UNION ALL SELECT 'rows.roster_policy',              count(*)::text FROM roster_policy
UNION ALL SELECT 'rows.model_versions',             count(*)::text FROM model_versions
UNION ALL SELECT 'rows.prediction_runs',            count(*)::text FROM prediction_runs
UNION ALL SELECT 'rows.predictions',                count(*)::text FROM predictions
-- Content fingerprints of the clinical tables (detect silent differences, not just counts).
UNION ALL SELECT 'md5.patients',        md5(coalesce(string_agg(t::text, '|' ORDER BY id), '')) FROM patients t
UNION ALL SELECT 'md5.visits',          md5(coalesce(string_agg(t::text, '|' ORDER BY id), '')) FROM visits t
UNION ALL SELECT 'md5.visit_revisions', md5(coalesce(string_agg(t::text, '|' ORDER BY id), '')) FROM visit_revisions t
UNION ALL SELECT 'md5.follow_up_flags', md5(coalesce(string_agg(t::text, '|' ORDER BY id), '')) FROM follow_up_flags t
UNION ALL SELECT 'md5.reports',         md5(coalesce(string_agg(t::text, '|' ORDER BY id), '')) FROM reports t;

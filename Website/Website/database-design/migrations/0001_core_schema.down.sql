-- REPLICA · Rollback 0001 · PROPOSED — NOT APPLIED. DESTROYS ALL CLINICAL DATA.
-- Roll back 0003 and 0002 first.
BEGIN;
DROP TABLE    IF EXISTS roster_policy;
DROP TABLE    IF EXISTS audit_events;
DROP TABLE    IF EXISTS reports;
DROP TABLE    IF EXISTS follow_up_flags;
DROP TABLE    IF EXISTS visit_revisions;
DROP TABLE    IF EXISTS patient_revisions;
DROP TABLE    IF EXISTS visits;
DROP TABLE    IF EXISTS patients;
DROP TABLE    IF EXISTS sessions;
DROP TABLE    IF EXISTS doctors;
DROP FUNCTION IF EXISTS set_updated_at();
DROP FUNCTION IF EXISTS replica_today();
COMMIT;

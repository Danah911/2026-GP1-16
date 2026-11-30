-- =============================================================================
-- REPLICA · Migration 0006 · Login identifiers @replica.com (revision 5.1, 2026-11-12)
--
-- REPLICA Clinic roster logins change from <first>.<last>@replica.local to
-- <first>.<last>@replica.com. These are internal sign-in identifiers only: the project does
-- not own or use the replica.com mail domain, and REPLICA never sends e-mail to them.
-- Only the workspace guard changes; the one-time data relabel is seed/migrate_login_domain.sql.
-- Run as the owner role in BOTH databases on the branch, after 0005.
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION doctors_enforce_workspace() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF is_synthetic_database() THEN
    IF NEW.account_type <> 'synthetic' OR NEW.email NOT LIKE '%@replica.com' THEN
      RAISE EXCEPTION 'Only REPLICA Clinic roster accounts (@replica.com) are allowed in the replica_clinic database.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.account_type <> 'clinical' OR NEW.email LIKE '%@replica.com' OR NEW.email LIKE '%@replica.local' OR NEW.email LIKE '%.invalid' THEN
      RAISE EXCEPTION 'REPLICA Clinic roster accounts are not allowed in the clinical database.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

COMMIT;

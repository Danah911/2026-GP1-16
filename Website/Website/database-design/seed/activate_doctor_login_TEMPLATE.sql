-- =============================================================================
-- REPLICA · Activate a doctor's sign-in · TEMPLATE — PROPOSED, NOT EXECUTED
--
-- Run by an administrator, as the owner role, once per doctor, after replica_clinic_roster.sql.
-- Roster accounts are created with password_hash = NULL (sign-in disabled).
-- Only REPLICA Clinic roster accounts can be activated (internal flag account_type = 'synthetic').
-- Setting the hash here makes it a TEMPORARY password: the 0002 trigger
-- (doctors_password_lifecycle) marks password_change_required = true and expires it
-- after 72 hours. The doctor must choose their own password at first sign-in (D26).
--
-- NEVER put a plaintext password or a real hash in this file or in the repository.
-- Generate a random temporary password in the administrator's password manager, hash it
-- locally with the website's own algorithm (store.mjs passwordHash: scrypt "salt:hash")
-- using an admin CLI that prompts without echo, and pass the hash as a psql variable:
--
--   psql "<owner connection>" -v email=ahmed.alharbi@replica.com -v hash="$HASH" \
--        -v admin="<administrator name>" -f activate_doctor_login_TEMPLATE.sql
--
-- Procedure and delivery rules: ../operations.md §2.
-- =============================================================================
BEGIN;

WITH activated AS (
  UPDATE doctors
     SET password_hash = :'hash'
   WHERE email = :'email'
     AND account_type = 'synthetic'
     AND password_hash IS NULL          -- activation only; resets use reset_doctor_password_TEMPLATE.sql
  RETURNING id
)
SELECT set_config('replica.activated_id', coalesce(max(id)::text, ''), true),
       set_config('replica.activated_count', count(*)::text, true)
FROM activated;

-- Roll back unless exactly one account was activated.
DO $$
BEGIN
  IF current_setting('replica.activated_count', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'No account activated: unknown login, not a REPLICA Clinic roster account, or already activated.';
  END IF;
END
$$;

-- Record the administrative action in the doctor's activity history (never the password).
INSERT INTO audit_events (doctor_id, action, request_path)
VALUES (current_setting('replica.activated_id')::bigint,
        'Sign-in activated by administrator ' || :'admin', 'admin:activate');

COMMIT;

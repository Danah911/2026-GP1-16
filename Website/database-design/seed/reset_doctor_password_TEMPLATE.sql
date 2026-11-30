-- =============================================================================
-- REPLICA · Administrator-assisted password reset · TEMPLATE — PROPOSED, NOT EXECUTED
--
-- Use only after the identity check in ../operations.md §3 (the doctor asks through an
-- agreed channel; the administrator verifies identity out of band). Run as the owner role.
--
-- Effect, in one transaction:
--   1. sets a NEW TEMPORARY password hash -> the 0002 trigger marks
--      password_change_required = true and expires it after 72 hours;
--   2. revokes every active session of that doctor;
--   3. records the action in the doctor's activity history.
-- The doctor's clinical data is untouched. While the change is pending, row-level
-- security hides all clinical rows from that doctor's sessions (D26).
--
-- NEVER put a plaintext password or a real hash in this file. Pass the locally generated
-- hash as a psql variable:
--   psql "<owner connection>" -v email=ahmed.alharbi@replica.com -v hash="$HASH" \
--        -v admin="<administrator name>" -v ticket="<request reference>" -f reset_doctor_password_TEMPLATE.sql
-- =============================================================================
BEGIN;

WITH reset AS (
  UPDATE doctors
     SET password_hash = :'hash'
   WHERE email = :'email'
     AND password_hash IS NOT NULL      -- reset applies only to activated accounts
     AND password_hash <> :'hash'
  RETURNING id
)
SELECT set_config('replica.reset_id', coalesce(max(id)::text, ''), true),
       set_config('replica.reset_count', count(*)::text, true)
FROM reset;

DO $$
BEGIN
  IF current_setting('replica.reset_count', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'No password reset: unknown e-mail, account not activated, or identical hash.';
  END IF;
END
$$;

UPDATE sessions
   SET revoked_at = now()
 WHERE doctor_id = current_setting('replica.reset_id')::bigint
   AND revoked_at IS NULL;

INSERT INTO audit_events (doctor_id, action, request_path)
VALUES (current_setting('replica.reset_id')::bigint,
        'Password reset by administrator ' || :'admin' || ' (request ' || :'ticket' || ')', 'admin:password-reset');

COMMIT;

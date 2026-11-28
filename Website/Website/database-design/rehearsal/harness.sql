-- =============================================================================
-- REPLICA · Phase A rehearsal · test harness (session-temporary helpers)
-- Run as the owner role in replica_clinic on the REHEARSAL branch only, after
--   GRANT replica_app TO neondb_owner WITH INHERIT FALSE, SET TRUE;
-- Helpers live in pg_temp (vanish with the session). Test groups wrap every data
-- change in a sandbox block that ends with RAISE 'SANDBOX_ROLLBACK', so nothing
-- they do is ever committed.
-- =============================================================================

-- Run p_sql as the website role (replica_app) or as the owner, for doctor p_doctor.
-- Returns 'OK:<first value>' for queries, 'OK rows=<n>' for DML, or 'ERR <SQLSTATE>: <message>'.
-- Each call is its own subtransaction: a failure is rolled back and reported, not raised.
CREATE FUNCTION pg_temp.run_as(p_as_app boolean, p_doctor bigint, p_sql text, p_provision boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
  n bigint;
  v text;
BEGIN
  BEGIN
    PERFORM set_config('replica.current_doctor_id', coalesce(p_doctor::text, ''), true);
    PERFORM set_config('replica.roster_provisioning', CASE WHEN p_provision THEN 'on' ELSE '' END, true);
    IF p_as_app THEN
      PERFORM set_config('role', 'replica_app', true);
    END IF;
    IF p_sql ~* '^\s*(select|with|explain|table)' THEN
      EXECUTE p_sql INTO v;
      PERFORM set_config('role', 'none', true);
      RETURN 'OK:' || coalesce(v, 'NULL');
    END IF;
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    PERFORM set_config('role', 'none', true);
    RETURN 'OK rows=' || n;
  EXCEPTION WHEN OTHERS THEN
    RETURN 'ERR ' || SQLSTATE || ': ' || SQLERRM;
  END;
END
$f$;

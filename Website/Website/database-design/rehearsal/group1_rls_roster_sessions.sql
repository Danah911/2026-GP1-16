-- REPLICA rehearsal · Group 1: L2 (roles), L4 (RLS isolation), L5 (fixed roster / no delete), L10 (sessions)
-- Requires harness.sql in the same session. Everything runs inside a rolled-back sandbox.
CREATE FUNCTION pg_temp.group1() RETURNS TABLE (test text, check_name text, pass boolean, actual text)
LANGUAGE plpgsql AS $g$
DECLARE
  a bigint; b bigint; pa bigint; pb bigint; va bigint; vb bigint; a_visits bigint; a_flags bigint; a_reports bigint;
  res text[] := '{}';
  h text := encode(sha256('rehearsal-a-active'), 'hex');
BEGIN
  SELECT id INTO a FROM doctors WHERE email = 'ahmed.alharbi@replica.com';
  SELECT id INTO b FROM doctors WHERE email = 'sara.alqahtani@replica.com';
  SELECT id INTO pa FROM patients WHERE reference = 'REP-0001';
  SELECT id INTO pb FROM patients WHERE reference = 'REP-0011';
  SELECT id INTO va FROM visits WHERE visit_code = 'REP-0001-V1';
  SELECT id INTO vb FROM visits WHERE visit_code = 'REP-0011-V1';
  SELECT count(*) INTO a_visits FROM visits v JOIN patients p ON p.id = v.patient_id WHERE p.doctor_id = a;
  SELECT count(*) INTO a_flags FROM follow_up_flags f JOIN patients p ON p.id = f.patient_id WHERE p.doctor_id = a;
  SELECT count(*) INTO a_reports FROM reports r JOIN patients p ON p.id = r.patient_id WHERE p.doctor_id = a;

  BEGIN  -- sandbox: always rolled back
    -- L2: roles and membership semantics
    res := res || ARRAY[ARRAY['L2', 'group roles exist, NOLOGIN, no BYPASSRLS', 'OK:2', pg_temp.run_as(false, NULL,
      'SELECT count(*)::text FROM pg_roles WHERE rolname IN (''replica_app'',''replica_backup'') AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper')]];
    res := res || ARRAY[ARRAY['L2', 'owner does NOT inherit replica_app (USAGE)', 'OK:false', pg_temp.run_as(false, NULL,
      'SELECT pg_has_role(''neondb_owner'',''replica_app'',''USAGE'')::text')]];
    res := res || ARRAY[ARRAY['L2', 'inside SET ROLE, current_user is replica_app and it has USAGE', 'OK:replica_app/true', pg_temp.run_as(true, a,
      'SELECT current_user || ''/'' || pg_has_role(current_user,''replica_app'',''USAGE'')::text')]];
    res := res || ARRAY[ARRAY['L2', 'replica_app is not exempt from RLS', 'OK:false', pg_temp.run_as(true, a,
      'SELECT rolbypassrls::text FROM pg_roles WHERE rolname = current_user')]];

    -- L4: cross-doctor isolation (as doctor A unless noted)
    res := res || ARRAY[ARRAY['L4', 'A sees exactly its 10 patients', 'OK:10', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM patients')]];
    res := res || ARRAY[ARRAY['L4', 'B sees exactly its 10 patients', 'OK:10', pg_temp.run_as(true, b, 'SELECT count(*)::text FROM patients')]];
    res := res || ARRAY[ARRAY['L4', 'A sees 0 patients of other doctors', 'OK:0', pg_temp.run_as(true, a, format('SELECT count(*)::text FROM patients WHERE doctor_id <> %s', a))]];
    res := res || ARRAY[ARRAY['L4', 'A selecting B''s patient by id gets 0 rows', 'OK:0', pg_temp.run_as(true, a, format('SELECT count(*)::text FROM patients WHERE id = %s', pb))]];
    res := res || ARRAY[ARRAY['L4', 'A updating B''s patient changes 0 rows', 'OK rows=0', pg_temp.run_as(true, a, format('UPDATE patients SET medications = ''x'' WHERE id = %s', pb))]];
    res := res || ARRAY[ARRAY['L4', 'A sees only own visits', 'OK:' || a_visits, pg_temp.run_as(true, a, 'SELECT count(*)::text FROM visits')]];
    res := res || ARRAY[ARRAY['L4', 'A sees only own flags', 'OK:' || a_flags, pg_temp.run_as(true, a, 'SELECT count(*)::text FROM follow_up_flags')]];
    res := res || ARRAY[ARRAY['L4', 'A sees only own reports', 'OK:' || a_reports, pg_temp.run_as(true, a, 'SELECT count(*)::text FROM reports')]];
    res := res || ARRAY[ARRAY['L4', 'A inserting a visit for B''s patient is refused (ownership trigger fires before RLS check)', 'ERR 23514%does not own%', pg_temp.run_as(true, a, format(
      'INSERT INTO visits (patient_id, visit_date, cdr_sb, created_by_doctor_id) VALUES (%s, replica_today() - 1, 1, %s)', pb, a))]];
    res := res || ARRAY[ARRAY['L4', 'A flagging B''s patient is refused (ownership trigger)', 'ERR 23514%does not own%', pg_temp.run_as(true, a, format(
      'INSERT INTO follow_up_flags (patient_id, reason, flagged_by_doctor_id) VALUES (%s, ''x'', %s)', pb, a))]];
    res := res || ARRAY[ARRAY['L4', 'A creating a report for B''s patient is refused (ownership trigger)', 'ERR 23514%does not own%', pg_temp.run_as(true, a, format(
      'INSERT INTO reports (patient_id, created_by_doctor_id, title, content) VALUES (%s, %s, ''x'', ''x'')', pb, a))]];
    res := res || ARRAY[ARRAY['L4', 'A correcting B''s visit changes 0 rows', 'OK rows=0', pg_temp.run_as(true, a, format(
      'UPDATE visits SET clinician_notes = ''x'', correction_reason = ''x'' WHERE id = %s', vb))]];
    res := res || ARRAY[ARRAY['L4', 'A writing activity for B is refused', 'ERR 42501%', pg_temp.run_as(true, a, format(
      'INSERT INTO audit_events (doctor_id, action, request_path) VALUES (%s, ''x'', ''/x'')', b))]];
    res := res || ARRAY[ARRAY['L4', 'A updating B''s profile changes 0 rows', 'OK rows=0', pg_temp.run_as(true, a, format(
      'UPDATE doctors SET display_name = ''x'' WHERE id = %s', b))]];
    res := res || ARRAY[ARRAY['L4', 'no doctor set: 0 patients visible', 'OK:0', pg_temp.run_as(true, NULL, 'SELECT count(*)::text FROM patients')]];
    res := res || ARRAY[ARRAY['L4', 'no doctor set: 0 visits visible', 'OK:0', pg_temp.run_as(true, NULL, 'SELECT count(*)::text FROM visits')]];
    res := res || ARRAY[ARRAY['L4', 'no doctor set: 0 reports visible', 'OK:0', pg_temp.run_as(true, NULL, 'SELECT count(*)::text FROM reports')]];
    res := res || ARRAY[ARRAY['L4', 'released_forecasts empty for A', 'OK:0', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM released_forecasts')]];
    res := res || ARRAY[ARRAY['L4', 'A cannot read password_hash', 'ERR 42501%', pg_temp.run_as(true, a, 'SELECT password_hash FROM doctors LIMIT 1')]];

    -- L5: fixed roster and no hard deletion
    res := res || ARRAY[ARRAY['L5', 'app: INSERT patient refused', 'ERR 42501%', pg_temp.run_as(true, a, format(
      'INSERT INTO patients (doctor_id, reference, recorded_condition) VALUES (%s, ''REP-0099'', ''MCI'')', a))]];
    res := res || ARRAY[ARRAY['L5', 'app: INSERT patient refused even with provisioning setting on', 'ERR 42501%', pg_temp.run_as(true, a, format(
      'INSERT INTO patients (doctor_id, reference, recorded_condition) VALUES (%s, ''REP-0099'', ''MCI'')', a), true)]];
    res := res || ARRAY[ARRAY['L5', 'app: DELETE patient refused', 'ERR 42501%', pg_temp.run_as(true, a, format('DELETE FROM patients WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L5', 'app: reassign patient (doctor_id) refused', 'ERR 42501%', pg_temp.run_as(true, a, format('UPDATE patients SET doctor_id = %s WHERE id = %s', b, pa))]];
    res := res || ARRAY[ARRAY['L5', 'app: change patient reference refused', 'ERR 42501%', pg_temp.run_as(true, a, format('UPDATE patients SET reference = ''REP-0099'' WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L5', 'app: change own e-mail refused', 'ERR 42501%', pg_temp.run_as(true, a, format('UPDATE doctors SET email = ''x@replica.com'' WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L5', 'app: INSERT doctor refused', 'ERR 42501%', pg_temp.run_as(true, a,
      'INSERT INTO doctors (account_type, display_name, email) VALUES (''synthetic'', ''x'', ''x@replica.com'')')]];
    res := res || ARRAY[ARRAY['L5', 'app: DELETE visit refused', 'ERR 42501%', pg_temp.run_as(true, a, format('DELETE FROM visits WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L5', 'app: DELETE report refused', 'ERR 42501%', pg_temp.run_as(true, a, 'DELETE FROM reports')]];
    res := res || ARRAY[ARRAY['L5', 'app: DELETE flag refused', 'ERR 42501%', pg_temp.run_as(true, a, 'DELETE FROM follow_up_flags')]];
    res := res || ARRAY[ARRAY['L5', 'app: TRUNCATE visits refused', 'ERR 42501%', pg_temp.run_as(true, a, 'TRUNCATE visits')]];
    res := res || ARRAY[ARRAY['L5', 'owner: DELETE visit refused by no_delete_guard', 'ERR 42501%never deleted%', pg_temp.run_as(false, a, format('DELETE FROM visits WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L5', 'owner: DELETE patient refused by no_delete_guard', 'ERR 42501%never deleted%', pg_temp.run_as(false, a, format('DELETE FROM patients WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L5', 'owner: DELETE report refused by no_delete_guard', 'ERR 42501%never deleted%', pg_temp.run_as(false, a, 'DELETE FROM reports')]];
    res := res || ARRAY[ARRAY['L5', 'owner: TRUNCATE reports refused', 'ERR 42501%never deleted%', pg_temp.run_as(false, a, 'TRUNCATE reports')]];
    res := res || ARRAY[ARRAY['L5', 'owner: TRUNCATE patients refused', 'ERR 42501%never deleted%', pg_temp.run_as(false, a, 'TRUNCATE patients CASCADE')]];
    res := res || ARRAY[ARRAY['L5', 'owner: INSERT patient without provisioning refused by roster_guard', 'ERR 42501%roster is fixed%', pg_temp.run_as(false, a, format(
      'INSERT INTO patients (doctor_id, reference, recorded_condition) VALUES (%s, ''REP-0099'', ''MCI'')', a))]];
    res := res || ARRAY[ARRAY['L5', 'owner: reassign patient refused by trigger', 'ERR 42501%reassigned%', pg_temp.run_as(false, a, format('UPDATE patients SET doctor_id = %s WHERE id = %s', b, pa))]];
    res := res || ARRAY[ARRAY['L5', 'owner: change patient reference refused by trigger', 'ERR 42501%cannot be changed%', pg_temp.run_as(false, a, format('UPDATE patients SET reference = ''REP-0099'' WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L5', 'roster_violations() still empty', 'OK:NULL', pg_temp.run_as(false, NULL, 'SELECT string_agg(problem, ''; '') FROM roster_violations()')]];
    res := res || ARRAY[ARRAY['L5', 'clinical account refused in replica_clinic', 'ERR 23514%', pg_temp.run_as(false, NULL,
      'INSERT INTO doctors (account_type, display_name, email) VALUES (''clinical'', ''x'', ''x@example.org'')', true)]];

    -- L10: session retention and revocation (owner inserts test sessions; doctors are not activated yet)
    res := res || ARRAY[ARRAY['L10', 'owner inserts 3 test sessions for A and 1 for B', 'OK rows=4', pg_temp.run_as(false, NULL, format(
      'INSERT INTO sessions (token_hash, doctor_id, created_at, expires_at, revoked_at) VALUES
         (encode(sha256(''old''),''hex''),    %1$s, now() - interval ''32 days'', now() - interval ''31 days'', NULL),
         (encode(sha256(''recent''),''hex''), %1$s, now() - interval ''2 days'',  now() - interval ''1 day'',   NULL),
         (%3$L,                              %1$s, now(),                        now() + interval ''8 hours'', NULL),
         (encode(sha256(''b''),''hex''),      %2$s, now(),                        now() + interval ''8 hours'', NULL)', a, b, h))]];
    res := res || ARRAY[ARRAY['L10', 'purge_stale_sessions() removes only the session ended >30 days ago', 'OK:1', pg_temp.run_as(true, a, 'SELECT purge_stale_sessions()::text')]];
    res := res || ARRAY[ARRAY['L10', '3 sessions remain', 'OK:3', pg_temp.run_as(false, NULL, 'SELECT count(*)::text FROM sessions')]];
    res := res || ARRAY[ARRAY['L10', 'app: DELETE session refused', 'ERR 42501%', pg_temp.run_as(true, a, 'DELETE FROM sessions')]];
    res := res || ARRAY[ARRAY['L10', 'app: sign-out revokes own session', 'OK rows=1', pg_temp.run_as(true, a, format('UPDATE sessions SET revoked_at = now() WHERE token_hash = %L', h))]];
    res := res || ARRAY[ARRAY['L10', 'revoked session cannot be revoked again', 'ERR 23514%', pg_temp.run_as(true, a, format(
      'UPDATE sessions SET revoked_at = now() + interval ''1 second'' WHERE token_hash = %L', h))]];
    res := res || ARRAY[ARRAY['L10', 'app: A cannot revoke B''s session', 'OK rows=0', pg_temp.run_as(true, a, format('UPDATE sessions SET revoked_at = now() WHERE doctor_id = %s', b))]];
    res := res || ARRAY[ARRAY['L10', 'app: session for a not-activated account refused', 'ERR 42501%', pg_temp.run_as(true, a, format(
      'INSERT INTO sessions (token_hash, doctor_id, expires_at) VALUES (encode(sha256(''new''),''hex''), %s, now() + interval ''8 hours'')', a))]];

    RAISE EXCEPTION 'SANDBOX_ROLLBACK';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANDBOX_ROLLBACK' THEN
      res := res || ARRAY[ARRAY['harness', 'unexpected exception', 'none', SQLERRM]];
    END IF;
  END;

  RETURN QUERY SELECT res[i][1], res[i][2], res[i][4] LIKE res[i][3], res[i][4] FROM generate_subscripts(res, 1) AS i;
END
$g$;

SELECT * FROM pg_temp.group1();

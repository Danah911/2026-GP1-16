-- REPLICA rehearsal · Group 3: L8 (password lifecycle: activation, forced change, reset, expiry)
-- Requires harness.sql in the same session. Dummy hash strings only; everything is rolled back.
CREATE FUNCTION pg_temp.group3() RETURNS TABLE (test text, check_name text, pass boolean, actual text)
LANGUAGE plpgsql AS $g$
DECLARE
  a bigint; b bigint;
  res text[] := '{}';
BEGIN
  SELECT id INTO a FROM doctors WHERE email = 'ahmed.alharbi@replica.com';
  SELECT id INTO b FROM doctors WHERE email = 'sara.alqahtani@replica.com';

  BEGIN  -- sandbox: always rolled back
    res := res || ARRAY[ARRAY['L8', 'administrator activation (owner sets dummy hash)', 'OK rows=1', pg_temp.run_as(false, NULL, format(
      'UPDATE doctors SET password_hash = repeat(''a'', 40) WHERE id = %s AND account_type = ''synthetic'' AND password_hash IS NULL', a))]];
    res := res || ARRAY[ARRAY['L8', 'activation forces change and sets ~72 h expiry', 'OK:true', pg_temp.run_as(false, NULL, format(
      'SELECT (password_change_required AND password_expires_at BETWEEN now() + interval ''71 hours 59 minutes'' AND now() + interval ''72 hours 1 minute'' AND password_changed_at IS NOT NULL)::text FROM doctors WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L8', 'pending change: A sees 0 patients', 'OK:0', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM patients')]];
    res := res || ARRAY[ARRAY['L8', 'pending change: A sees 0 visits', 'OK:0', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM visits')]];
    res := res || ARRAY[ARRAY['L8', 'pending change: A sees 0 reports', 'OK:0', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM reports')]];
    res := res || ARRAY[ARRAY['L8', 'sign-in lookup via auth function (case-insensitive e-mail)', 'OK:40/true', pg_temp.run_as(true, NULL,
      'SELECT char_length(password_hash)::text || ''/'' || password_change_required::text FROM auth_credentials_for_email(''  AHMED.ALHARBI@replica.com '')')]];
    res := res || ARRAY[ARRAY['L8', 'session allowed with a valid temporary password', 'OK rows=1', pg_temp.run_as(true, a, format(
      'INSERT INTO sessions (token_hash, doctor_id, expires_at) VALUES (encode(sha256(''tmp-a''),''hex''), %s, now() + interval ''8 hours'')', a))]];
    res := res || ARRAY[ARRAY['L8', 'activity can be logged while change is pending', 'OK rows=1', pg_temp.run_as(true, a, format(
      'INSERT INTO audit_events (doctor_id, action, request_path) VALUES (%s, ''Signed in with temporary password'', ''/sign-in'')', a))]];
    res := res || ARRAY[ARRAY['L8', 'website cannot set password state columns', 'ERR 42501%', pg_temp.run_as(true, a, format(
      'UPDATE doctors SET password_change_required = false WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L8', 'doctor sets own new password', 'OK rows=1', pg_temp.run_as(true, a, format(
      'UPDATE doctors SET password_hash = repeat(''b'', 40) WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L8', 'own change clears requirement and expiry', 'OK:true', pg_temp.run_as(false, NULL, format(
      'SELECT (NOT password_change_required AND password_expires_at IS NULL)::text FROM doctors WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L8', 'after change: A sees its 10 patients', 'OK:10', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM patients')]];
    res := res || ARRAY[ARRAY['L8', 'website cannot remove a password', 'ERR 42501%cannot remove%', pg_temp.run_as(true, a, format(
      'UPDATE doctors SET password_hash = NULL WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L8', 'activation template does not re-activate an active account', 'OK rows=0', pg_temp.run_as(false, NULL, format(
      'UPDATE doctors SET password_hash = repeat(''z'', 40) WHERE id = %s AND account_type = ''synthetic'' AND password_hash IS NULL', a))]];
    res := res || ARRAY[ARRAY['L8', 'administrator reset: new temporary hash', 'OK rows=1', pg_temp.run_as(false, NULL, format(
      'UPDATE doctors SET password_hash = repeat(''c'', 40) WHERE id = %s AND password_hash IS NOT NULL AND password_hash <> repeat(''c'', 40)', a))]];
    res := res || ARRAY[ARRAY['L8', 'reset revokes the doctor''s active sessions', 'OK rows=1', pg_temp.run_as(false, NULL, format(
      'UPDATE sessions SET revoked_at = now() WHERE doctor_id = %s AND revoked_at IS NULL', a))]];
    res := res || ARRAY[ARRAY['L8', 'reset is logged in activity history', 'OK rows=1', pg_temp.run_as(false, NULL, format(
      'INSERT INTO audit_events (doctor_id, action, request_path) VALUES (%s, ''Password reset by administrator (rehearsal)'', ''admin:password-reset'')', a))]];
    res := res || ARRAY[ARRAY['L8', 'reset forces a change again', 'OK:true', pg_temp.run_as(false, NULL, format(
      'SELECT password_change_required::text FROM doctors WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L8', 'after reset: clinical data hidden again', 'OK:0', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM patients')]];
    res := res || ARRAY[ARRAY['L8', 'owner marks temporary password expired', 'OK rows=1', pg_temp.run_as(false, NULL, format(
      'UPDATE doctors SET password_expires_at = now() - interval ''1 minute'' WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L8', 'expired temporary password: session refused', 'ERR 42501%', pg_temp.run_as(true, a, format(
      'INSERT INTO sessions (token_hash, doctor_id, expires_at) VALUES (encode(sha256(''tmp-a2''),''hex''), %s, now() + interval ''8 hours'')', a))]];
    res := res || ARRAY[ARRAY['L8', 'not-activated doctor B: session refused', 'ERR 42501%', pg_temp.run_as(true, b, format(
      'INSERT INTO sessions (token_hash, doctor_id, expires_at) VALUES (encode(sha256(''tmp-b''),''hex''), %s, now() + interval ''8 hours'')', b))]];
    res := res || ARRAY[ARRAY['L8', 'not-activated doctor B: auth lookup returns nothing', 'OK:NULL', pg_temp.run_as(true, NULL,
      'SELECT doctor_id::text FROM auth_credentials_for_email(''sara.alqahtani@replica.com'')')]];
    res := res || ARRAY[ARRAY['L8', 'administrator can disable sign-in (hash NULL)', 'OK rows=1', pg_temp.run_as(false, NULL, format(
      'UPDATE doctors SET password_hash = NULL WHERE id = %s', a))]];
    res := res || ARRAY[ARRAY['L8', 'disabled account: no pending change, no expiry', 'OK:false/NULL', pg_temp.run_as(false, NULL, format(
      'SELECT password_change_required::text || ''/'' || coalesce(password_expires_at::text, ''NULL'') FROM doctors WHERE id = %s', a))]];

    RAISE EXCEPTION 'SANDBOX_ROLLBACK';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANDBOX_ROLLBACK' THEN
      res := res || ARRAY[ARRAY['harness', 'unexpected exception', 'none', SQLERRM]];
    END IF;
  END;

  RETURN QUERY SELECT res[i][1], res[i][2], res[i][4] LIKE res[i][3], res[i][4] FROM generate_subscripts(res, 1) AS i;
END
$g$;

SELECT * FROM pg_temp.group3();

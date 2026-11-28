-- REPLICA rehearsal · Group 5: L12 (query plans and timings under RLS, as the website role)
CREATE FUNCTION pg_temp.group5() RETURNS TABLE (query text, execution_ms numeric, planning_ms numeric, actual_rows numeric)
LANGUAGE plpgsql AS $g$
DECLARE
  a bigint; pa bigint; j json;
  q text[] := ARRAY[
    'patient list with latest CDR-SB',
      'SELECT p.*, (SELECT cdr_sb FROM visits WHERE patient_id = p.id AND cdr_sb IS NOT NULL ORDER BY visit_date DESC, id DESC LIMIT 1) AS last_score FROM patients p WHERE doctor_id = %1$s ORDER BY reference',
    'patient page visits',
      'SELECT * FROM visits WHERE patient_id = %2$s ORDER BY visit_date, id',
    'all visits of the doctor',
      'SELECT v.*, p.reference FROM visits v JOIN patients p ON p.id = v.patient_id WHERE p.doctor_id = %1$s ORDER BY v.visit_date DESC, v.id DESC',
    'open follow-up flags',
      'SELECT f.*, p.reference FROM follow_up_flags f JOIN patients p ON p.id = f.patient_id WHERE p.doctor_id = %1$s AND f.resolved_at IS NULL ORDER BY f.flagged_at DESC',
    'patient revision history',
      'SELECT * FROM patient_revisions WHERE patient_id = %2$s ORDER BY revision_number',
    'released forecasts for a patient',
      'SELECT * FROM released_forecasts WHERE patient_id = %2$s'];
  i int;
BEGIN
  SELECT id INTO a FROM doctors WHERE email = 'ahmed.alharbi@replica.com';
  SELECT id INTO pa FROM patients WHERE reference = 'REP-0001';
  BEGIN
    PERFORM set_config('replica.current_doctor_id', a::text, true);
    PERFORM set_config('role', 'replica_app', true);
    FOR i IN 1 .. array_length(q, 1) / 2 LOOP
      EXECUTE 'EXPLAIN (ANALYZE, FORMAT JSON) ' || format(q[2 * i], a, pa) INTO j;
      query := q[2 * i - 1];
      execution_ms := (j -> 0 ->> 'Execution Time')::numeric;
      planning_ms := (j -> 0 ->> 'Planning Time')::numeric;
      actual_rows := (j -> 0 -> 'Plan' ->> 'Actual Rows')::numeric;
      RETURN NEXT;
    END LOOP;
    RAISE EXCEPTION 'SANDBOX_ROLLBACK';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANDBOX_ROLLBACK' THEN RAISE; END IF;
  END;
END
$g$;

SELECT * FROM pg_temp.group5();

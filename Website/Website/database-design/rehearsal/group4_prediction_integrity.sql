-- REPLICA rehearsal · Group 4: L9 (prediction-table integrity)
-- Requires harness.sql in the same session. A DUMMY model version (not a real model) is registered
-- inside the sandbox; everything, including the dummy version, is rolled back.
CREATE FUNCTION pg_temp.group4() RETURNS TABLE (test text, check_name text, pass boolean, actual text)
LANGUAGE plpgsql AS $g$
DECLARE
  a bigint; b bigint; pa bigint; va1 bigint; va2 bigint; d1 date; d2 date; vb bigint; mv bigint; r1 bigint; r2 bigint;
  t2 numeric;
  res text[] := '{}';
  z constant numeric := 1.6448536270;
  sha1 text := encode(sha256('rehearsal-run-1'), 'hex');
  sha2 text := encode(sha256('rehearsal-run-2'), 'hex');
BEGIN
  SELECT id INTO a FROM doctors WHERE email = 'ahmed.alharbi@replica.com';
  SELECT id INTO b FROM doctors WHERE email = 'sara.alqahtani@replica.com';
  SELECT id INTO pa FROM patients WHERE reference = 'REP-0001';
  SELECT id, visit_date INTO va1, d1 FROM visits WHERE visit_code = 'REP-0001-V1';
  SELECT id, visit_date INTO va2, d2 FROM visits WHERE visit_code = 'REP-0001-V2';
  SELECT id INTO vb FROM visits WHERE visit_code = 'REP-0011-V1';
  t2 := round((d2 - d1) / 365.25, 5);

  BEGIN  -- sandbox: always rolled back
    -- Owner registers a DUMMY, unverified model version with the documented interface.
    INSERT INTO model_versions (model_name, version_label, framework, framework_version, hyperparameters, interval_coverage, interval_z,
                                weights_sha256, config_sha256, artifact_location, training_data_summary, validated_population)
    VALUES ('REHEARSAL DUMMY (not a model)', 'test-0', 'none', 'n/a', '{"hidden_size": 32}', 0.900, z,
            encode(sha256('dummy-weights'), 'hex'), encode(sha256('dummy-config'), 'hex'), 'rehearsal: no artifact',
            'Rehearsal dummy registration; never committed', 'n/a')
    RETURNING id INTO mv;
    INSERT INTO model_features (model_version_id, feature_code, feature_role, input_position, source_mapping,
                                normalization_mean, normalization_std, valid_min, valid_max, is_forecast_target)
    VALUES (mv, 'cdrsb', 'time_varying', 0, 'visits.cdr_sb', 1.98462, 2.85275, 0, 18, true),
           (mv, 'mmse', 'time_varying', 1, 'visits.mmse', 26.8632, 3.82915, 0, 30, false),
           (mv, 'adas13', 'time_varying', 2, 'visits.adas_cog13', 16.47902, 11.29982, 0, 85, false),
           (mv, 'faq', 'time_varying', 3, 'visits.faq', 4.99989, 7.73836, 0, 30, false),
           (mv, 'baseline_age', 'static', 0, 'age at first input visit', 71.8498, 7.67686, 0, 120, false),
           (mv, 'female', 'static', 1, 'patients.gender', NULL, NULL, 0, 1, false),
           (mv, 'education', 'static', 2, 'patients.education_years', 16.03894, 2.75239, 0, 20, false),
           (mv, 'apoe4_count', 'static', 3, 'patients.apoe4_allele_count', NULL, NULL, 0, 2, false);
    INSERT INTO model_horizon_calibrations VALUES (mv, 6, 0.9115), (mv, 12, 0.9776), (mv, 24, 0.9192);

    -- Happy path as doctor A (website role)
    res := res || ARRAY[ARRAY['L9', 'A creates a pending run', 'OK rows=1', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_runs (patient_id, model_version_id, requested_by_doctor_id, request_sha256) VALUES (%s, %s, %s, %L)', pa, mv, a, sha1))]];
    SELECT id INTO r1 FROM prediction_runs WHERE request_sha256 = sha1;
    res := res || ARRAY[ARRAY['L9', 'idempotency: same request twice refused', 'ERR 23505%', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_runs (patient_id, model_version_id, requested_by_doctor_id, request_sha256) VALUES (%s, %s, %s, %L)', pa, mv, a, sha1))]];
    res := res || ARRAY[ARRAY['L9', 'A records 2 input visits (t=0 and t>0)', 'OK rows=2', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_input_visits VALUES (%1$s, 0, %2$s, %3$L, 0), (%1$s, 1, %4$s, %5$L, %6$s)', r1, va1, d1, va2, d2, t2))]];
    res := res || ARRAY[ARRAY['L9', 'A records the 2x4 value/mask matrix from the visits', 'OK rows=8', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_input_values (prediction_run_id, sequence_index, feature_code, raw_value)
       SELECT %s, iv.sequence_index, f.code,
              CASE f.code WHEN ''cdrsb'' THEN v.cdr_sb WHEN ''mmse'' THEN v.mmse WHEN ''adas13'' THEN v.adas_cog13 ELSE v.faq END
       FROM prediction_input_visits iv JOIN visits v ON v.id = iv.visit_id
       CROSS JOIN (VALUES (''cdrsb''), (''mmse''), (''adas13''), (''faq'')) AS f(code)
       WHERE iv.prediction_run_id = %1$s', r1))]];
    res := res || ARRAY[ARRAY['L9', 'missing measurement stored as mask 0 (ADAS-Cog at V1)', 'OK:false', pg_temp.run_as(true, a, format(
      'SELECT is_observed::text FROM prediction_input_values WHERE prediction_run_id = %s AND sequence_index = 0 AND feature_code = ''adas13''', r1))]];
    res := res || ARRAY[ARRAY['L9', 'A records the 4 static covariates', 'OK rows=4', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_static_inputs (prediction_run_id, feature_code, raw_value)
       SELECT %1$s, s.code, s.val FROM patients p
       CROSS JOIN LATERAL (VALUES
         (''baseline_age'', round(((%2$L::date - p.date_of_birth) / 365.25)::numeric, 2)),
         (''female'', CASE p.gender WHEN ''Female'' THEN 1 WHEN ''Male'' THEN 0 END::numeric),
         (''education'', p.education_years::numeric),
         (''apoe4_count'', p.apoe4_allele_count::numeric)) AS s(code, val)
       WHERE p.id = %3$s', r1, d1, pa))]];
    res := res || ARRAY[ARRAY['L9', 'A records 3 predictions with formula-consistent intervals', 'OK rows=3', pg_temp.run_as(true, a, format(
      'INSERT INTO predictions SELECT %s, ''cdrsb'', h, m, s, greatest(m - %s * s, 0), least(m + %2$s * s, 18)
       FROM (VALUES (6, 2.4, 0.5), (12, 2.9, 0.8), (24, 3.8, 1.4)) AS v(h, m, s)', r1, z))]];
    res := res || ARRAY[ARRAY['L9', 'A marks the run succeeded', 'OK rows=1', pg_temp.run_as(true, a, format(
      'UPDATE prediction_runs SET status = ''succeeded'', completed_at = now() WHERE id = %s', r1))]];
    res := res || ARRAY[ARRAY['L9', 'commit-time completeness check passes', 'OK rows=0', pg_temp.run_as(true, a,
      'SET CONSTRAINTS prediction_runs_check_complete IMMEDIATE')]];
    res := res || ARRAY[ARRAY['L9', 'completed run cannot be changed', 'ERR 23514%cannot be changed%', pg_temp.run_as(true, a, format(
      'UPDATE prediction_runs SET status = ''failed'', error_message = ''x'' WHERE id = %s', r1))]];
    res := res || ARRAY[ARRAY['L9', 'completed run cannot get more outputs', 'ERR 23514%frozen%', pg_temp.run_as(true, a, format(
      'INSERT INTO predictions VALUES (%s, ''cdrsb'', 6, 1, 1, 0, 2.6448536270)', r1))]];
    res := res || ARRAY[ARRAY['L9', 'released_forecasts hides results of an UNVERIFIED model', 'OK:0', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM released_forecasts')]];
    res := res || ARRAY[ARRAY['L9', 'B sees none of A''s runs', 'OK:0', pg_temp.run_as(true, b, 'SELECT count(*)::text FROM prediction_runs')]];
    res := res || ARRAY[ARRAY['L9', 'B sees none of A''s inputs/outputs', 'OK:0', pg_temp.run_as(true, b,
      'SELECT ((SELECT count(*) FROM prediction_input_visits) + (SELECT count(*) FROM prediction_input_values) + (SELECT count(*) FROM prediction_static_inputs) + (SELECT count(*) FROM predictions))::text')]];
    res := res || ARRAY[ARRAY['L9', 'B cannot request a forecast for A''s patient', 'ERR 23514%does not own%', pg_temp.run_as(true, b, format(
      'INSERT INTO prediction_runs (patient_id, model_version_id, requested_by_doctor_id, request_sha256) VALUES (%s, %s, %s, %L)', pa, mv, b, sha2))]];
    res := res || ARRAY[ARRAY['L9', 'app cannot DELETE forecasts', 'ERR 42501%', pg_temp.run_as(true, a, 'DELETE FROM predictions')]];
    res := res || ARRAY[ARRAY['L9', 'owner cannot DELETE forecasts', 'ERR 42501%never deleted%', pg_temp.run_as(false, a, 'DELETE FROM prediction_runs')]];

    -- Release gate: verify the dummy version, then the view shows A's forecast only
    UPDATE model_versions SET validation_status = 'verified', validated_at = now(), validation_summary = 'rehearsal only' WHERE id = mv;
    res := res || ARRAY[ARRAY['L9', 'verified model: A sees 3 released forecasts', 'OK:3', pg_temp.run_as(true, a, 'SELECT count(*)::text FROM released_forecasts')]];
    res := res || ARRAY[ARRAY['L9', 'released forecast anchored on last input visit, target = anchor + 6 months', 'OK:true', pg_temp.run_as(true, a, format(
      'SELECT (anchor_visit_id = %s AND target_date = anchor_visit_date + 183)::text FROM released_forecasts WHERE horizon_months = 6', va2))]];
    res := res || ARRAY[ARRAY['L9', 'forecast flagged not current (newer visits exist)', 'OK:false', pg_temp.run_as(true, a,
      'SELECT bool_and(is_current)::text FROM released_forecasts')]];
    res := res || ARRAY[ARRAY['L9', 'B sees 0 released forecasts', 'OK:0', pg_temp.run_as(true, b, 'SELECT count(*)::text FROM released_forecasts')]];
    res := res || ARRAY[ARRAY['L9', 'interface frozen after verification', 'ERR 23514%frozen%', pg_temp.run_as(false, NULL, format(
      'INSERT INTO model_features (model_version_id, feature_code, feature_role, input_position, source_mapping, normalization_mean, normalization_std) VALUES (%s, ''npi'', ''time_varying'', 4, ''visits.npi_total'', 0, 1)', mv))]];
    res := res || ARRAY[ARRAY['L9', 'artifact metadata immutable', 'ERR 23514%immutable%', pg_temp.run_as(false, NULL, format(
      'UPDATE model_versions SET weights_sha256 = encode(sha256(''other''), ''hex'') WHERE id = %s', mv))]];

    -- Negative cases on a second, pending run
    PERFORM pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_runs (patient_id, model_version_id, requested_by_doctor_id, request_sha256) VALUES (%s, %s, %s, %L)', pa, mv, a, sha2));
    SELECT id INTO r2 FROM prediction_runs WHERE request_sha256 = sha2;
    res := res || ARRAY[ARRAY['L9', 'input visit of another patient refused', 'ERR 23514%must belong%', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_input_visits VALUES (%s, 0, %s, (SELECT visit_date FROM visits WHERE id = %2$s), 0)', r2, vb))]];
    res := res || ARRAY[ARRAY['L9', 'input visit date not matching the visit refused', 'ERR 23514%must belong%', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_input_visits VALUES (%s, 0, %s, %L, 0)', r2, va1, d1 + 1))]];
    PERFORM pg_temp.run_as(true, a, format('INSERT INTO prediction_input_visits VALUES (%1$s, 0, %2$s, %3$L, 0), (%1$s, 1, %4$s, %5$L, %6$s)', r2, va1, d1, va2, d2, t2));
    res := res || ARRAY[ARRAY['L9', 'out-of-range input value refused (MMSE 31)', 'ERR 23514%outside%', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_input_values VALUES (%s, 0, ''mmse'', 31)', r2))]];
    res := res || ARRAY[ARRAY['L9', 'static feature in time-varying table refused', 'ERR 23514%not a time_varying feature%', pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_input_values VALUES (%s, 0, ''education'', 12)', r2))]];
    res := res || ARRAY[ARRAY['L9', 'interval not matching mean ± z·sigma refused', 'ERR 23514%does not match%', pg_temp.run_as(true, a, format(
      'INSERT INTO predictions VALUES (%s, ''cdrsb'', 6, 2.4, 0.5, 1.0, 3.0)', r2))]];
    res := res || ARRAY[ARRAY['L9', 'uncalibrated horizon refused', 'ERR 23514%', pg_temp.run_as(true, a, format(
      'INSERT INTO predictions VALUES (%s, ''cdrsb'', 36, 2.4, 0.5, 1.5776268, 3.2223732)', r2))]];
    res := res || ARRAY[ARRAY['L9', 'failed run must carry an error message', 'ERR 23514%', pg_temp.run_as(true, a, format(
      'UPDATE prediction_runs SET status = ''failed'', completed_at = now() WHERE id = %s', r2))]];

    -- Commit-time completeness failures (each in its own inner sandbox so queued checks do not leak)
    PERFORM pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_input_values VALUES (%1$s,0,''cdrsb'',2),(%1$s,0,''mmse'',29),(%1$s,0,''adas13'',NULL),(%1$s,0,''faq'',1),
                                                  (%1$s,1,''cdrsb'',NULL),(%1$s,1,''mmse'',26),(%1$s,1,''adas13'',10.3),(%1$s,1,''faq'',2)', r2));
    PERFORM pg_temp.run_as(true, a, format(
      'INSERT INTO prediction_static_inputs VALUES (%1$s,''baseline_age'',72),(%1$s,''female'',0),(%1$s,''education'',12),(%1$s,''apoe4_count'',NULL)', r2));
    PERFORM pg_temp.run_as(true, a, format(
      'INSERT INTO predictions SELECT %s, ''cdrsb'', h, m, s, greatest(m - %s * s, 0), least(m + %2$s * s, 18)
       FROM (VALUES (6, 2.4, 0.5), (12, 2.9, 0.8), (24, 3.8, 1.4)) AS v(h, m, s)', r2, z));
    BEGIN
      res := res || ARRAY[ARRAY['L9', 'completion refused with only one observed CDR-SB', '%ERR 23514%at least two observed cdrsb%', pg_temp.run_as(true, a, format(
        'UPDATE prediction_runs SET status = ''succeeded'', completed_at = now() WHERE id = %s', r2)) || ' | ' || pg_temp.run_as(true, a,
        'SET CONSTRAINTS prediction_runs_check_complete IMMEDIATE')]];
      RAISE EXCEPTION 'INNER_ROLLBACK';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'INNER_ROLLBACK' THEN RAISE; END IF;
    END;
    BEGIN
      -- Missing-horizon rule on a third run with complete inputs but only 2 of 3 horizons
      PERFORM pg_temp.run_as(true, a, format(
        'INSERT INTO prediction_runs (patient_id, model_version_id, requested_by_doctor_id, request_sha256) VALUES (%s, %s, %s, %L)', pa, mv, a, encode(sha256('rehearsal-run-3'), 'hex')));
      SELECT id INTO r2 FROM prediction_runs WHERE request_sha256 = encode(sha256('rehearsal-run-3'), 'hex');
      PERFORM pg_temp.run_as(true, a, format('INSERT INTO prediction_input_visits VALUES (%1$s, 0, %2$s, %3$L, 0), (%1$s, 1, %4$s, %5$L, %6$s)', r2, va1, d1, va2, d2, t2));
      PERFORM pg_temp.run_as(true, a, format(
        'INSERT INTO prediction_input_values VALUES (%1$s,0,''cdrsb'',2),(%1$s,0,''mmse'',29),(%1$s,0,''adas13'',NULL),(%1$s,0,''faq'',1),
                                                    (%1$s,1,''cdrsb'',2),(%1$s,1,''mmse'',26),(%1$s,1,''adas13'',10.3),(%1$s,1,''faq'',2)', r2));
      PERFORM pg_temp.run_as(true, a, format(
        'INSERT INTO prediction_static_inputs VALUES (%1$s,''baseline_age'',72),(%1$s,''female'',0),(%1$s,''education'',12),(%1$s,''apoe4_count'',NULL)', r2));
      PERFORM pg_temp.run_as(true, a, format(
        'INSERT INTO predictions SELECT %s, ''cdrsb'', h, m, s, greatest(m - %s * s, 0), least(m + %2$s * s, 18)
         FROM (VALUES (6, 2.4, 0.5), (12, 2.9, 0.8)) AS v(h, m, s)', r2, z));
      res := res || ARRAY[ARRAY['L9', 'completion refused when a calibrated horizon is missing', '%ERR 23514%every calibrated horizon%', pg_temp.run_as(true, a, format(
        'UPDATE prediction_runs SET status = ''succeeded'', completed_at = now() WHERE id = %s', r2)) || ' | ' || pg_temp.run_as(true, a,
        'SET CONSTRAINTS prediction_runs_check_complete IMMEDIATE')]];
      RAISE EXCEPTION 'INNER_ROLLBACK';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'INNER_ROLLBACK' THEN RAISE; END IF;
    END;

    RAISE EXCEPTION 'SANDBOX_ROLLBACK';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANDBOX_ROLLBACK' THEN
      res := res || ARRAY[ARRAY['harness', 'unexpected exception', 'none', SQLERRM]];
    END IF;
  END;

  RETURN QUERY SELECT res[i][1], res[i][2], res[i][4] LIKE res[i][3], res[i][4] FROM generate_subscripts(res, 1) AS i;
END
$g$;

SELECT * FROM pg_temp.group4();

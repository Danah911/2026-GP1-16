-- REPLICA rehearsal · Group 2: L6 (patient editing + history), L7 (visit corrections + audit trail)
-- Requires harness.sql in the same session. Everything runs inside a rolled-back sandbox.
CREATE FUNCTION pg_temp.group2() RETURNS TABLE (test text, check_name text, pass boolean, actual text)
LANGUAGE plpgsql AS $g$
DECLARE
  a bigint; b bigint; pa bigint; va bigint;
  orig_meds text; orig_care text; orig_notes text; v2date date; base date;
  res text[] := '{}';
BEGIN
  SELECT id INTO a FROM doctors WHERE email = 'ahmed.alharbi@replica.com';
  SELECT id INTO b FROM doctors WHERE email = 'sara.alqahtani@replica.com';
  SELECT id, medications, care_plan, baseline_date INTO pa, orig_meds, orig_care, base FROM patients WHERE reference = 'REP-0001';
  SELECT id, clinician_notes INTO va, orig_notes FROM visits WHERE visit_code = 'REP-0001-V1';
  SELECT visit_date INTO v2date FROM visits WHERE visit_code = 'REP-0001-V2';

  BEGIN  -- sandbox: always rolled back
    -- L6: patient clinical-detail editing and history
    res := res || ARRAY[ARRAY['L6', 'A edits medications + care plan with a note', 'OK rows=1', pg_temp.run_as(true, a, format(
      'UPDATE patients SET medications = ''Donepezil 5 mg at night (rehearsal edit).'', care_plan = ''Rehearsal care plan.'', change_note = ''Rehearsal edit'' WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'one history row written', 'OK:1', pg_temp.run_as(true, a, format('SELECT count(*)::text FROM patient_revisions WHERE patient_id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'changed_fields lists exactly the edited fields', 'OK:{medications,care_plan}', pg_temp.run_as(true, a, format(
      'SELECT changed_fields::text FROM patient_revisions WHERE patient_id = %s AND revision_number = 1', pa))]];
    res := res || ARRAY[ARRAY['L6', 'history keeps the previous values', 'OK:true', pg_temp.run_as(true, a, format(
      'SELECT (previous_medications = %L AND previous_care_plan = %L)::text FROM patient_revisions WHERE patient_id = %s AND revision_number = 1', orig_meds, orig_care, pa))]];
    res := res || ARRAY[ARRAY['L6', 'history records note and author', 'OK:Rehearsal edit/true', pg_temp.run_as(true, a, format(
      'SELECT change_note || ''/'' || (changed_by_doctor_id = %s)::text FROM patient_revisions WHERE patient_id = %s AND revision_number = 1', a, pa))]];
    res := res || ARRAY[ARRAY['L6', 'change_note is NULL at rest on the patient row', 'OK:NULL', pg_temp.run_as(true, a, format('SELECT change_note FROM patients WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'new value is stored on the patient', 'OK:Donepezil 5 mg at night (rehearsal edit).', pg_temp.run_as(true, a, format('SELECT medications FROM patients WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'no-change update succeeds', 'OK rows=1', pg_temp.run_as(true, a, format('UPDATE patients SET medications = medications WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', '... and writes no history row', 'OK:1', pg_temp.run_as(true, a, format('SELECT count(*)::text FROM patient_revisions WHERE patient_id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'edit without a note is allowed (note optional)', 'OK rows=1', pg_temp.run_as(true, a, format(
      'UPDATE patients SET allergies = ''No known drug allergies (rehearsal).'' WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'second history row numbered 2, note NULL', 'OK:2/NULL', pg_temp.run_as(true, a, format(
      'SELECT max(revision_number)::text || ''/'' || coalesce(max(change_note) FILTER (WHERE revision_number = 2), ''NULL'') FROM patient_revisions WHERE patient_id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'owner edit without a signed-in doctor refused', 'ERR 42501%signed-in doctor%', pg_temp.run_as(false, NULL, format(
      'UPDATE patients SET allergies = ''x'' WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'app cannot INSERT history', 'ERR 42501%', pg_temp.run_as(true, a, format(
      'INSERT INTO patient_revisions (patient_id, revision_number, changed_by_doctor_id, changed_fields, previous_recorded_condition, previous_updated_at) VALUES (%s, 9, %s, ''{x}'', ''x'', now())', pa, a))]];
    res := res || ARRAY[ARRAY['L6', 'app cannot UPDATE history', 'ERR 42501%', pg_temp.run_as(true, a, 'UPDATE patient_revisions SET change_note = ''x''')]];
    res := res || ARRAY[ARRAY['L6', 'owner cannot UPDATE history (append-only)', 'ERR 42501%append-only%', pg_temp.run_as(false, a, 'UPDATE patient_revisions SET change_note = ''x''')]];
    res := res || ARRAY[ARRAY['L6', 'owner cannot DELETE history', 'ERR 42501%never deleted%', pg_temp.run_as(false, a, 'DELETE FROM patient_revisions')]];
    res := res || ARRAY[ARRAY['L6', 'future birth date refused', 'ERR 23514%future%', pg_temp.run_as(true, a, format(
      'UPDATE patients SET date_of_birth = replica_today() + 1 WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'baseline later than first visit refused', 'ERR 23514%Baseline cannot be later%', pg_temp.run_as(true, a, format(
      'UPDATE patients SET baseline_date = replica_today() - 1 WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'invalid gender value refused', 'ERR 23514%', pg_temp.run_as(true, a, format(
      'UPDATE patients SET gender = ''Unknown'' WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'B editing A''s patient changes 0 rows', 'OK rows=0', pg_temp.run_as(true, b, format(
      'UPDATE patients SET medications = ''x'' WHERE id = %s', pa))]];
    res := res || ARRAY[ARRAY['L6', 'failed edits left no extra history', 'OK:2', pg_temp.run_as(true, a, format('SELECT count(*)::text FROM patient_revisions WHERE patient_id = %s', pa))]];

    -- L7: visit corrections with an audit trail
    res := res || ARRAY[ARRAY['L7', 'correction without a reason refused', 'ERR 23514%reason is required%', pg_temp.run_as(true, a, format(
      'UPDATE visits SET clinician_notes = ''Corrected note.'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'correction with a reason accepted', 'OK rows=1', pg_temp.run_as(true, a, format(
      'UPDATE visits SET clinician_notes = ''Corrected note.'', correction_reason = ''Transcription error'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'one visit history row', 'OK:1', pg_temp.run_as(true, a, format('SELECT count(*)::text FROM visit_revisions WHERE visit_id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'changed_fields = {clinician_notes}', 'OK:{clinician_notes}', pg_temp.run_as(true, a, format(
      'SELECT changed_fields::text FROM visit_revisions WHERE visit_id = %s AND revision_number = 1', va))]];
    res := res || ARRAY[ARRAY['L7', 'history keeps the previous note', 'OK:true', pg_temp.run_as(true, a, format(
      'SELECT (previous_clinician_notes = %L)::text FROM visit_revisions WHERE visit_id = %s AND revision_number = 1', orig_notes, va))]];
    res := res || ARRAY[ARRAY['L7', 'history records reason and author', 'OK:Transcription error/true', pg_temp.run_as(true, a, format(
      'SELECT correction_reason || ''/'' || (corrected_by_doctor_id = %s)::text FROM visit_revisions WHERE visit_id = %s AND revision_number = 1', a, va))]];
    res := res || ARRAY[ARRAY['L7', 'correction_reason is NULL at rest on the visit', 'OK:NULL', pg_temp.run_as(true, a, format('SELECT correction_reason FROM visits WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'personal care 0.5 refused', 'ERR 23514%', pg_temp.run_as(true, a, format(
      'UPDATE visits SET cdr_personal_care = 0.5, correction_reason = ''x'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'CDR-SB not equal to box sum refused', 'ERR 23514%sum%', pg_temp.run_as(true, a, format(
      'UPDATE visits SET cdr_sb = cdr_sb + 0.5, correction_reason = ''x'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'partial CDR boxes refused', 'ERR 23514%', pg_temp.run_as(true, a, format(
      'UPDATE visits SET cdr_memory = NULL, correction_reason = ''x'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'future visit date refused', 'ERR 23514%future%', pg_temp.run_as(true, a, format(
      'UPDATE visits SET visit_date = replica_today() + 1, correction_reason = ''x'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'duplicate visit date refused', 'ERR 23505%', pg_temp.run_as(true, a, format(
      'UPDATE visits SET visit_date = %L, correction_reason = ''x'' WHERE id = %s', v2date, va))]];
    res := res || ARRAY[ARRAY['L7', 'visit before baseline refused', 'ERR 23514%baseline%', pg_temp.run_as(true, a, format(
      'UPDATE visits SET visit_date = %L, correction_reason = ''x'' WHERE id = %s', base - 1, va))]];
    res := res || ARRAY[ARRAY['L7', 'refused corrections left no history', 'OK:1', pg_temp.run_as(true, a, format('SELECT count(*)::text FROM visit_revisions WHERE visit_id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'score correction (memory 0.5 -> 1, CDR-SB +0.5) accepted', 'OK rows=1', pg_temp.run_as(true, a, format(
      'UPDATE visits SET cdr_memory = 1, cdr_sb = cdr_sb + 0.5, correction_reason = ''Memory box mis-entered'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'second history row lists both score fields', 'OK:2:{cdr_memory,cdr_sb}', pg_temp.run_as(true, a, format(
      'SELECT revision_number::text || '':'' || changed_fields::text FROM visit_revisions WHERE visit_id = %s ORDER BY revision_number DESC LIMIT 1', va))]];
    res := res || ARRAY[ARRAY['L7', 'B correcting A''s visit changes 0 rows', 'OK rows=0', pg_temp.run_as(true, b, format(
      'UPDATE visits SET clinician_notes = ''x'', correction_reason = ''x'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'app cannot UPDATE visit history', 'ERR 42501%', pg_temp.run_as(true, a, 'UPDATE visit_revisions SET correction_reason = ''x''')]];
    res := res || ARRAY[ARRAY['L7', 'owner cannot UPDATE visit history (append-only)', 'ERR 42501%append-only%', pg_temp.run_as(false, a, 'UPDATE visit_revisions SET correction_reason = ''x''')]];
    res := res || ARRAY[ARRAY['L7', 'owner cannot DELETE visit history', 'ERR 42501%never deleted%', pg_temp.run_as(false, a, 'DELETE FROM visit_revisions')]];
    res := res || ARRAY[ARRAY['L7', 'owner correction without a signed-in doctor refused', 'ERR 42501%signed-in doctor%', pg_temp.run_as(false, NULL, format(
      'UPDATE visits SET clinician_notes = ''x'', correction_reason = ''x'' WHERE id = %s', va))]];
    res := res || ARRAY[ARRAY['L7', 'app cannot re-attribute a visit', 'ERR 42501%', pg_temp.run_as(true, a, format(
      'UPDATE visits SET created_by_doctor_id = %s WHERE id = %s', b, va))]];
    res := res || ARRAY[ARRAY['L7', 'A adds a new visit for own patient', 'OK rows=1', pg_temp.run_as(true, a, format(
      'INSERT INTO visits (patient_id, visit_date, cdr_sb, mmse, created_by_doctor_id) VALUES (%s, replica_today() - 2, 2.5, 27, %s)', pa, a))]];
    res := res || ARRAY[ARRAY['L7', 'new visit attributed to another doctor refused', 'ERR 23514%does not own%', pg_temp.run_as(true, a, format(
      'INSERT INTO visits (patient_id, visit_date, cdr_sb, created_by_doctor_id) VALUES (%s, replica_today() - 3, 2.5, %s)', pa, b))]];

    RAISE EXCEPTION 'SANDBOX_ROLLBACK';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANDBOX_ROLLBACK' THEN
      res := res || ARRAY[ARRAY['harness', 'unexpected exception', 'none', SQLERRM]];
    END IF;
  END;

  RETURN QUERY SELECT res[i][1], res[i][2], res[i][4] LIKE res[i][3], res[i][4] FROM generate_subscripts(res, 1) AS i;
END
$g$;

SELECT * FROM pg_temp.group2();

import { packNotes } from './cdr-interview.mjs';
import domains from './cdr-domains.json' with { type: 'json' };
import { all, get, run, textOrNull } from './store.mjs';
import { today, patientFor } from './clinical.mjs';
export { domains };
const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };

// Visit columns under the names the page templates use (form field "cdr_care" = cdr_personal_care).
export const VISIT_COLUMNS = `v.id::int AS id, v.patient_id::int AS patient, to_char(v.visit_date, 'YYYY-MM-DD') AS date, v.visit_code,
  v.cdr_memory::float8 AS cdr_memory, v.cdr_orientation::float8 AS cdr_orientation, v.cdr_judgment::float8 AS cdr_judgment,
  v.cdr_community::float8 AS cdr_community, v.cdr_home::float8 AS cdr_home, v.cdr_personal_care::float8 AS cdr_care,
  v.cdr_sb::float8 AS score, v.mmse::int AS mmse, v.adas_cog13::float8 AS adas13, v.faq::int AS faq, v.npi_total::int AS npi_total,
  v.clinician_notes AS notes`;
export const visitsFor = patient => all(`SELECT ${VISIT_COLUMNS} FROM visits v WHERE v.patient_id = $1 ORDER BY v.visit_date, v.id`, patient);
export const visitHistory = visit => all(`SELECT r.revision_number, r.changed_fields, r.correction_reason,
    to_char(r.corrected_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') AS corrected_at, d.display_name AS corrected_by,
    to_char(r.previous_visit_date, 'YYYY-MM-DD') AS previous_date, r.previous_cdr_sb::float8 AS previous_score
  FROM visit_revisions r JOIN doctors d ON d.id = r.corrected_by_doctor_id
  WHERE r.visit_id = $1 ORDER BY r.revision_number DESC`, visit);

export function validateScores(form) {
  const boxes = domains.map(d => form.get('cdr_' + d.key));
  const count = boxes.filter(v => v !== null && v !== '').length;
  if (count && count !== 6) fail('Rate all six CDR domains before recording the assessment.');
  const values = boxes.map((v, i) => {
    if (v === null || v === '') return null;
    const n = Number(v);
    if (!String(v).trim() || !domains[i].options.some(o => o.value === n)) fail('Invalid rating for ' + domains[i].label + '.');
    return n;
  });
  const raw = form.get('cdr_sb') ?? form.get('score');
  let score = raw === null || raw === '' ? null : Number(raw);
  if (score !== null && (!String(raw).trim() || !Number.isFinite(score) || score < 0 || score > 18 || !Number.isInteger(score * 2))) fail('CDR-SB must be between 0 and 18 in half-point steps.');
  if (count === 6) {
    const sum = values.reduce((a, b) => a + b, 0);
    if (score !== null && Math.abs(score - sum) > 1e-6) fail('CDR-SB must equal the sum of the six domain ratings.');
    score = sum;
  }
  const optional = [['mmse', 30, 1], ['adas13', 85, 10], ['faq', 30, 1], ['npi_total', 144, 1]].map(([key, max, precision]) => {
    const raw = form.get(key);
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    if (!raw.trim() || !Number.isFinite(n) || n < 0 || n > max || Math.abs(n * precision - Math.round(n * precision)) > 1e-6) fail('Check the range and precision of ' + key + '.');
    return n;
  });
  return { score, values, optional, count };
}

// New visits are INSERTed; corrections UPDATE the visit with a required reason, and the database
// keeps the previous values in visit_revisions (trigger visits_record_revision).
export async function saveAssessment(form, doctor, requireDomains = true, edit = false) {
  const patient = await patientFor(form.get('patient'), doctor);
  if (!patient) fail('Choose a patient assigned to your account.');
  const date = form.get('date') || '';
  const parsed = new Date(date);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date || date > today()) fail('Choose a valid visit date that is not in the future.');
  if (patient.baseline && date < patient.baseline) fail('This visit date is earlier than the patient’s registered history. Check the date or contact your administrator.');
  const id = edit ? Number(form.get('id')) || 0 : 0;
  if (edit && !await get('SELECT id FROM visits WHERE id = $1 AND patient_id = $2', id, patient.id)) fail('Assessment not found.');
  if (await get('SELECT id FROM visits WHERE patient_id = $1 AND visit_date = $2 AND id <> $3', patient.id, date, id)) fail('A visit already exists for this patient on this date.');
  const scores = validateScores(form);
  if (requireDomains && scores.count !== 6) fail('Rate all six CDR domains before recording the assessment.');
  const reason = edit ? textOrNull(form.get('correction_reason'), 2000) : null;
  if (edit && !reason) fail('Give a reason for correcting this assessment.');
  const values = [date, scores.score, packNotes(form), ...scores.values, ...scores.optional, null];
  if (edit) {
    await run(`UPDATE visits SET visit_date = $1, cdr_sb = $2, clinician_notes = $3, cdr_memory = $4, cdr_orientation = $5,
        cdr_judgment = $6, cdr_community = $7, cdr_home = $8, cdr_personal_care = $9, mmse = $10, adas_cog13 = $11, faq = $12,
        npi_total = COALESCE($13, npi_total), visit_code = COALESCE($14::text, visit_code), correction_reason = $15
      WHERE id = $16 AND patient_id = $17`, ...values, reason, id, patient.id);
  } else {
    await run(`INSERT INTO visits (visit_date, cdr_sb, clinician_notes, cdr_memory, cdr_orientation, cdr_judgment, cdr_community,
        cdr_home, cdr_personal_care, mmse, adas_cog13, faq, npi_total, visit_code, patient_id, created_by_doctor_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`, ...values, patient.id, doctor);
  }
  return '/patient?patient=' + patient.id + '&recorded=1';
}

import { all, get, run, textOrNull } from './store.mjs';

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const invalid = message => Object.assign(new Error(message), { status: 400 });

// Patient columns under the names the page templates use.
export const PATIENT_COLUMNS = `p.id::int AS id, p.reference, p.reference AS name, p.recorded_condition AS condition,
  to_char(p.date_of_birth, 'YYYY-MM-DD') AS dob, p.gender, p.education_years, p.apoe4_allele_count,
  p.contact_phone AS phone, to_char(p.baseline_date, 'YYYY-MM-DD') AS baseline,
  p.trajectory_classification AS trend, p.clinical_history AS history, p.medications, p.allergies, p.care_plan`;

export const patientFor = (id, doctor) =>
  get(`SELECT ${PATIENT_COLUMNS} FROM patients p WHERE p.id = $1 AND p.doctor_id = $2`, Number(id) || 0, doctor);

export function validatePatientDetails(form) {
  for (const [key,max] of [['education_years',30],['apoe4_allele_count',2]]) {
    const raw = form.get(key);
    if (raw !== null && raw !== '' && (!Number.isInteger(Number(raw)) || Number(raw)<0 || Number(raw)>max || !String(raw).trim())) throw invalid('Enter a valid ' + key.replaceAll('_',' ') + '.');
  }
  const baseline = form.get('baseline');
  if (baseline && (!/^\d{4}-\d\d-\d\d$/.test(baseline) || !Number.isFinite(+new Date(baseline)) || new Date(baseline).toISOString().slice(0, 10) !== baseline || baseline > today())) throw invalid('Enter a valid baseline date.');
  if (!['', 'Stable', 'Gradual decline', 'Rapid decline'].includes(form.get('trend') || '')) throw invalid('Choose a valid trajectory classification.');
  if (!['', 'Female', 'Male', 'Other', 'Not recorded'].includes(form.get('gender') || '')) throw invalid('Choose a valid gender.');
  const dob = form.get('dob');
  if (!dob) return;
  const date = new Date(dob);
  if (!/^\d{4}-\d\d-\d\d$/.test(dob) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== dob || dob > today()) {
    throw invalid('Enter a valid birth date that is not in the future.');
  }
}

// One UPDATE: the database records the previous values, the changed fields and the note
// in patient_revisions (trigger patients_record_revision).
export async function savePatientDetails(form, patient, doctor) {
  const condition = textOrNull(form.get('condition'), 150);
  if (!condition) throw invalid('Check the condition field.');
  const result = await run(`UPDATE patients SET recorded_condition = $1, date_of_birth = $2, contact_phone = $3,
      medications = $4, allergies = $5, care_plan = $6, gender = $7, baseline_date = $8,
      trajectory_classification = COALESCE($9, trajectory_classification), clinical_history = $10, change_note = $11,
      education_years = CASE WHEN $14 THEN $15::smallint ELSE education_years END,
      apoe4_allele_count = CASE WHEN $16 THEN $17::smallint ELSE apoe4_allele_count END
    WHERE id = $12 AND doctor_id = $13`,
    condition, textOrNull(form.get('dob'), 10), textOrNull(form.get('phone'), 80),
    textOrNull(form.get('medications')), textOrNull(form.get('allergies')), textOrNull(form.get('care_plan')),
    textOrNull(form.get('gender'), 20), textOrNull(form.get('baseline'), 10), textOrNull(form.get('trend'), 20),
    textOrNull(form.get('history')), textOrNull(form.get('change_note'), 2000), patient, doctor,
    form.has('education_years'), textOrNull(form.get('education_years'), 3),
    form.has('apoe4_allele_count'), textOrNull(form.get('apoe4_allele_count'), 1));
  if (result.changes !== 1) throw invalid('Choose a patient from your workspace.');
}

export const patientHistory = patient => all(`SELECT r.revision_number, r.changed_fields, r.change_note,
    to_char(r.changed_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') AS changed_at, d.display_name AS changed_by
  FROM patient_revisions r JOIN doctors d ON d.id = r.changed_by_doctor_id
  WHERE r.patient_id = $1 ORDER BY r.revision_number DESC LIMIT 50`, patient);

export async function clinicalOverview(doctor) {
  const visits = await get('SELECT count(*)::int AS n FROM visits v JOIN patients p ON p.id = v.patient_id WHERE p.doctor_id = $1', doctor);
  return { visitCount: visits.n };
}

const actions = {
  '/patients/edit': 'Patient updated', '/assessments': 'Assessment recorded', '/visits': 'Assessment added',
  '/visits/edit': 'Assessment corrected', '/flags': 'Patient marked for follow-up', '/flags/resolve': 'Follow-up flag resolved',
  '/reports': 'Report created', '/account': 'Profile updated', '/account/password': 'Password updated',
  '/account/sessions': 'Other sessions revoked'
};
export async function auditAction(doctor, path) {
  if (actions[path]) await run('INSERT INTO audit_events (doctor_id, action, request_path) VALUES ($1, $2, $3)', doctor, actions[path], path);
}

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
  const protectedFields = ['name', 'reference', 'dob', 'date_of_birth', 'age', 'gender', 'education_years', 'apoe4_allele_count', 'baseline', 'baseline_date', 'trend', 'phone', 'doctor_id', 'condition'];
  if (protectedFields.some(key => form.has(key))) throw invalid('Patient identity and fixed information cannot be edited from this account.');
}

// One UPDATE: the database records the previous values, the changed fields and the note
// in patient_revisions (trigger patients_record_revision).
export async function savePatientDetails(form, patient, doctor) {
  validatePatientDetails(form);
  const condition = (await patientFor(patient, doctor))?.condition;
  const result = await run(`UPDATE patients SET recorded_condition = $1, medications = $2,
      allergies = $3, care_plan = $4, clinical_history = $5, change_note = $6
    WHERE id = $7 AND doctor_id = $8`, condition, textOrNull(form.get('medications')),
    textOrNull(form.get('allergies')), textOrNull(form.get('care_plan')),
    textOrNull(form.get('history')), textOrNull(form.get('change_note'), 2000), patient, doctor);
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

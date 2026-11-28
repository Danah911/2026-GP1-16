const channels = [['score',0,18],['mmse',0,30],['adas13',0,85],['faq',0,30]];
const present = x => x !== null && x !== undefined && x !== '';
const fail = message => { throw new Error(message); };
function numeric(value, min, max) {
  if (!present(value)) return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) fail('A model input is outside its supported range.');
  return n;
}
function dateValue(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) fail('Invalid assessment date.');
  const n = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(n) || new Date(n).toISOString().slice(0,10) !== value) fail('Invalid assessment date.');
  return n;
}
export function buildForecastInput(patient, records) {
  const visits = records.filter(v => channels.some(([k]) => present(v[k]))).sort((a,b)=>a.date.localeCompare(b.date));
  if (visits.length < 2 || visits.filter(v=>present(v.score)).length < 2) fail('Record at least two CDR-SB assessments before generating a forecast.');
  if (!present(visits.at(-1).score)) fail('The latest eligible visit needs a CDR-SB score.');
  const dates = visits.map(v=>dateValue(v.date));
  if (dates.some((d,i)=>i && d <= dates[i-1])) fail('Assessment dates must be unique and increasing.');
  const today = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Riyadh'});
  if (visits.at(-1).date > today) fail('Future assessment dates are not supported.');
  const year = 365.25 * 86400000;
  const times = dates.map(d=>(d-dates[0])/year);
  const education = patient.education_years;
  // Preserve clinical education values above the training range; do not clip them.
  const modelEducation = present(education) && Number(education)>20 ? null : education;
  const staticFields = [
    [patient.dob ? (dates[0]-dateValue(patient.dob))/year : null,0,120],
    [patient.gender==='Female' ? 1 : patient.gender==='Male' ? 0 : null,0,1],
    [modelEducation,0,20],[patient.apoe4_allele_count,0,2]
  ];
  if (present(patient.apoe4_allele_count) && ![0,1,2].includes(Number(patient.apoe4_allele_count))) fail('APOE4 count must be 0, 1 or 2.');
  return {
  payload: {
    times,
    values: visits.map(v=>channels.map(([k,min,max])=>numeric(v[k],min,max))),
    masks: visits.map(v=>channels.map(([k])=>present(v[k])?1:0)),
    static: staticFields.map(([v,min,max])=>numeric(v,min,max)),
    static_mask: staticFields.map(([v])=>present(v)?1:0),
    future_times: [6,12,24].map(h=>times.at(-1)+h/12)
  },

  // Preserve the exact raw inputs for database persistence.
  inputVisits: visits.map((v,i)=>({
    visitId: v.id,
    visitDate: v.date,
    tYears: times[i],
    values: {
      cdrsb: present(v.score) ? Number(v.score) : null,
      mmse: present(v.mmse) ? Number(v.mmse) : null,
      adas13: present(v.adas13) ? Number(v.adas13) : null,
      faq: present(v.faq) ? Number(v.faq) : null
    }
  })),

  staticInputs: {
    baseline_age: present(staticFields[0][0]) ? Number(staticFields[0][0]) : null,
    female: present(staticFields[1][0]) ? Number(staticFields[1][0]) : null,
    education: present(staticFields[2][0]) ? Number(staticFields[2][0]) : null,
    apoe4_count: present(staticFields[3][0]) ? Number(staticFields[3][0]) : null
  },

  lastVisit: visits.at(-1).date,
  missingStatic: ['Age at first visit','Sex','Education','APOE4']
    .filter((_,i)=>!present(staticFields[i][0])),
  educationOutOfRange: present(education) && Number(education)>20
};
}
export async function getPatientForecast(patient, records) {
  const input = buildForecastInput(patient,records);
  let response;
  try {
    response = await fetch(new URL('/predict',process.env.MODEL_API_URL || 'http://127.0.0.1:8000'), {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(input.payload), signal:AbortSignal.timeout(30000)
    });
  } catch { fail('The model service is unavailable or timed out. Check that the API is running.'); }
  if (!response.ok) fail('The model service could not process this request.');
  let body;
  try { body = await response.json(); } catch { fail('The model service returned an unreadable response.'); }
  if (body.status!=='success' || body.predicted_channel!=='cdrsb' || !Array.isArray(body.predictions) || body.predictions.length!==3) fail('Unexpected model response.');
  const predictions = body.predictions.map((p,i)=>{
    const months=[6,12,24][i];
    if (['mean','sigma','lower_90','upper_90','delta_years','future_time'].some(k=>typeof p[k]!=='number' || !Number.isFinite(p[k]))) fail('The model returned invalid numbers.');
    if (p.sigma<=0 || p.lower_90<0 || p.upper_90>18 || p.lower_90>p.upper_90 || Math.abs(p.delta_years-months/12)>1e-4 || Math.abs(p.future_time-input.payload.future_times[i])>1e-4) fail('The model returned an invalid prediction interval or horizon.');
    // The model clips intervals to the scale; out-of-scale means retain the UI warning.
    // A mean on the scale must still lie within its own reported interval.
    if (p.mean >= 0 && p.mean <= 18 && (p.mean < p.lower_90 || p.mean > p.upper_90)) fail('The model returned an estimate outside its prediction interval.');
    return {...p,months};
  });
return {
  predictions,
  payload: input.payload,
  lastVisit: input.lastVisit,
  missingStatic: input.missingStatic,
  educationOutOfRange: input.educationOutOfRange,
  inputVisits: input.inputVisits,
  staticInputs: input.staticInputs
};
}

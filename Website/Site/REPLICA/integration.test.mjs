import { createServer as createModelServer } from 'node:http';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { usePool, passwordHash } from './store.mjs';
import { createApp, configure } from './server.mjs';

// Runs the website against the real migrations in an in-process PostgreSQL (PGlite).
// No server, credentials or network are involved; every account and record here is a test fixture.
const migrations = process.env.REPLICA_MIGRATIONS_DIR
  ? new URL('file:///' + process.env.REPLICA_MIGRATIONS_DIR.replaceAll('\\', '/').replace(/\/?$/, '/'))
  : new URL('../../database-design/migrations/', import.meta.url);

const normalize = row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]));
// pg.Pool-shaped adapter. PGlite has one connection, so transactions are serialized.
function pgliteAdapter(db) {
  let queue = Promise.resolve();
  return {
    async connect() {
      let release;
      const done = new Promise(resolve => { release = resolve; });
      const previous = queue;
      queue = previous.then(() => done);
      await previous;
      return {
        query: async (text, params = []) => {
          const result = await db.query(text, params);
          return { rows: result.rows.map(normalize), rowCount: result.affectedRows ?? result.rows.length };
        },
        release: () => release()
      };
    },
    end: async () => {}
  };
}

test('doctor workflows, record history and access boundaries on PostgreSQL', async () => {
  const db = await PGlite.create();
  for (const name of ['0001_core_schema', '0002_integrity_rules', '0003_predictions', '0004_access_control', '0005_clinic_identity', '0006_login_domain']) {
    await db.exec(readFileSync(new URL(name + '.up.sql', migrations), 'utf8'));
  }
  await db.exec(readFileSync(new URL('../seed/register_supplied_model.sql', migrations), 'utf8'));
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows.map(normalize);
  const one = async (sql, params = []) => (await rows(sql, params))[0];

  // Fixture (as the PGlite superuser): 5 test doctors, 2 patients each.
  const password = 'ephemeral-test-only';
  const temporary = 'temporary-test-only';
  await db.transaction(async tx => {
    await tx.query("SET LOCAL replica.roster_provisioning = 'on'");
    await tx.query("INSERT INTO roster_policy (expected_doctors, patients_per_doctor, description) VALUES (5, 2, 'Test fixture')");
    await tx.query(`INSERT INTO doctors (display_name, email, password_hash, password_change_required, password_expires_at) VALUES
      ('First', 'first@example.test', $1, false, NULL), ('Second', 'second@example.test', $1, false, NULL),
      ('Third', 'third@example.test', $2, true, now() + interval '72 hours'),
      ('Fourth', 'fourth@example.test', $2, true, now() - interval '1 minute'),
      ('Fifth', 'fifth@example.test', NULL, false, NULL)`, [passwordHash(password), passwordHash(temporary)]);
    await tx.query(`INSERT INTO patients (doctor_id, reference, recorded_condition, gender, baseline_date, trajectory_classification)
      SELECT d.id, 'P-' || d.id || '0' || n, 'MCI', 'Female', DATE '2025-01-01', 'Stable'
      FROM doctors d CROSS JOIN generate_series(1, 2) AS n ORDER BY d.id, n`);
  });
  const patient = async reference => (await one('SELECT id::int AS id FROM patients WHERE reference = $1', [reference])).id;
  const p1 = await patient('P-101'), p2first = await patient('P-102'), p3 = await patient('P-301');
  assert.equal(p1, 1);

  usePool(pgliteAdapter(db));
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  configure({ port, production: false });
  const base = 'http://127.0.0.1:' + port;
  let cookie = '';
  const request = (path, body, origin = base) => fetch(base + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual',
    headers: { cookie, ...(body ? { origin } : {}) },
    body: body && new URLSearchParams(body)
  });
  async function login(email, secret = password) {
    const response = await request('/sign-in', { email, password: secret });
    assert.equal(response.status, 303, 'sign-in ' + email);
    cookie = response.headers.get('set-cookie').split(';')[0];
    return response.headers.get('location');
  }

  let modelCalls = 0;
  let lastPayload;
  const modelServer = createModelServer(async (req,res)=>{
    let body=''; for await (const chunk of req) body+=chunk;
    lastPayload=JSON.parse(body); modelCalls++;
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({status:'success',predicted_channel:'cdrsb',predictions:[6,12,24].map((m,i)=>({mean:2+i,sigma:.5,lower_90:2+i-1.6448536269514722*.5,upper_90:2+i+1.6448536269514722*.5,delta_years:m/12,future_time:lastPayload.future_times[i]}))}));
  });
  modelServer.listen(0,'127.0.0.1'); await once(modelServer,'listening');
  const oldModelUrl=process.env.MODEL_API_URL;
  process.env.MODEL_API_URL='http://127.0.0.1:'+modelServer.address().port;
  try {
    // Public pages, removed demo, protected pages
    assert.equal((await request('/')).status, 200);
    assert.doesNotMatch(await (await request('/sign-in')).text(), /Explore demo/);
    assert.equal((await request('/assessments')).headers.get('location'), '/sign-in');
    assert.equal((await request('/demo')).headers.get('location'), '/sign-in');
    assert.equal((await request('/demo/start', {})).headers.get('location'), '/sign-in');
    assert.equal((await request('/sign-in', { email: 'first@example.test', password }, 'https://untrusted.example')).status, 400);
    assert.equal((await request('/sign-in', { email: 'first@example.test', password: 'wrong-password' })).status, 400);

    // Doctor 1
    assert.equal(await login('FIRST@example.test'), '/welcome');
    assert.equal((await request('/welcome')).status, 200);
    const directory = await (await request('/patients')).text();
    assert.match(directory, /P-101/);
    assert.doesNotMatch(directory, /P-201/);
    for (const id of ['99999', '11', '', 'not-a-number']) {
      assert.equal((await request('/patients/edit?patient=' + id)).status, 404, 'No fallback for explicit patient ' + id);
      assert.equal((await request('/reports/new?patient=' + id)).status, 404);
      assert.equal((await request('/assessments?patient=' + id)).status, 404);
    }
    assert.equal((await request('/patients/edit?patient=' + p1)).status, 200);
    assert.equal((await request('/patients/edit')).status, 200);
    assert.equal((await request('/patients/new')).status, 404);
    assert.equal((await request('/patients/new', { reference: 'P-999', condition: 'MCI' })).status, 400);
    assert.equal((await one("SELECT count(*)::int AS n FROM patients WHERE reference = 'P-999'")).n, 0);

    // Assessments: validation, insert, duplicate
    const scores = { patient: String(p1), date: '2025-02-01', cdr_memory: '0.5', cdr_orientation: '1', cdr_judgment: '1', cdr_community: '1', cdr_home: '1', cdr_care: '0', cdr_sb: '4.5', mmse: '27', adas13: '14.2', faq: '2', npi_total: '' };
    for (const bad of [{ cdr_care: '0.5' }, { cdr_memory: '' }, { cdr_sb: '5' }, { date: '2024-12-01' }, { date: '2099-01-01' }, { mmse: '30.5' }, { adas13: '14.22' }]) {
      assert.equal((await request('/assessments', { ...scores, ...bad })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await request('/assessments', scores)).status, 303);
    assert.equal((await request('/assessments', scores)).status, 400);
    const visit = await one('SELECT id::int AS id, cdr_sb::float8 AS score, npi_total, adas_cog13::float8 AS adas13, created_by_doctor_id::int AS created_by, correction_reason FROM visits WHERE patient_id = $1', [p1]);
    assert.deepEqual([visit.score, visit.npi_total, visit.adas13, visit.created_by, visit.correction_reason], [4.5, null, 14.2, 1, null]);
    assert.equal((await request('/visits', { patient: String(p1), date: '2025-03-01', score: '0', mmse: '0' })).status, 303);
    assert.equal((await one("SELECT mmse FROM visits WHERE visit_date = '2025-03-01'")).mmse, 0);

    // Follow-up flags: one open flag per patient, updated in place
    assert.equal((await request('/flags', { patient: String(p1), reason: 'Review changes' })).status, 303);
    assert.equal((await request('/flags', { patient: String(p1), reason: 'Updated review reason' })).status, 303);
    assert.equal((await one('SELECT count(*)::int AS n FROM follow_up_flags WHERE patient_id = $1', [p1])).n, 1);
    assert.match(await (await request('/follow-up')).text(), /Updated review reason/);

    // Reports: snapshot, view, download; no deletion
    assert.equal((await request('/reports', { patient: String(p1), title: 'Review' })).status, 303);
    const report = (await one('SELECT id::int AS id FROM reports WHERE patient_id = $1', [p1])).id;
    assert.match(await (await request('/reports')).text(), /Draft/);
    const snapshot = await (await request('/reports/download/' + report)).text();
    assert.match(snapshot, /P-101/);
    assert.match(snapshot, /CDR-SB: 4.5/);
    assert.equal((await request('/reports/view/' + report)).status, 200);
    assert.equal((await request('/reports/delete', { id: String(report) })).status, 400);
    assert.equal((await one('SELECT count(*)::int AS n FROM reports')).n, 1);

    // Visit correction needs a reason and keeps the previous values
    assert.equal((await request('/visits/edit', { ...scores, id: String(visit.id), cdr_memory: '1', cdr_sb: '5' })).status, 400);
    assert.equal((await request('/visits/edit', { ...scores, id: String(visit.id), cdr_memory: '1', cdr_sb: '5', correction_reason: 'Memory box mis-entered' })).status, 303);
    const correction = await one('SELECT correction_reason, previous_cdr_sb::float8 AS previous, changed_fields FROM visit_revisions WHERE visit_id = $1', [visit.id]);
    assert.equal(correction.correction_reason, 'Memory box mis-entered');
    assert.equal(correction.previous, 4.5);
    assert.deepEqual(correction.changed_fields, ['cdr_memory', 'cdr_sb']);
    assert.equal((await one('SELECT correction_reason FROM visits WHERE id = $1', [visit.id])).correction_reason, null);
    assert.match(await (await request('/visits')).text(), /Memory box mis-entered/);
    assert.match(await (await request('/reports/download/' + report)).text(), /CDR-SB: 4.5/);

    // Patient edit with a change note is kept in the record history
    const edit = { patient: String(p1), medications: 'Donepezil 5 mg at night', change_note: 'Dose reduced' };
    assert.equal((await request('/patients/edit', { ...edit, baseline: '2025-06-01' })).status, 400);
    assert.equal((await request('/patients/edit', edit)).status, 303);
    const revision = await one('SELECT changed_fields, change_note, changed_by_doctor_id::int AS by FROM patient_revisions WHERE patient_id = $1', [p1]);
    assert.deepEqual([revision.changed_fields, revision.change_note, revision.by], [['medications'], 'Dose reduced', 1]);
    assert.match(await (await request('/patient?patient=' + p1)).text(), /Dose reduced/);

    const geneticEdit={...edit,education_years:'16',apoe4_allele_count:'0'};
    assert.equal((await request('/patients/edit',geneticEdit)).status,400);
    assert.deepEqual(await one('SELECT education_years,apoe4_allele_count FROM patients WHERE id=$1',[p1]),{education_years:null,apoe4_allele_count:null});
    assert.equal((await request('/patients/edit',{...geneticEdit,apoe4_allele_count:'3'})).status,400);
    assert.equal((await request('/patients/edit',{...geneticEdit,education_years:'16.5'})).status,400);
    const forecastPage=await (await request('/patient?patient='+p1+'&forecast=1')).text();
    assert.match(forecastPage,/90% prediction interval/);
    assert.match(forecastPage,/2.00/);
    assert.equal((await one("SELECT count(*)::int AS n FROM prediction_runs WHERE status='succeeded'")).n,1);
    assert.equal((await one('SELECT count(*)::int AS n FROM predictions')).n,3);
    assert.equal(modelCalls,1);
    assert.equal(lastPayload.static_mask[2],0);
    assert.equal(lastPayload.static[3],0);
    assert.equal(lastPayload.static_mask[3],0);
    assert.equal(lastPayload.values[1][0],0);
    assert.equal(lastPayload.masks[1][0],1);
    assert.equal(lastPayload.masks[1][2],0);
    assert.equal((await request('/patients/edit',{...edit,education_years:'',apoe4_allele_count:''})).status,400);
    assert.deepEqual(await one('SELECT education_years,apoe4_allele_count FROM patients WHERE id=$1',[p1]),{education_years:null,apoe4_allele_count:null});
    if (process.env.REPLICA_REAL_API_TEST) {
      process.env.MODEL_API_URL=process.env.REPLICA_REAL_API_TEST;
      const latest = await one('SELECT id::int AS id FROM visits WHERE patient_id=$1 ORDER BY visit_date DESC LIMIT 1',[p1]);
      assert.equal((await request('/visits/edit',{patient:String(p1),id:String(latest.id),date:'2025-03-01',cdr_sb:'1',mmse:'0',correction_reason:'Verify changed inputs with supplied model'})).status,303);
      const realPage=await (await request('/patient?patient='+p1+'&forecast=1')).text();
      assert.match(realPage,/90% prediction interval/,'Real supplied API returns forecasts through authenticated website');
      assert.doesNotMatch(realPage,/role="alert"/);
      assert.equal((await one("SELECT count(*)::int AS n FROM prediction_runs WHERE status='failed'")).n,0);
      assert.equal((await one("SELECT count(*)::int AS n FROM prediction_runs WHERE status='succeeded'")).n,2);
      const savedPredictions = await rows('SELECT predicted_mean::float8 AS mean FROM predictions WHERE prediction_run_id=(SELECT max(id) FROM prediction_runs) ORDER BY horizon_months');
      assert.equal(savedPredictions.length,3);
      for (const prediction of savedPredictions) assert.ok(realPage.includes(prediction.mean.toFixed(2)), 'Real API output persisted and displayed');
      process.env.MODEL_API_URL='http://127.0.0.1:'+modelServer.address().port;
    }

    // Every workspace page renders without leaking undefined/null from renamed columns
    for (const path of ['/welcome', '/workspace', '/patients', '/patient?patient=' + p1, '/patients/edit?patient=' + p1, '/visits',
      '/visits/edit?id=' + visit.id, '/assessments', '/reports', '/reports/new', '/follow-up', '/guide', '/account']) {
      const response = await request(path);
      assert.equal(response.status, 200, path);
      assert.doesNotMatch(await response.text(), />\s*(undefined|null|NaN)\s*</, path);
    }

    // Assessment page, account, activity
    const assessmentPage = await (await request('/assessments')).text();
    assert.equal((assessmentPage.match(/data-domain>/g) || []).length, 6);
    assert.doesNotMatch(assessmentPage, /cdr_care" value="0.5"/);
    assert.equal((await request('/account', { name: 'Changed' }, 'https://other.example')).status, 400);
    assert.equal((await request('/account', { name: 'Changed' })).status, 303);
    assert.deepEqual(await one('SELECT display_name, clinic, specialty FROM doctors WHERE id = 1'), { display_name: 'Changed', clinic: null, specialty: null });
    assert.equal((await request('/activity')).status,404);

    // Interview persists within the existing notes column; no schema changes.
    const interviewVisit={...scores,patient:String(p2first),interview_im1:'Yes',interview_so1:'Thursday',notes:'Interview complete'};
    assert.equal((await request('/assessments',interviewVisit)).status,303);
    const stored=await one('SELECT id::int AS id, clinician_notes FROM visits WHERE patient_id=$1',[p2first]);
    assert.match(stored.clinician_notes,/REPLICA-CDR-INTERVIEW-v1/);
    const savedAnswers=JSON.parse(stored.clinician_notes.split('\n').slice(1).join('\n')).answers;
    assert.equal(savedAnswers.im1,'Yes');
    assert.equal((await request('/visits/edit',{...scores,patient:String(p2first),id:String(stored.id),notes:'Edited note',interview_json:JSON.stringify(savedAnswers),correction_reason:'Clarified note'})).status,303);
    assert.match((await one('SELECT clinician_notes FROM visits WHERE id=$1',[stored.id])).clinician_notes,/Thursday/);
    assert.equal((await request('/reports',{patient:String(p2first),title:'Interview report'})).status,303);
    const interviewReport=await one("SELECT content FROM reports WHERE title='Interview report'");
    assert.match(interviewReport.content,/Does he\/she have a problem/);
    assert.doesNotMatch(interviewReport.content,/REPLICA-CDR-INTERVIEW-v1/);
    assert.equal((await request('/sign-in',{email:'missing-at',password})).status,400);
    assert.equal((await request('/sign-in',{email:'first@example.test',password:'1234567'})).status,400);

    // Transaction-local settings do not survive the request on the shared connection
    assert.deepEqual(await one("SELECT coalesce(current_setting('replica.current_doctor_id', true), '') AS doctor, current_user AS role"), { doctor: '', role: 'postgres' });

    // Sign-out revokes (does not delete) the session
    const firstCookie = cookie;
    assert.equal((await request('/sign-out', {})).headers.get('location'), '/');
    cookie = firstCookie;
    assert.equal((await request('/workspace')).headers.get('location'), '/sign-in');
    assert.equal((await one('SELECT count(*)::int AS n FROM sessions WHERE doctor_id = 1 AND revoked_at IS NOT NULL')).n, 1);

    // Doctor 2 cannot see or change doctor 1's records
    await login('second@example.test');
    assert.doesNotMatch(await (await request('/patients')).text(), /P-101/);
    assert.equal((await request('/patient?patient=' + p1)).status, 404);
    assert.equal((await request('/patient?patient=' + p1 + '&forecast=1')).status,404);
    assert.equal(modelCalls,1,'Unauthorized patient must not trigger inference');
    assert.equal((await request('/reports/view/' + report)).status, 404);
    assert.equal((await request('/reports/download/' + report)).status, 404);
    assert.equal((await request('/visits/edit?id=' + visit.id)).status, 404);
    assert.equal((await request('/assessments', { ...scores, date: '2025-04-01' })).status, 400);
    assert.equal((await request('/visits/edit', { ...scores, id: String(visit.id), correction_reason: 'x' })).status, 400);
    assert.equal((await request('/patients/edit', edit)).status, 400);
    assert.equal((await request('/flags', { patient: String(p2first), reason: 'Not mine' })).status, 400);
    const flag = (await one('SELECT id::int AS id FROM follow_up_flags WHERE patient_id = $1', [p1])).id;
    assert.equal((await request('/flags/resolve', { id: String(flag) })).status, 303);
    assert.equal((await one('SELECT count(*)::int AS n FROM follow_up_flags WHERE resolved_at IS NULL')).n, 1);
    assert.equal((await one('SELECT count(*)::int AS n FROM visits WHERE patient_id = $1', [p1])).n, 2);

    // Doctor 3 must replace the temporary password before seeing clinical data
    assert.equal(await login('third@example.test', temporary), '/change-password');
    assert.equal((await request('/workspace')).headers.get('location'), '/change-password');
    assert.equal((await request('/change-password')).status, 200);
    assert.equal((await request('/assessments', { ...scores, patient: String(p3), date: '2025-02-02' })).headers.get('location'), '/change-password');
    assert.equal((await one('SELECT count(*)::int AS n FROM visits WHERE patient_id = $1', [p3])).n, 0);
    assert.equal((await request('/account/password', { current: 'wrong', next: 'Abcd1234' })).status, 400);
    assert.equal((await request('/account/password', { current: temporary, next: '' })).status, 400);
    assert.equal((await request('/account/password', { current: temporary, next: 'Abcd1234' })).headers.get('location'), '/welcome');
    assert.deepEqual(await one('SELECT password_change_required, password_expires_at FROM doctors WHERE id = 3'), { password_change_required: false, password_expires_at: null });
    assert.match(await (await request('/patients')).text(), /P-301/);

    // Expired temporary password and not-activated account cannot sign in
    cookie = '';
    const expired = await request('/sign-in', { email: 'fourth@example.test', password: temporary });
    assert.equal(expired.status, 400);
    assert.match(await expired.text(), /expired/);
    assert.equal((await request('/sign-in', { email: 'fifth@example.test', password: 'anything-at-all' })).status, 400);

    // Doctor 1 resolves the flag: it is kept as history, not deleted
    await login('first@example.test');
    assert.equal((await request('/flags/resolve', { id: String(flag) })).status, 303);
    assert.equal((await one('SELECT count(*)::int AS n FROM follow_up_flags WHERE resolved_at IS NOT NULL AND resolved_by_doctor_id = 1')).n, 1);
    assert.match(await (await request('/follow-up')).text(), /Reviewed flags[\s\S]*Updated review reason/);
  } finally {
    if(oldModelUrl===undefined) delete process.env.MODEL_API_URL; else process.env.MODEL_API_URL=oldModelUrl;
    await new Promise(resolve=>modelServer.close(resolve));
    server.close();
    await once(server, 'close');
    await db.close();
  }
});

import { interviewText } from './cdr-interview.mjs';
import { getPatientForecast } from './forecast-client.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transaction, actAs, all, get, run, passwordHash, verifyPassword, sessionHash, createPool, usePool, checkConnectionRole } from './store.mjs';
import { render, page, errorPage } from './views.mjs';
import { savePatientDetails, validatePatientDetails, clinicalOverview, auditAction, patientFor, patientHistory, PATIENT_COLUMNS } from './clinical.mjs';
import { saveAssessment, visitsFor, visitHistory, VISIT_COLUMNS } from './assessments.mjs';

async function persistForecastRun({ doctorId, patientId, forecast }) {
  const modelPayload = forecast.payload;
  const requestHash = createHash('sha256')
    .update(JSON.stringify(modelPayload))
    .digest('hex');

  // Find the registered model version.
  const model = await transaction(async () => {
    await actAs(doctorId);

    return get(
      `SELECT id
       FROM model_versions
       WHERE model_name = $1 AND version_label = $2`,
      'REPLICA GRU-ODE-Bayes',
      '1.0.0'
    );
  });

  if (!model) {
    throw new Error('The forecast model version is not registered.');
  }

  // Create a pending run and save its input snapshots.
  const runRecord = await transaction(async () => {
    await actAs(doctorId);

    const inserted = await run(
      `INSERT INTO prediction_runs
         (patient_id, model_version_id, requested_by_doctor_id,
          request_sha256)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (patient_id, model_version_id, request_sha256)
         WHERE status <> 'failed'
       DO NOTHING
       RETURNING id`,
      patientId,
      model.id,
      doctorId,
      requestHash
    );

    if (!inserted.rows.length) {
      const existing = await get(
        `SELECT id, status
         FROM prediction_runs
         WHERE patient_id = $1
           AND model_version_id = $2
           AND request_sha256 = $3
           AND status <> 'failed'`,
        patientId,
        model.id,
        requestHash
      );

      return { existing: true, ...existing };
    }

    const runId = inserted.rows[0].id;

    for (let i = 0; i < forecast.inputVisits.length; i++) {
      const visit = forecast.inputVisits[i];

      await run(
        `INSERT INTO prediction_input_visits
           (prediction_run_id, sequence_index, visit_id, visit_date, t_years)
         VALUES ($1, $2, $3, $4, $5)`,
        runId, i, visit.visitId, visit.visitDate, visit.tYears
      );

      for (const featureCode of ['cdrsb', 'mmse', 'adas13', 'faq']) {
        await run(
          `INSERT INTO prediction_input_values
             (prediction_run_id, sequence_index, feature_code, raw_value)
           VALUES ($1, $2, $3, $4)`,
          runId, i, featureCode, visit.values[featureCode]
        );
      }
    }

    for (const featureCode of [
      'baseline_age', 'female', 'education', 'apoe4_count'
    ]) {
      await run(
        `INSERT INTO prediction_static_inputs
           (prediction_run_id, feature_code, raw_value)
         VALUES ($1, $2, $3)`,
        runId, featureCode, forecast.staticInputs[featureCode]
      );
    }

    return { existing: false, id: runId, status: 'pending' };
  });


  // Reuse an existing run instead of inserting duplicate predictions.
  if (runRecord.existing) {
    if (runRecord.status === 'pending') {
      throw new Error('A forecast run with these inputs is already pending.');
    }

    return runRecord;
  }

  const runId = runRecord.id;

  try {
    const expectedHorizons = [6, 12, 24];

    for (const months of expectedHorizons) {
      const prediction = forecast.predictions.find(
        p => Number(p.months) === months
      );

      if (!prediction) {
        throw new Error(`Missing prediction for ${months} months.`);
      }

      if (
        !Number.isFinite(Number(prediction.mean)) ||
        !Number.isFinite(Number(prediction.sigma)) ||
        Number(prediction.sigma) <= 0 ||
        !Number.isFinite(Number(prediction.lower_90)) ||
        !Number.isFinite(Number(prediction.upper_90))
      ) {
        throw new Error(`Invalid prediction values for ${months} months.`);
      }
    }

    await transaction(async () => {
      await actAs(doctorId);

      for (const months of expectedHorizons) {
  const prediction = forecast.predictions.find(
    p => Number(p.months) === months
  );

  await run(
    `INSERT INTO predictions
       (prediction_run_id, target_feature, horizon_months,
        predicted_mean, predicted_sigma, interval_lower, interval_upper)
     VALUES ($1, 'cdrsb', $2, $3, $4, $5, $6)`,
    runId,
    months,
    prediction.mean,
    prediction.sigma,
    prediction.lower_90,
    prediction.upper_90
  );
}

      await run(
        `UPDATE prediction_runs
         SET status = 'succeeded',
             completed_at = now(),
             error_message = NULL
         WHERE id = $1`,
        runId
      );
    });

    return { id: runId, status: 'succeeded' };

  } catch (error) {
    const message = String(error.message || 'Forecast persistence failed.')
      .slice(0, 2000) || 'Forecast persistence failed.';

    await transaction(async () => {
      await actAs(doctorId);

      await run(
        `UPDATE prediction_runs
         SET status = 'failed',
             completed_at = now(),
             error_message = $2
         WHERE id = $1 AND status = 'pending'`,
        runId,
        message
      );
    });

    throw error;
  }
}


const SESSION_HOURS = 8;
let settings = null;
export function configure({ port, origin = 'http://127.0.0.1:' + port, production = process.env.NODE_ENV === 'production' }) {
  if (production && new URL(origin).protocol !== 'https:') throw new Error('Production requires an HTTPS PUBLIC_ORIGIN.');
  settings = {
    origin,
    secureCookie: new URL(origin).protocol === 'https:' ? '; Secure' : '',
    allowedHosts: production ? [new URL(origin).host] : [new URL(origin).host, 'localhost:' + port],
    allowedOrigins: production ? [origin] : [origin, 'http://localhost:' + port]
  };
}

const assets = new Map([
  ['/style.css', ['text/css', 'style.css']],
  ['/interface.js', ['text/javascript', 'interface.js']],
  ['/assessment.js', ['text/javascript', 'assessment.js']],
  ['/forms.js', ['text/javascript', 'forms.js']],
  ['/workspace.css', ['text/css', 'workspace.css']],
  ['/workspace.js', ['text/javascript', 'workspace.js']],
  ['/select-search.js', ['text/javascript', 'select-search.js']],
  ['/replica-beige.svg', ['image/svg+xml', 'replica-beige.svg']],
  ['/replica.webp', ['image/webp', 'replica.webp']],
  ['/replica-color.png', ['image/png', 'replica-color.png']]
]);
const attempts = new Map();
const dummyHash = passwordHash(randomBytes(32).toString('hex'));
const invalid = message => Object.assign(new Error(message), { status: 400 });
const required = (form, name, max = 150) => {
  const value = (form.get(name) || '').trim();
  if (!value || value.length > max) throw invalid('Check the ' + name + ' field.');
  return value;
};
const optional = (form, name, max = 150) => (form.get(name) || '').trim().slice(0, max) || null;
const cookie = (name, value, maxAge) => name + '=' + value + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + maxAge + settings.secureCookie;

const owned = (kind, doctor) => kind === 'reports'
  ? all(`SELECT r.id::int AS id, r.patient_id::int AS patient, p.reference AS name, r.title,
        to_char(r.created_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') AS created, r.delivery_status
      FROM reports r JOIN patients p ON p.id = r.patient_id WHERE p.doctor_id = $1 ORDER BY r.created_at DESC, r.id DESC`, doctor)
  : all(`SELECT ${VISIT_COLUMNS}, p.reference AS name
      FROM visits v JOIN patients p ON p.id = v.patient_id WHERE p.doctor_id = $1 ORDER BY v.visit_date DESC, v.id DESC`, doctor);
const flagsFor = (doctor, resolved = false) => all(`SELECT f.id::int AS id, f.patient_id::int AS patient, p.reference, f.reason,
    to_char(f.flagged_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') AS created,
    to_char(f.resolved_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') AS resolved
  FROM follow_up_flags f JOIN patients p ON p.id = f.patient_id
  WHERE p.doctor_id = $1 AND (f.resolved_at IS NOT NULL) = $2
  ORDER BY coalesce(f.resolved_at, f.flagged_at) DESC LIMIT 50`, doctor, resolved);

// A session is valid while unrevoked, unexpired, and the account may still sign in
// (activated, temporary password not expired).
async function sessionDoctor(token) {
  if (!token) return null;
  const doctor = await get(`SELECT d.id::int AS id, d.display_name AS name, d.email, d.clinic, d.specialty, d.password_change_required
      FROM sessions s JOIN doctors d ON d.id = s.doctor_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND app_doctor_may_sign_in(d.id)`, sessionHash(token));
  return doctor || null;
}

async function formBody(req) {
  if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) throw invalid('Unsupported form.');
  let body = '';
  for await (const chunk of req) {
    body += chunk.toString('latin1');
    if (body.length > 80_000) throw invalid('This form is too large.');
  }
  return new URLSearchParams(Buffer.from(body, 'latin1').toString('utf8'));
}

async function signIn(form, token, res) {
  const email = required(form, 'email', 254).toLowerCase();
  const password = form.get('password') || '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid('Enter a valid email address, such as name@example.com.');
  if (!password) throw invalid('Enter your password.');
  const now = Date.now();
  const bucket = attempts.get(email) || { count: 0, until: 0 };
  if (bucket.until < now) { bucket.count = 0; bucket.until = now + 600_000; }
  if (bucket.count >= 12) throw invalid('Too many attempts. Try again in ten minutes.');
  const account = await get(`SELECT doctor_id::int AS id, password_hash, password_change_required,
      password_expires_at IS NOT NULL AND password_expires_at <= now() AS expired
    FROM auth_credentials_for_email($1)`, email);
  if (password.length > 128 || !verifyPassword(password, account?.password_hash || dummyHash) || !account) {
    bucket.count++;
    attempts.set(email, bucket);
    throw invalid('Email or password is incorrect.');
  }
  attempts.delete(email);
  if (account.expired) throw invalid('Your temporary password has expired. Ask an administrator to reset it.');
  await actAs(account.id);
  await run('SELECT purge_stale_sessions()');
  if (token) await run('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', sessionHash(token));
  const newToken = randomBytes(32).toString('hex');
  await run(`INSERT INTO sessions (token_hash, doctor_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))`,
    sessionHash(newToken), account.id, SESSION_HOURS);
  res.setHeader('Set-Cookie', cookie('replica', newToken, SESSION_HOURS * 3600));
  return account.password_change_required ? '/change-password' : '/welcome';
}

async function changePassword(form, doctor, token) {
  const account = await get('SELECT password_hash FROM auth_credentials_for_email($1)', doctor.email);
  const current = form.get('current') || '';
  const next = form.get('next') || '';
  if (current.length > 128 || !account || !verifyPassword(current, account.password_hash)) throw invalid('The current password is incorrect.');
  if (!next) throw invalid('Enter a new password.');
  if (next.length > 128) throw invalid('The password is too long.');
  if (next === current) throw invalid('Choose a new password that differs from the current one.');
  // The database clears the forced-change requirement when the website sets a new password.
  await run('UPDATE doctors SET password_hash = $1 WHERE id = $2', passwordHash(next), doctor.id);
  await run('UPDATE sessions SET revoked_at = now() WHERE doctor_id = $1 AND token_hash <> $2 AND revoked_at IS NULL', doctor.id, sessionHash(token));
  return doctor.password_change_required ? '/welcome' : '/account?saved=1';
}

async function createReport(form, doctor, patient) {
  const title = required(form, 'title');
  const notes = (form.get('notes') || '').slice(0, 8000);
  const visits = await visitsFor(patient.id);
  const content = ['REPLICA Clinic', title, 'Patient ID: ' + patient.reference, 'Condition: ' + patient.condition,
    '', 'Clinical history', patient.history || 'No history recorded.', '', 'Medications', patient.medications || 'Not recorded', 'Allergies', patient.allergies || 'Not recorded', 'Care plan', patient.care_plan || 'Not recorded', '', 'Recorded assessments',
    ...visits.map(v => v.date + ' | CDR-SB: ' + (v.score ?? 'Not recorded') + ' | MMSE: ' + (v.mmse ?? 'Not recorded') + ' | ADAS-Cog 13: ' + (v.adas13 ?? 'Not recorded') + ' | FAQ: ' + (v.faq ?? 'Not recorded') + (v.notes ? ' | ' + interviewText(v.notes) : '')),
    '', 'Report notes', notes].join('\n');
  await run('INSERT INTO reports (patient_id, created_by_doctor_id, title, content) VALUES ($1, $2, $3, $4)', patient.id, doctor.id, title, content);
  return '/reports';
}

async function action(path, form, doctor, token, res) {
  if (path === '/sign-in') return signIn(form, token, res);
  if (!doctor) return '/sign-in';
  if (path === '/sign-out') {
    await run('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', sessionHash(token));
    res.setHeader('Set-Cookie', cookie('replica', '', 0));
    return '/';
  }
  if (path === '/account/password') return changePassword(form, doctor, token);
  if (doctor.password_change_required) return '/change-password';
  if (path === '/assessments') return saveAssessment(form, doctor.id);
  if (path === '/visits' || path === '/visits/edit') return saveAssessment(form, doctor.id, false, path.endsWith('/edit'));
  if (path === '/flags') {
    const patient = await patientFor(form.get('patient'), doctor.id);
    if (!patient) throw invalid('Choose a patient assigned to your account.');
    const reason = required(form, 'reason', 2000);
    const updated = await run('UPDATE follow_up_flags SET reason = $1 WHERE patient_id = $2 AND resolved_at IS NULL', reason, patient.id);
    if (!updated.changes) await run('INSERT INTO follow_up_flags (patient_id, reason, flagged_by_doctor_id) VALUES ($1, $2, $3)', patient.id, reason, doctor.id);
    return '/follow-up';
  }
  if (path === '/flags/resolve') {
    await run('UPDATE follow_up_flags SET resolved_at = now(), resolved_by_doctor_id = $1 WHERE id = $2 AND resolved_at IS NULL',
      doctor.id, Number(form.get('id')) || 0);
    return '/follow-up';
  }
  if (path === '/account') {
    if (form.has('clinic') || form.has('specialty')) throw invalid('Only your display name can be edited.');
    await run('UPDATE doctors SET display_name = $1 WHERE id = $2', required(form, 'name'), doctor.id);
    return '/account?saved=1';
  }
  if (path === '/account/sessions') {
    await run('UPDATE sessions SET revoked_at = now() WHERE doctor_id = $1 AND token_hash <> $2 AND revoked_at IS NULL', doctor.id, sessionHash(token));
    return '/account?saved=1';
  }
  if (!['/reports', '/patients/edit'].includes(path)) throw invalid('Unknown action.');
  const patient = await patientFor(form.get('patient'), doctor.id);
  if (!patient) throw invalid('Choose a patient from your workspace.');
  if (path === '/patients/edit') {
    validatePatientDetails(form);
    await savePatientDetails(form, patient.id, doctor.id);
    return '/patient?patient=' + patient.id;
  }
  return createReport(form, doctor, patient);
}

// Database errors become form errors; trigger messages written for people are shown as they are.
function asFormError(error) {
  if (error.status) return error;
  if (/does not own/.test(error.message || '')) return invalid('Choose a patient assigned to your account.');
  if (error.code === '23505') return invalid('That record already exists, for example a visit on the same date.');
  if (error.code === '42501') return invalid('This action is not permitted for your account.');
  if (error.code === '23514' && !error.constraint && (error.message || '').length < 200) return invalid(error.message);
  if (['23514', '23502', '22001', '22003', '22007', '22008', '22P02'].includes(error.code)) return invalid('Check the entered values.');
  return error;
}

const workspacePaths = ['/welcome', '/patient', '/assessments', '/reports/new', '/workspace', '/patients', '/guide',
  '/patients/edit', '/visits', '/visits/edit', '/reports', '/follow-up', '/account'];

async function pageData(path, url, doctor) {
  // The welcome screen shows only the greeting, so it needs no clinical data.
  if (path === '/welcome') return { doctor };
  const patients = await all(`SELECT ${PATIENT_COLUMNS},
      (SELECT v.cdr_sb::float8 FROM visits v WHERE v.patient_id = p.id AND v.cdr_sb IS NOT NULL ORDER BY v.visit_date DESC, v.id DESC LIMIT 1) AS last_score
    FROM patients p WHERE p.doctor_id = $1 ORDER BY p.reference, p.id`, doctor.id);
  const requestedPatient = url.searchParams.get('patient');
  const patient = patients.find(p => String(p.id) === requestedPatient) || patients[0];
  // Never substitute another record when an explicit patient was requested.
  if (url.searchParams.has('patient') && !patients.some(p => String(p.id) === requestedPatient)) return null;
  if (path === '/patients/edit' && !patient) return null;
  const data = { doctor, patients, patient, fromWorkspace: url.searchParams.get('from') === 'workspace', notice: url.searchParams.get('notice'), visits: patient ? await visitsFor(patient.id) : [], recorded: url.searchParams.has('recorded'), saved: url.searchParams.has('saved') };
  data.flags = await flagsFor(doctor.id);
  data.reports = await owned('reports', doctor.id);
  if (path === '/patient') {
    if (!patients.some(p => String(p.id) === url.searchParams.get('patient'))) return null;
    data.history = await patientHistory(patient.id);
  }
  if (path === '/workspace') Object.assign(data, await clinicalOverview(doctor.id));
  // Recorded scores for every assigned patient, for the overview, directory and follow-up visuals.
  if (['/workspace', '/patients', '/follow-up'].includes(path)) data.cohortVisits = await all(`SELECT v.patient_id::int AS patient,
      to_char(v.visit_date, 'YYYY-MM-DD') AS date, v.cdr_sb::float8 AS score, v.mmse::int AS mmse
    FROM visits v JOIN patients p ON p.id = v.patient_id WHERE p.doctor_id = $1 ORDER BY v.visit_date, v.id`, doctor.id);
  if (path === '/visits/edit') {
    data.editVisit = await get(`SELECT ${VISIT_COLUMNS} FROM visits v JOIN patients p ON p.id = v.patient_id WHERE v.id = $1 AND p.doctor_id = $2`,
      Number(url.searchParams.get('id')) || 0, doctor.id);
    if (!data.editVisit) return null;
    data.corrections = await visitHistory(data.editVisit.id);
  }
  if (path === '/visits') {
    data.rows = await owned('visits', doctor.id);
    data.corrections = await all(`SELECT p.reference, r.changed_fields, r.correction_reason, r.corrected_at::text, d.display_name AS corrected_by FROM visit_revisions r JOIN visits v ON v.id=r.visit_id JOIN patients p ON p.id=v.patient_id JOIN doctors d ON d.id=r.corrected_by_doctor_id WHERE p.doctor_id=$1 ORDER BY r.corrected_at DESC`, doctor.id);
  }
  if (path === '/reports') data.rows = data.reports;
  if (path === '/follow-up') data.resolvedFlags = await flagsFor(doctor.id, true);
  return data;
}

async function handleRequest(req, res) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  if (!settings.allowedHosts.includes(req.headers.host)) {
    res.writeHead(403);
    return res.end();
  }
  const url = new URL(req.url, settings.origin);
  const path = url.pathname;
  const token = (req.headers.cookie || '').match(/(?:^|;\s*)replica=([a-f0-9]{64})(?:;|$)/)?.[1];
  const redirect = location => { res.writeHead(303, { Location: location }); res.end(); };
  const send = (html, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); };
  try {
    if (req.method === 'POST') {
      if (!settings.allowedOrigins.includes(req.headers.origin)) throw invalid('Refresh this page before submitting the form.');
      const form = await formBody(req);
      const destination = await transaction(async () => {
        const doctor = await sessionDoctor(token);
        if (doctor) await actAs(doctor.id);
        const target = await action(path, form, doctor, token, res);
        if (doctor && !(doctor.password_change_required && path !== '/account/password')) await auditAction(doctor.id, path);
        return target;
      });
      const target = new URL(destination, settings.origin);
      const notices = {
        '/assessments': ['/patient', 'assessment'],
        '/visits': ['/patient', 'assessment'],
        '/visits/edit': ['/patient', 'correction'],
        '/patients/edit': ['/patient', 'patient'],
        '/reports': ['/reports', 'report'],
        '/flags': ['/follow-up', 'flag'],
        '/flags/resolve': ['/follow-up', 'review'],
        '/account': ['/account', 'account'],
        '/account/password': ['/account', 'password']
      };
      const notice = notices[path];
      if (notice && target.pathname === notice[0]) target.searchParams.set('notice', notice[1]);
      const next = target.pathname + target.search;
      if (req.headers.accept?.includes('application/json')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ redirect: next }));
      }
      return redirect(next);
    }
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    if (assets.has(path)) {
      const [type, file] = assets.get(path);
      res.writeHead(200, { 'Content-Type': type });
      return res.end(readFileSync(new URL('./public/' + file, import.meta.url)));
    }
    const outcome = await transaction(async () => {
      const doctor = await sessionDoctor(token);
      if (doctor) await actAs(doctor.id);
      if (['/', '/sign-in', '/caregiver'].includes(path)) return { html: render(path, { doctor }) };
      if (!doctor) return { location: '/sign-in' };
      if (path === '/change-password') return doctor.password_change_required ? { html: render(path, { doctor }) } : { location: '/account' };
      if (doctor.password_change_required) return { location: '/change-password' };
      if (path.startsWith('/reports/download/') || path.startsWith('/reports/view/')) {
        const report = await get(`SELECT r.id::int AS id, r.title, r.content, to_char(r.created_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') AS created
          FROM reports r JOIN patients p ON p.id = r.patient_id WHERE r.id = $1 AND p.doctor_id = $2`, Number(path.split('/').at(-1)) || 0, doctor.id);
        if (!report) return { html: errorPage('This report is unavailable.', 'Report unavailable'), status: 404 };
        if (path.startsWith('/reports/view/')) return { html: render('/report-view', { doctor, report, fromWorkspace: url.searchParams.get('from') === 'workspace' }) };
        return { download: report };
      }
      if (!workspacePaths.includes(path)) return { html: errorPage('This page is unavailable.', 'Page unavailable'), status: 404 };
      const data = await pageData(path, url, doctor);
      if (!data) return { html: errorPage('This record is unavailable.', 'Record unavailable'), status: 404 };
if (path === '/patient') return { patientPage: data, doctorId: doctor.id };      return { html: render(path, data) };
    }, { readOnly: true });

if (outcome.patientPage) {
  const data = outcome.patientPage;

  if (url.searchParams.get('forecast') === '1') {
    try {
      const forecast = await getPatientForecast(data.patient, data.visits);

      const savedRun = await persistForecastRun({
        doctorId: outcome.doctorId,
        patientId: data.patient.id,
        forecast
      });

      data.forecast = forecast;
      data.forecastRun = savedRun;
    } catch (error) {
      data.forecastError = error.message;
    }
  }

  return send(render(path, data));
}

    if (outcome.location) return redirect(outcome.location);
    if (outcome.download) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="replica-report-' + outcome.download.id + '.txt"' });
      return res.end(outcome.download.content);
    }
    return send(outcome.html, outcome.status);
  } catch (caught) {
    const error = asFormError(caught);
    if (res.headersSent) return res.end();
    if (error.status === 400 && path === '/sign-in' && !req.headers.accept?.includes('application/json')) return send(render(path, { error: error.message }), 400);
    if (req.headers.accept?.includes('application/json')) {
      res.writeHead(error.status || 500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: error.status ? error.message : 'Could not save the assessment. Try again.' }));
    }
    if (!error.status) console.error(error.code || error.name);
    send(errorPage(error.status ? error.message : 'The server could not complete your request. Try again in a moment.'), error.status || 500);
  }
}

export const createApp = () => createServer((req, res) => {
  handleRequest(req, res).catch(error => {
    console.error(error.code || error.name);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8791);
  configure({ port, origin: process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:' + port });
  usePool(createPool());
  const role = await checkConnectionRole();
  createApp().listen(port, process.env.BIND_HOST || '127.0.0.1', () =>
    console.log('REPLICA running at ' + settings.origin + ' (database ' + role.database + ', role ' + role.login + ')'));
}

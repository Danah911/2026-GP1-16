import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { usePool, checkConnectionRole } from './store.mjs';
import { createApp, configure } from './server.mjs';
import * as admin from './admin/lib.mjs';

// End-to-end rehearsal of the Neon setup, locally: the replica_clinic database with the real
// REPLICA Clinic roster, the replica_app_login role created and a doctor activated with the admin
// tools, and the website connected AS replica_app_login (not a superuser).
const design = new URL('../../database-design/', import.meta.url);
const read = path => readFileSync(new URL(path, design), 'utf8');
// Development labels that must never appear in the clinical workflow.
const LABELS = /synthetic|fictional|\bdemo\b|\bfake\b|\binvalid\b|\.invalid|\btest\b|SYN-/i;

function serialPool(db) {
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
          const r = await db.query(text, params);
          return { rows: r.rows.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]))), rowCount: r.affectedRows ?? r.rows.length };
        },
        release: () => release()
      };
    },
    end: async () => {}
  };
}

test('REPLICA Clinic: doctor sign-in, fixed assignments and no development labels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'replica-clinic-e2e-'));
  const open = username => PGlite.create({ dataDir: dir, username, database: 'replica_clinic' });
  const temporary = 'Tm9#qWv4!zLp2@xRs';
  let server;
  let db;
  try {
    db = await PGlite.create({ dataDir: dir });
    await db.exec('CREATE ROLE test_owner LOGIN CREATEROLE');
    await db.exec('CREATE DATABASE replica_clinic OWNER test_owner');
    await db.close();

    db = await open('test_owner');
    for (const name of ['0001_core_schema', '0002_integrity_rules', '0003_predictions', '0004_access_control', '0005_clinic_identity', '0006_login_domain']) {
      await db.exec(read(`migrations/${name}.up.sql`));
    }
    await db.exec(read('seed/replica_clinic_roster.sql'));
    const owner = { query: async (t, p = []) => { const r = await db.query(t, p); return { rows: r.rows, rowCount: r.affectedRows }; } };
    await admin.createLoginRole(owner, 'replica_app_login', 'Xq7#tLm2!vRp9@wZk4$e');
    await admin.activateDoctor(owner, { email: 'ahmed.alharbi@replica.com', temporaryPassword: temporary, admin: 'Administrator' });
    await db.close();

    db = await open('replica_app_login');
    usePool(serialPool(db));
    assert.deepEqual(await checkConnectionRole(), { login: 'replica_app_login', database: 'replica_clinic' });
    server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    configure({ port, production: false });
    const base = 'http://127.0.0.1:' + port;
    let cookie = '';
    const request = (path, body) => fetch(base + path, {
      method: body ? 'POST' : 'GET', redirect: 'manual',
      headers: { cookie, ...(body ? { origin: base } : {}) }, body: body && new URLSearchParams(body)
    });
    const page = async path => {
      const response = await request(path);
      assert.equal(response.status, 200, path);
      const html = await response.text();
      assert.doesNotMatch(html, LABELS, 'development label on ' + path + ': ' + (html.match(LABELS) || [''])[0]);
      return html;
    };

    for (const path of ['/', '/sign-in', '/caregiver']) await page(path);
    assert.equal((await request('/sign-in', { email: 'sara.alqahtani@replica.com', password: temporary })).status, 400);

    const signIn = await request('/sign-in', { email: 'Ahmed.Alharbi@replica.com', password: temporary });
    assert.equal(signIn.headers.get('location'), '/change-password');
    cookie = signIn.headers.get('set-cookie').split(';')[0];
    await page('/change-password');
    assert.equal((await request('/account/password', { current: temporary, next: 'Clinic-Password-2026' })).headers.get('location'), '/welcome');

    const welcome = await page('/welcome');
    assert.match(welcome, /Dr\. Ahmed Alharbi/);
    const patients = await page('/patients');
    for (let n = 1; n <= 10; n++) assert.match(patients, new RegExp('REP-' + String(n).padStart(4, '0')));
    assert.doesNotMatch(patients, /REP-0011/);
    for (const path of ['/workspace', '/patient?patient=1', '/patients/edit?patient=1', '/visits', '/visits/edit?id=1', '/assessments',
      '/reports', '/reports/new', '/follow-up', '/guide', '/account']) await page(path);
    assert.equal((await request('/patient?patient=11')).status, 404);
    assert.match(await page('/account'), /REPLICA Clinic/);

    // Seeded snapshot and a new report: clinic header, no labels
    const seeded = await (await request('/reports/download/1')).text();
    assert.match(seeded, /^REPLICA Clinic\nCognitive review — REP-000\d/);
    assert.doesNotMatch(seeded, LABELS);
    assert.equal((await request('/reports', { patient: '1', title: 'Quarterly review' })).status, 303);
    const created = await (await request('/reports/download/6')).text();
    assert.match(created, /^REPLICA Clinic\nQuarterly review\nPatient ID: REP-0001/);
    assert.doesNotMatch(created, LABELS);

    // Edits persist with history under the doctor's identity
    // (Read through the website: this connection sees nothing without a signed-in doctor.)
    const visitDate = (await page('/visits/edit?id=1')).match(/name="date" value="(\d{4}-\d\d-\d\d)"/)[1];
    assert.equal((await request('/visits/edit', { patient: '1', id: '1', date: visitDate,
      cdr_sb: '', correction_reason: 'Note clarified', notes: 'Baseline assessment. History obtained from patient and care partner (clarified).',
      visit_code: 'REP-0001-V1', mmse: '29', faq: '1', npi_total: '5', cdr_memory: '0.5', cdr_orientation: '0.5', cdr_judgment: '0.5', cdr_community: '0.5', cdr_home: '0', cdr_care: '0' })).status, 303);
    assert.match(await page('/visits'), /<td>Dr\. Ahmed Alharbi<\/td><td>clinician_notes<\/td><td class="reason-copy">Note clarified<\/td>/);
  } finally {
    server?.close();
    if (server) await once(server, 'close');
    await db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import * as admin from './lib.mjs';
import { verifyPassword } from '../store.mjs';

// Mirrors Neon's role layout in PGlite: a non-superuser owner with CREATEROLE owns the database and
// runs the migrations (so it holds only an ADMIN membership in replica_app, like neondb_owner),
// and replica_app_login is checked from its own session. All accounts are throwaway fixtures.
const migrations = process.env.REPLICA_MIGRATIONS_DIR
  ? new URL('file:///' + process.env.REPLICA_MIGRATIONS_DIR.replaceAll('\\', '/').replace(/\/?$/, '/'))
  : new URL('../../../database-design/migrations/', import.meta.url);
const asClient = db => ({ query: async (text, params = []) => { const r = await db.query(text, params); return { rows: r.rows, rowCount: r.affectedRows }; } });
// One PGlite session stands in for a pool: hand it to one "connection" at a time, as a pool would.
const asPool = db => {
  let queue = Promise.resolve();
  return {
    async connect() {
      let release;
      const done = new Promise(resolve => { release = resolve; });
      const previous = queue;
      queue = previous.then(() => done);
      await previous;
      return { ...asClient(db), release: () => release() };
    }
  };
};
const strong = 'Xq7#tLm2!vRp9@wZk4$e';
const temporary = 'Tm9#qWv4!zLp2@xRs';

test('administrator tools: login roles, activation, reset, L3 and pooling checks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'replica-admin-'));
  const open = (username, database = 'replica_clinic') => PGlite.create({ dataDir: dir, username, database });
  try {
    let db = await PGlite.create({ dataDir: dir });
    await db.exec('CREATE ROLE test_owner LOGIN CREATEROLE');
    await db.exec('CREATE DATABASE replica_clinic OWNER test_owner');
    await db.close();

    db = await open('test_owner');
    const owner = asClient(db);
    for (const name of ['0001_core_schema', '0002_integrity_rules', '0003_predictions', '0004_access_control', '0005_clinic_identity', '0006_login_domain']) {
      await db.exec(readFileSync(new URL(name + '.up.sql', migrations), 'utf8'));
    }
    await db.exec(`BEGIN; SET LOCAL replica.roster_provisioning = 'on';
      INSERT INTO roster_policy (expected_doctors, patients_per_doctor, description) VALUES (2, 1, 'Admin test fixture');
      INSERT INTO doctors (account_type, display_name, email) VALUES ('synthetic', 'A', 'ahmed.alharbi@replica.com'), ('synthetic', 'B', 'sara.alqahtani@replica.com');
      INSERT INTO patients (doctor_id, reference, recorded_condition) VALUES (1, 'REP-0001', 'MCI'), (2, 'REP-0011', 'MCI'); COMMIT;`);
    const info = await admin.assertAdministrator(owner);
    assert.deepEqual([info.login, info.database, info.acts_as_website], ['test_owner', 'replica_clinic', false]);

    // Website connection string: pooled endpoint, encoded password, verified TLS
    const built = new URL(admin.websiteDatabaseUrl('postgresql://neondb_owner:x@ep-quiet-sky-123456.c-2.us-east-2.aws.neon.tech/replica_clinic?sslmode=require', 'p@ss:w/rd#1'));
    assert.equal(built.hostname, 'ep-quiet-sky-123456-pooler.c-2.us-east-2.aws.neon.tech');
    assert.equal(decodeURIComponent(built.password), 'p@ss:w/rd#1');
    assert.deepEqual([built.username, built.pathname, built.searchParams.get('sslmode')], ['replica_app_login', '/replica_clinic', 'verify-full']);
    assert.throws(() => admin.websiteDatabaseUrl('postgresql://u:p@localhost/db', 'x'), /not a Neon endpoint/);

    // Password rules
    assert.match(admin.passwordProblem('short', 20), /at least 20/);
    assert.match(admin.passwordProblem('a'.repeat(25), 20), /three of/);
    assert.match(admin.passwordProblem('Aaa1!' + 'x'.repeat(20), 20), /repeat/);
    assert.equal(admin.passwordProblem(strong, 20), null);

    // Login roles
    await assert.rejects(admin.createLoginRole(owner, 'replica_app_login', 'weakpassword'), /at least 20/);
    await assert.rejects(admin.createLoginRole(owner, 'someone_else', strong), /Unknown login role/);
    await admin.createLoginRole(owner, 'replica_app_login', strong);
    await assert.rejects(admin.createLoginRole(owner, 'replica_app_login', strong), /already exists/);
    await admin.rotateLoginPassword(owner, 'replica_app_login', "Pw'quote#Q9x" + 'z1Y!k7Rb');
    const l3 = await admin.checkLoginRole(owner, 'replica_app_login');
    assert.ok(l3.every(r => r.pass), JSON.stringify(l3));
    await admin.createLoginRole(owner, 'replica_backup_login', strong);
    assert.ok((await admin.checkLoginRole(owner, 'replica_backup_login')).every(r => r.pass));
    assert.equal((await admin.checkLoginRole(owner, 'replica_app_login')).length, 5);

    // Activation: forced change, 72 h expiry, activity entry; only once
    await assert.rejects(admin.activateDoctor(owner, { email: 'ahmed.alharbi@replica.com', temporaryPassword: 'short', admin: 'Test Admin' }), /at least 16/);
    const activated = await admin.activateDoctor(owner, { email: ' AHMED.ALHARBI@replica.com ', temporaryPassword: temporary, admin: 'Test Admin' });
    assert.equal(activated.doctor, 1);
    const a = (await db.query(`SELECT password_hash, password_change_required,
        password_expires_at BETWEEN now() + interval '71 hours 59 minutes' AND now() + interval '72 hours 1 minute' AS expiry_ok FROM doctors WHERE id = 1`)).rows[0];
    assert.equal(a.password_change_required, true);
    assert.equal(a.expiry_ok, true);
    assert.ok(verifyPassword(temporary, a.password_hash));
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_events WHERE request_path = 'admin:activate' AND doctor_id = 1")).rows[0].n, 1);
    await assert.rejects(admin.activateDoctor(owner, { email: 'ahmed.alharbi@replica.com', temporaryPassword: temporary, admin: 'Test Admin' }), /already activated/);
    await assert.rejects(admin.activateDoctor(owner, { email: 'nobody@replica.com', temporaryPassword: temporary, admin: 'Test Admin' }), /No account activated/);

    // Reset: new temporary password, sessions revoked, activity entry
    await db.query(`INSERT INTO sessions (token_hash, doctor_id, expires_at) VALUES (encode(sha256('s1'), 'hex'), 1, now() + interval '8 hours')`);
    await assert.rejects(admin.resetDoctorPassword(owner, { email: 'sara.alqahtani@replica.com', temporaryPassword: temporary, admin: 'Test Admin', ticket: 'T-1' }), /not activated/);
    const reset = await admin.resetDoctorPassword(owner, { email: 'ahmed.alharbi@replica.com', temporaryPassword: 'Nw5$rTq8!mKz3@pLe', admin: 'Test Admin', ticket: 'T-2' });
    assert.equal(reset.sessionsRevoked, 1);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_events WHERE action LIKE '%(request T-2)'")).rows[0].n, 1);
    await db.close();

    // Website side, as replica_app_login
    db = await open('replica_app_login');
    const app = asClient(db);
    await assert.rejects(admin.activateDoctor(app, { email: 'sara.alqahtani@replica.com', temporaryPassword: temporary, admin: 'X' }), /acts as the website/);
    const behaviour = await admin.checkAppLogin(app);
    assert.ok(behaviour.every(r => r.pass), JSON.stringify(behaviour.filter(r => !r.pass)));
    assert.equal(behaviour.length, 13);
    const pooling = await admin.checkPooling(asPool(db), 5);
    assert.ok(pooling.every(r => r.pass), JSON.stringify(pooling));
    await db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

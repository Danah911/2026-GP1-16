// Local rehearsal of the revision-5 identity migration in PGlite (in-process PostgreSQL).
// Run from website/REPLICA (for node_modules):  node ../../database-design/rehearsal/rehearse_clinic_migration.mjs
// Steps: revision-4 database and roster -> rename -> 0005 -> relabel -> verify; then a fresh
// revision-5 provisioning for comparison. Uses only throwaway local data; no network.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const site = pathToFileURL(process.cwd() + '/');
const { PGlite } = await import(new URL('node_modules/@electric-sql/pglite/dist/index.js', site));
const design = new URL('../../database-design/', site);
const read = path => readFileSync(new URL(path, design), 'utf8');
const [invariantsSql, contentSql] = read('rehearsal/clinic_migration_checks.sql').split(/\n-- Query 2/).map(s => s.replace(/^[\s\S]*?\nSELECT/, 'SELECT').trim().replace(/;$/, ''));
const asMap = rows => Object.fromEntries(rows.map(r => [r.item, r.value]));
const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass }); console.log((pass ? 'PASS  ' : 'FAIL  ') + name + (detail && !pass ? '  [' + detail + ']' : '')); };
const expectError = async (name, promise, pattern) => {
  try { await promise; check(name, false, 'no error'); } catch (e) { check(name, pattern.test(e.message), e.message); }
};

async function newCluster(database) {
  const dir = mkdtempSync(join(tmpdir(), 'replica-clinic-'));
  const su = await PGlite.create({ dataDir: dir });
  await su.exec('CREATE ROLE test_owner LOGIN CREATEROLE');
  await su.exec(`CREATE DATABASE ${database} OWNER test_owner`);
  await su.close();
  return dir;
}
const migrations = ['0001_core_schema', '0002_integrity_rules', '0003_predictions', '0004_access_control'];

const dirA = await newCluster('replica_synthetic');
const dirB = await newCluster('replica_clinic');
try {
  // A: revision-4 state, exactly as on Neon today
  let db = await PGlite.create({ dataDir: dirA, username: 'test_owner', database: 'replica_synthetic' });
  for (const m of migrations) await db.exec(read(`migrations/${m}.up.sql`));
  await db.exec(read('seed/archive/synthetic_roster.sql'));
  const before = asMap((await db.query(invariantsSql)).rows);
  await db.close();

  // Rename the database (on Neon: the branch database rename), then 0005 and the relabelling
  let su = await PGlite.create({ dataDir: dirA });
  await su.exec('ALTER DATABASE replica_synthetic RENAME TO replica_clinic');
  await su.close();
  db = await PGlite.create({ dataDir: dirA, username: 'test_owner', database: 'replica_clinic' });
  await expectError('relabel refused before 0005', db.exec(read('seed/migrate_to_replica_clinic.sql')), /apply migration 0005 first/);
  await db.exec('ROLLBACK').catch(() => {});
  await db.exec(read('migrations/0005_clinic_identity.up.sql'));
  await db.exec(read('seed/migrate_to_replica_clinic.sql'));
  // Revision 5.1: logins @replica.local -> @replica.com
  await expectError('login relabel refused before 0006', db.exec(read('seed/migrate_login_domain.sql')), /apply migration 0006 first/);
  await db.exec('ROLLBACK').catch(() => {});
  await db.exec(read('migrations/0006_login_domain.up.sql'));
  await db.exec(read('seed/migrate_login_domain.sql'));
  await expectError('login relabel cannot run twice', db.exec(read('seed/migrate_login_domain.sql')), /already been applied/);
  await db.exec('ROLLBACK').catch(() => {});
  const after = asMap((await db.query(invariantsSql)).rows);
  for (const key of Object.keys(before)) check('unchanged ' + key, before[key] === after[key], before[key] + ' vs ' + after[key]);
  const migrated = asMap((await db.query(contentSql)).rows);
  check('354 changes logged (349 + 5)', (await db.query("SELECT count(*)::int AS n FROM identity_migration_log")).rows[0].n === 354);
  const sample = (await db.query(`SELECT d.display_name, d.email, p.reference, v.visit_code, left(p.clinical_history, 20) AS history
    FROM patients p JOIN doctors d ON d.id = p.doctor_id JOIN visits v ON v.patient_id = p.id WHERE p.reference = 'REP-0011' ORDER BY v.id LIMIT 1`)).rows[0];
  check('REP-0011 belongs to Dr. Sara Alqahtani, visit code REP-0011-V1',
    sample.display_name === 'Dr. Sara Alqahtani' && sample.email === 'sara.alqahtani@replica.com' && sample.visit_code === 'REP-0011-V1', JSON.stringify(sample));
  const report = (await db.query("SELECT content FROM reports ORDER BY id LIMIT 1")).rows[0].content;
  check('report snapshot relabelled (header, reference, history)', report.startsWith('REPLICA Clinic\nCognitive review — REP-0002') && !/synthetic|SYN-/i.test(report), report.slice(0, 60));
  await expectError('relabelling cannot run twice', db.exec(read('seed/migrate_to_replica_clinic.sql')), /already been applied/);
  await db.exec('ROLLBACK').catch(() => {});
  await expectError('reference still locked after migration', db.query("UPDATE patients SET reference = 'REP-0099' WHERE id = 1"), /cannot be changed/);
  await expectError('old-style login refused by workspace guard', db.exec(`BEGIN; SET LOCAL replica.roster_provisioning = 'on';`).then(() =>
    db.query("UPDATE doctors SET email = 'doctor.a@synthetic.invalid' WHERE id = 1")), /@replica\.com/);
  await db.exec('ROLLBACK').catch(() => {});
  await expectError('revision-5 @replica.local login refused after 0006', db.exec(`BEGIN; SET LOCAL replica.roster_provisioning = 'on';`).then(() =>
    db.query("UPDATE doctors SET email = 'ahmed.alharbi@replica.local' WHERE id = 1")), /@replica\.com/);
  await db.exec('ROLLBACK').catch(() => {});
  await expectError('migration log is append-only', db.query("UPDATE identity_migration_log SET new_value = 'x' WHERE id = 1"), /append-only/);
  await expectError('migration log cannot be deleted', db.query("DELETE FROM identity_migration_log"), /never deleted/);
  const disabled = (await db.query(`SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND t.tgenabled <> 'O'`)).rows[0].n;
  check('all triggers enabled', disabled === 0);
  await db.close();

  // B: fresh revision-5 provisioning; must equal the migrated content
  db = await PGlite.create({ dataDir: dirB, username: 'test_owner', database: 'replica_clinic' });
  for (const m of [...migrations, '0005_clinic_identity', '0006_login_domain']) await db.exec(read(`migrations/${m}.up.sql`));
  await db.exec(read('seed/replica_clinic_roster.sql'));
  const fresh = asMap((await db.query(contentSql)).rows);
  for (const key of Object.keys(fresh)) check('fresh provisioning equals migrated ' + key, fresh[key] === migrated[key]);
  console.log('content hashes (compare with Neon):', JSON.stringify(fresh));
  await db.close();
} finally {
  rmSync(dirA, { recursive: true, force: true });
  rmSync(dirB, { recursive: true, force: true });
}
const failed = results.filter(r => !r.pass).length;
console.log(failed ? `${failed} FAILED of ${results.length}` : `All ${results.length} checks passed.`);
process.exitCode = failed ? 1 : 0;

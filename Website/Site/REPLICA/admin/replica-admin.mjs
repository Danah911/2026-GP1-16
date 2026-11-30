// REPLICA administrator CLI (Phase D). Run from website/REPLICA:
//   npm run admin -- <command> [options]
// Commands
//   setup --write-env <file> [--doctors all|<login,...>] --admin "<your name>"
//        one owner session: create replica_app_login, write DATABASE_URL to <file> (never printed),
//        run the L3 attribute + behaviour checks and the pooling check, then activate the doctors
//   create-login-role <replica_app_login|replica_backup_login>    owner connection
//   rotate-login-password <replica_app_login|replica_backup_login> owner connection
//   activate-doctor --email <e-mail> --admin "<your name>"         owner connection
//   reset-doctor-password --email <e-mail> --admin "<name>" --ticket <ref>   owner connection
//   check-login-role <replica_app_login|replica_backup_login>     owner connection (L3, attributes)
//   check-app-login                                               website connection, DATABASE_URL (L3, behaviour)
//   check-pooling                                                 website connection, DATABASE_URL (L12 pooling)
// Secrets (connection strings, passwords) are typed at hidden prompts and never printed, stored or logged.
import pg from 'pg';
import { existsSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import * as admin from './lib.mjs';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { email: { type: 'string' }, admin: { type: 'string' }, ticket: { type: 'string' },
             'write-env': { type: 'string' }, doctors: { type: 'string' } }
});
const [command, role] = positionals;
if (!process.stdin.isTTY) throw new Error('Run this command in an interactive terminal.');

let hide = false;
const output = new Writable({ write(chunk, _, done) { if (!hide) process.stdout.write(chunk); done(); } });
const terminal = createInterface({ input: process.stdin, output, terminal: true });
const ask = question => terminal.question(question);
async function secret(question) {
  process.stdout.write(question + ' (input hidden): ');
  hide = true;
  try { return (await terminal.question('')).trim(); } finally { hide = false; process.stdout.write('\n'); }
}
// Asks again (up to 5 times) instead of exiting, so input never falls through to the shell prompt.
async function newSecret(label, minimum = 20) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const first = await secret(label);
    const problem = admin.passwordProblem(first, minimum);
    if (problem) { console.log('Not accepted: ' + problem + ' Nothing was changed. Try again.'); continue; }
    if ((await secret('Repeat ' + label.toLowerCase())) !== first) { console.log('The two entries differ. Nothing was changed. Try again.'); continue; }
    return first;
  }
  throw new Error('Too many attempts. Nothing was changed. Do not type passwords at the shell prompt.');
}
const printResults = results => {
  for (const r of results) console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.check + (r.detail !== undefined && !r.pass ? '  [' + r.detail + ']' : ''));
  const failed = results.filter(r => !r.pass).length;
  console.log(failed ? `${failed} check(s) FAILED. Stop and report this before continuing.` : 'All checks passed.');
  process.exitCode = failed ? 1 : 0;
};

async function ownerClient() {
  const url = await secret('Owner connection string for the TARGET branch (direct endpoint, from the Neon console)');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const info = await admin.describeConnection(client);
  console.log(`Connected to database "${info.database}" on endpoint ${new URL(url).hostname.split('.')[0]} as ${info.login}.`);
  console.log('Check in the Neon console that this endpoint belongs to the intended branch.');
  if ((await ask('Type the database name to continue: ')).trim() !== info.database) {
    await client.end();
    throw new Error('Not confirmed. Nothing was changed.');
  }
  client.ownerUrl = url; // in memory only, for deriving the website's pooled endpoint
  return client;
}
const websiteUrl = async () => process.env.DATABASE_URL || secret('Website connection string (replica_app_login, pooled endpoint)');

async function setup() {
  const envFile = values['write-env'];
  if (!envFile || !values.admin) throw new Error('Give --write-env <file> and --admin "<your name>".');
  const doctors = !values.doctors || values.doctors === 'all' ? admin.ROSTER_LOGINS : values.doctors.split(',').map(s => s.trim().toLowerCase());
  if (doctors.some(d => !admin.ROSTER_LOGINS.includes(d))) throw new Error('--doctors must be "all" or logins from: ' + admin.ROSTER_LOGINS.join(', '));
  if (existsSync(envFile) && (await ask(`${envFile} exists and will be replaced. Type "replace" to continue: `)).trim() !== 'replace') {
    throw new Error('Not confirmed. Nothing was changed.');
  }
  const client = await ownerClient();
  try {
    const exists = (await client.query("SELECT 1 FROM pg_roles WHERE rolname = 'replica_app_login'")).rows.length > 0;
    console.log(exists ? 'replica_app_login already exists on this branch: its password will be replaced (rotated).'
      : 'Creating replica_app_login (least privilege: member of replica_app only).');
    console.log('Paste a new random password from your password manager (20+ characters, 3 character types).');
    const password = await newSecret('Password for replica_app_login');
    if (exists) await admin.rotateLoginPassword(client, 'replica_app_login', password);
    else await admin.createLoginRole(client, 'replica_app_login', password);
    console.log('\n[L3] Login role attributes');
    const attributes = await admin.checkLoginRole(client, 'replica_app_login');
    printResults(attributes);
    if (attributes.some(r => !r.pass)) throw new Error('Login role checks failed. No file written, no doctor activated.');

    const databaseUrl = admin.websiteDatabaseUrl(client.ownerUrl, password, (await admin.describeConnection(client)).database);
    writeFileSync(envFile, `# REPLICA website connection (replica_app_login, pooled endpoint). Secret: never share or commit.
DATABASE_URL=${databaseUrl}
DATABASE_POOL_SIZE=5
PORT=8791
`, { mode: 0o600 });
    console.log(`DATABASE_URL written to ${envFile} (pooled endpoint; value not shown).`);

    const appPool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
    try {
      console.log('\n[L3] Website login behaviour (live, via the pooler, rolled back)');
      const appClient = await appPool.connect();
      let behaviour;
      try { behaviour = await admin.checkAppLogin(appClient); } finally { appClient.release(); }
      printResults(behaviour);
      console.log('\n[L12] Pooling (live)');
      const pooling = await admin.checkPooling(appPool);
      printResults(pooling);
      if ([...behaviour, ...pooling].some(r => !r.pass)) throw new Error('Live checks failed. No doctor activated.');
    } finally { await appPool.end(); }

    console.log(`
Activating ${doctors.length} doctor account(s). Use a DIFFERENT random temporary password for each (16+ characters, 3 character types).`);
    for (const email of doctors) {
      try {
        const temporaryPassword = await newSecret('Temporary password for ' + email, 16);
        const result = await admin.activateDoctor(client, { email, temporaryPassword, admin: values.admin });
        console.log(`  ${email}: activated; must change password at first sign-in; temporary password expires ${result.expires} (Riyadh time).`);
      } catch (error) {
        console.log(`  ${email}: NOT activated - ${error.message}`);
        process.exitCode = 1;
      }
    }
    console.log('\nSetup finished. Deliver each temporary password privately; never with the login.');
  } finally { await client.end(); }
}

try {
  if (command === 'setup') {
    await setup();
  } else if (command === 'create-login-role' || command === 'rotate-login-password') {
    if (!admin.LOGIN_ROLES[role]) throw new Error('Name the role: replica_app_login or replica_backup_login.');
    const client = await ownerClient();
    try {
      console.log('Paste a new random password from your password manager (20+ characters, 3 character types).');
      const password = await newSecret('New password for ' + role);
      if (command === 'create-login-role') await admin.createLoginRole(client, role, password);
      else await admin.rotateLoginPassword(client, role, password);
      console.log(`${role}: ${command === 'create-login-role' ? 'created' : 'password changed'}. Store the password only in the secret store for ${role === 'replica_app_login' ? 'the website server' : 'the backup host'}.`);
      printResults(await admin.checkLoginRole(client, role));
    } finally { await client.end(); }
  } else if (command === 'activate-doctor' || command === 'reset-doctor-password') {
    if (!values.email || !values.admin || (command === 'reset-doctor-password' && !values.ticket)) {
      throw new Error('Give --email and --admin' + (command === 'reset-doctor-password' ? ' and --ticket' : '') + '.');
    }
    const client = await ownerClient();
    try {
      console.log('Paste a new random temporary password from your password manager (16+ characters, 3 character types).');
      const temporaryPassword = await newSecret('Temporary password for ' + values.email, 16);
      const result = command === 'activate-doctor'
        ? await admin.activateDoctor(client, { email: values.email, temporaryPassword, admin: values.admin })
        : await admin.resetDoctorPassword(client, { email: values.email, temporaryPassword, admin: values.admin, ticket: values.ticket });
      console.log(`${values.email}: temporary password set; it must be changed at first sign-in and expires ${result.expires} (Riyadh time).` +
        (result.sessionsRevoked !== undefined ? ` Sessions revoked: ${result.sessionsRevoked}.` : ''));
      console.log('Deliver the temporary password privately (in person or a password-manager share), never with the e-mail.');
    } finally { await client.end(); }
  } else if (command === 'check-login-role') {
    const client = await ownerClient();
    try { printResults(await admin.checkLoginRole(client, role || 'replica_app_login')); } finally { await client.end(); }
  } else if (command === 'check-app-login') {
    const client = new pg.Client({ connectionString: await websiteUrl() });
    await client.connect();
    try { printResults(await admin.checkAppLogin(client)); } finally { await client.end(); }
  } else if (command === 'check-pooling') {
    const pool = new pg.Pool({ connectionString: await websiteUrl(), max: 5 });
    try { printResults(await admin.checkPooling(pool)); } finally { await pool.end(); }
  } else {
    console.log('Commands: setup, create-login-role, rotate-login-password, activate-doctor, reset-doctor-password, check-login-role, check-app-login, check-pooling. See the header of admin/replica-admin.mjs.');
    process.exitCode = 2;
  }
} catch (error) {
  console.error('Stopped: ' + (error.code ? error.code + ' ' : '') + error.message);
  process.exitCode = 1;
} finally {
  terminal.close();
}

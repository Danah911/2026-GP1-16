// Administrator operations for REPLICA (Phase D). Every function takes a pg-compatible client
// ({ query(text, params) }) so the logic is testable without a server. Nothing here prints,
// stores or logs a password or a password hash.
import { passwordHash } from '../store.mjs';

export const LOGIN_ROLES = { replica_app_login: 'replica_app', replica_backup_login: 'replica_backup' };
export const ROSTER_LOGINS = ['ahmed.alharbi@replica.com', 'sara.alqahtani@replica.com', 'khalid.alotaibi@replica.com',
  'nora.alghamdi@replica.com', 'faisal.almutairi@replica.com'];

// Website connection string for a Neon branch: the POOLED endpoint of the owner's (direct) endpoint,
// login replica_app_login, TLS with certificate verification. The password is percent-encoded.
export function websiteDatabaseUrl(ownerUrl, password, database = 'replica_clinic') {
  const owner = new URL(ownerUrl);
  const [endpoint, ...rest] = owner.hostname.split('.');
  if (!/^ep-[a-z0-9-]+$/.test(endpoint) || !rest.length) throw new Error('The owner connection string is not a Neon endpoint address.');
  const host = (endpoint.endsWith('-pooler') ? endpoint : endpoint + '-pooler') + '.' + rest.join('.');
  return `postgresql://replica_app_login:${encodeURIComponent(password)}@${host}/${database}?sslmode=verify-full`;
}

// Neon requires ~60 bits of entropy for SQL-set role passwords; temporary doctor passwords are
// at least 16 characters (operations.md §2). Generate both in a password manager.
export function passwordProblem(password, minimum) {
  if (typeof password !== 'string' || password.length < minimum) return `Use at least ${minimum} characters.`;
  if (password.length > 128) return 'Use at most 128 characters.';
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(re => re.test(password)).length;
  if (classes < 3) return 'Use at least three of: lowercase, uppercase, digits, symbols.';
  if (/(.)\1\1/.test(password)) return 'Do not repeat a character three times in a row.';
  if (/[\u0000-\u001f\u007f]/.test(password)) return 'Do not use control characters.';
  return null;
}

const quoteLiteral = text => "'" + text.replaceAll("'", "''") + "'";
const roleGroup = role => {
  const group = LOGIN_ROLES[role];
  if (!group) throw new Error('Unknown login role ' + role + '. Use replica_app_login or replica_backup_login.');
  return group;
};

async function inTransaction(client, work) {
  await client.query('BEGIN');
  try {
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

// Describes the connection; used for the operator's confirmation before any change.
export async function describeConnection(client) {
  const { rows: [info] } = await client.query(`SELECT current_user AS login, current_database() AS database,
      pg_has_role(current_user, 'replica_app', 'USAGE') AS acts_as_website,
      EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'replica_app') AS migrated,
      current_setting('standard_conforming_strings') AS standard_strings`);
  return info;
}

// Administrator changes must not run through the website's role: the password trigger would treat
// them as the doctor's own change and skip the forced change.
export async function assertAdministrator(client) {
  const info = await describeConnection(client);
  if (!info.migrated) throw new Error('This database has no replica_app role. Run the migrations first.');
  if (info.acts_as_website) throw new Error('This connection acts as the website (replica_app). Connect as the owner role.');
  return info;
}

export async function createLoginRole(client, role, password) {
  const group = roleGroup(role);
  const problem = passwordProblem(password, 20);
  if (problem) throw new Error(problem);
  const info = await assertAdministrator(client);
  if (info.standard_strings !== 'on') throw new Error('standard_conforming_strings must be on.');
  if ((await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])).rows.length) {
    throw new Error(role + ' already exists. Use rotate-login-password to change its password.');
  }
  // Neon accepts role passwords only in plain text (it stores a SCRAM verifier); the statement
  // travels over TLS and is not written anywhere by this tool.
  await inTransaction(client, async () => {
    await client.query(`CREATE ROLE ${role} LOGIN NOINHERIT PASSWORD ${quoteLiteral(password)}`);
    await client.query(`GRANT ${group} TO ${role} WITH INHERIT TRUE, SET TRUE`);
  });
}

export async function rotateLoginPassword(client, role, password) {
  roleGroup(role);
  const problem = passwordProblem(password, 20);
  if (problem) throw new Error(problem);
  const info = await assertAdministrator(client);
  if (info.standard_strings !== 'on') throw new Error('standard_conforming_strings must be on.');
  if (!(await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])).rows.length) throw new Error(role + ' does not exist.');
  await client.query(`ALTER ROLE ${role} PASSWORD ${quoteLiteral(password)}`);
}

// Same effect as seed/activate_doctor_login_TEMPLATE.sql, with the hash computed in memory.
export async function activateDoctor(client, { email, temporaryPassword, admin }) {
  const problem = passwordProblem(temporaryPassword, 16);
  if (problem) throw new Error(problem);
  if (!admin?.trim()) throw new Error('Give the administrator name.');
  await assertAdministrator(client);
  return inTransaction(client, async () => {
    const { rows } = await client.query(`UPDATE doctors SET password_hash = $1
        WHERE email = lower(btrim($2)) AND account_type = 'synthetic' AND password_hash IS NULL
        RETURNING id::int AS id, password_change_required, to_char(password_expires_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') AS expires`,
      [passwordHash(temporaryPassword), email]);
    if (rows.length !== 1) throw new Error('No account activated: unknown login, not a REPLICA Clinic roster account, or already activated.');
    if (!rows[0].password_change_required) throw new Error('The forced password change was not set. Nothing was changed.');
    await client.query(`INSERT INTO audit_events (doctor_id, action, request_path) VALUES ($1, $2, 'admin:activate')`,
      [rows[0].id, 'Sign-in activated by administrator ' + admin.trim()]);
    return { doctor: rows[0].id, expires: rows[0].expires };
  });
}

// Same effect as seed/reset_doctor_password_TEMPLATE.sql.
export async function resetDoctorPassword(client, { email, temporaryPassword, admin, ticket }) {
  const problem = passwordProblem(temporaryPassword, 16);
  if (problem) throw new Error(problem);
  if (!admin?.trim() || !ticket?.trim()) throw new Error('Give the administrator name and the request reference.');
  await assertAdministrator(client);
  return inTransaction(client, async () => {
    const { rows } = await client.query(`UPDATE doctors SET password_hash = $1
        WHERE email = lower(btrim($2)) AND password_hash IS NOT NULL
        RETURNING id::int AS id, password_change_required, to_char(password_expires_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') AS expires`,
      [passwordHash(temporaryPassword), email]);
    if (rows.length !== 1) throw new Error('No password reset: unknown e-mail or account not activated.');
    if (!rows[0].password_change_required) throw new Error('The forced password change was not set. Nothing was changed.');
    const revoked = await client.query('UPDATE sessions SET revoked_at = now() WHERE doctor_id = $1 AND revoked_at IS NULL', [rows[0].id]);
    await client.query(`INSERT INTO audit_events (doctor_id, action, request_path) VALUES ($1, $2, 'admin:password-reset')`,
      [rows[0].id, 'Password reset by administrator ' + admin.trim() + ' (request ' + ticket.trim() + ')']);
    return { doctor: rows[0].id, expires: rows[0].expires, sessionsRevoked: revoked.rowCount ?? 0 };
  });
}

// L3, owner side: attributes and memberships of a login role.
export async function checkLoginRole(client, role) {
  const group = roleGroup(role);
  const { rows: [r] } = await client.query(`SELECT r.rolcanlogin, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb,
      r.rolreplication, r.rolinherit,
      EXISTS (SELECT 1 FROM pg_roles s WHERE s.rolname = 'neon_superuser' AND pg_has_role(r.oid, s.oid, 'MEMBER')) AS neon_superuser,
      (SELECT coalesce(string_agg(g.rolname || ':' || am.inherit_option || ':' || am.set_option || ':' || am.admin_option, ',' ORDER BY g.rolname), '')
         FROM pg_auth_members am JOIN pg_roles g ON g.oid = am.roleid WHERE am.member = r.oid) AS memberships
    FROM pg_roles r WHERE r.rolname = $1`, [role]);
  if (!r) return [{ check: role + ' exists', pass: false, detail: 'missing' }];
  const expected = role === 'replica_app_login' ? group + ':true:true:false' : group + ':true:';
  return [
    { check: 'can log in', pass: r.rolcanlogin },
    { check: 'not superuser / BYPASSRLS / CREATEROLE / CREATEDB / REPLICATION', pass: !(r.rolsuper || r.rolbypassrls || r.rolcreaterole || r.rolcreatedb || r.rolreplication) },
    { check: 'not a member of neon_superuser', pass: !r.neon_superuser },
    { check: 'NOINHERIT (inherits only through its own grant)', pass: !r.rolinherit },
    { check: 'only membership is ' + group + (role === 'replica_app_login' ? ' (INHERIT, SET)' : ' (INHERIT)'),
      pass: role === 'replica_app_login' ? r.memberships === expected : r.memberships.startsWith(expected) && !r.memberships.includes(','),
      detail: r.memberships }
  ];
}

// L3, website side: run with the website's own connection. Everything is rolled back.
export async function checkAppLogin(client) {
  const results = [];
  const probe = async (check, sql, expect, params = []) => {
    await client.query('SAVEPOINT probe');
    let actual;
    try {
      const { rows } = await client.query(sql, params);
      actual = rows.length ? String(Object.values(rows[0])[0]) : 'no rows';
    } catch (error) {
      actual = 'ERR ' + error.code;
    }
    await client.query('ROLLBACK TO SAVEPOINT probe');
    results.push({ check, pass: actual === expect, detail: actual });
  };
  await client.query('BEGIN');
  try {
    await probe('connected as replica_app_login', 'SELECT current_user', 'replica_app_login');
    await probe('not a superuser', "SELECT current_setting('is_superuser')", 'off');
    await probe('acts as replica_app (USAGE)', "SELECT pg_has_role(current_user, 'replica_app', 'USAGE')", 'true');
    await probe('can SET ROLE replica_app (as the website does)', "SELECT pg_has_role(current_user, 'replica_app', 'SET')", 'true');
    await probe('no doctor set: 0 patients visible', 'SELECT count(*) FROM patients', '0');
    await probe('no doctor set: 0 visits visible', 'SELECT count(*) FROM visits', '0');
    await probe('no doctor set: 0 reports visible', 'SELECT count(*) FROM reports', '0');
    await probe('cannot read password hashes', 'SELECT password_hash FROM doctors LIMIT 1', 'ERR 42501');
    await probe('cannot delete visits', 'DELETE FROM visits WHERE false', 'ERR 42501');
    await probe('cannot truncate sessions', 'TRUNCATE sessions', 'ERR 42501');
    await probe('cannot create doctors', "INSERT INTO doctors (display_name, email) VALUES ('x', 'probe@replica.com')", 'ERR 42501');
    await probe('cannot create patients', "INSERT INTO patients (doctor_id, reference, recorded_condition) VALUES (1, 'X', 'x')", 'ERR 42501');
    const { rows: [inactive] } = await client.query('SELECT id::int AS id FROM doctors WHERE NOT app_doctor_may_sign_in(id) ORDER BY id LIMIT 1');
    if (inactive) {
      await client.query("SELECT set_config('replica.current_doctor_id', $1, true)", [String(inactive.id)]);
      await probe('not-activated doctor: session refused', `INSERT INTO sessions (token_hash, doctor_id, expires_at)
        VALUES (encode(sha256('l3-probe'), 'hex'), $1, now() + interval '1 hour')`, 'ERR 42501', [inactive.id]);
    }
    // Note: this login can set any doctor ID; the website sets it only after verifying a session
    // (access-control.md). Sessions can be created only for accounts that may sign in.
  } finally {
    await client.query('ROLLBACK');
  }
  return results;
}

// L12 pooling: transaction-local settings must never leak to the next user of a pooled connection.
// Read-only; uses doctor IDs that do not exist.
export async function checkPooling(pool, rounds = 20) {
  const results = [];
  const own = await Promise.all(Array.from({ length: rounds }, async (_, i) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query('SET LOCAL ROLE replica_app');
      await client.query("SELECT set_config('replica.current_doctor_id', $1, true)", [String(900000 + i)]);
      await client.query('SELECT pg_sleep(0.05)');
      const { rows: [r] } = await client.query("SELECT current_setting('replica.current_doctor_id', true) AS doctor, current_user AS role");
      await client.query('COMMIT');
      return r.doctor === String(900000 + i) && r.role === 'replica_app';
    } finally { client.release(); }
  }));
  results.push({ check: `${rounds} concurrent transactions each see only their own doctor ID`, pass: own.every(Boolean) });
  const after = await Promise.all(Array.from({ length: rounds }, async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      const { rows: [r] } = await client.query("SELECT coalesce(current_setting('replica.current_doctor_id', true), '') AS doctor, current_user AS role");
      await client.query('COMMIT');
      return r;
    } finally { client.release(); }
  }));
  results.push({ check: 'afterwards: no doctor ID and no role switch remain on any pooled connection',
    pass: after.every(r => r.doctor === '' && r.role !== 'replica_app'), detail: [...new Set(after.map(r => r.role))].join(',') });
  return results;
}

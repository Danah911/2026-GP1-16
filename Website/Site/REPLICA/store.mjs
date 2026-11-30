import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

// PostgreSQL access. The schema is owned by the migrations in database-design/migrations;
// this module never creates or alters tables.
//
// Every request runs in ONE transaction on ONE pooled connection:
//   BEGIN → SET LOCAL ROLE replica_app → set_config('replica.current_doctor_id', …, true) → queries → COMMIT
// Both settings are transaction-local, so nothing carries over to the next user of the pooled
// connection. Row-level security in the database enforces doctor ownership on every query.

const APP_ROLE = 'replica_app';
const context = new AsyncLocalStorage();
let pool = null;

// Dates stay 'YYYY-MM-DD' strings (no time-zone shifts); NUMERIC and BIGINT become numbers.
pg.types.setTypeParser(1082, value => value);
pg.types.setTypeParser(1700, value => (value === null ? null : Number(value)));
pg.types.setTypeParser(20, value => (value === null ? null : Number(value)));

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is not set. See README.md (Database connection).');
  return new pg.Pool({
    connectionString,
    max: Number(process.env.DATABASE_POOL_SIZE || 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000
  });
}
export const usePool = value => { pool = value; };
export const closePool = async () => { await pool?.end?.(); pool = null; };

function connection() {
  const client = context.getStore();
  if (!client) throw new Error('Database access outside a request transaction.');
  return client;
}
export const all = async (sql, ...args) => (await connection().query(sql, args)).rows;
export const get = async (sql, ...args) => (await all(sql, ...args))[0];
export const run = async (sql, ...args) => {
  const result = await connection().query(sql, args);
  return { changes: result.rowCount ?? 0, rows: result.rows };
};

// Runs callback inside a transaction acting as the website role. Nested calls reuse the transaction.
export async function transaction(callback, { readOnly = false } = {}) {
  if (context.getStore()) return callback();
  if (!pool) throw new Error('No database pool configured.');
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
    await client.query('SET LOCAL ROLE ' + APP_ROLE);
    const result = await context.run(client, callback);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { broken = true; }
    throw error;
  } finally {
    client.release(broken);
  }
}

// Identifies the signed-in doctor to row-level security for the rest of the transaction.
export const actAs = doctorId =>
  run("SELECT set_config('replica.current_doctor_id', $1, true)", doctorId == null ? '' : String(doctorId));

// Refuses to serve if the connection could bypass row-level security or cannot act as replica_app.
export async function checkConnectionRole() {
  if (!pool) throw new Error('No database pool configured.');
  const client = await pool.connect();
  try {
    const { rows: [role] } = await client.query(
      `SELECT current_user AS login, current_database() AS database, r.rolsuper, r.rolbypassrls,
              pg_has_role(current_user, $1, 'SET') AS can_set
         FROM pg_roles r WHERE r.rolname = current_user`, [APP_ROLE]);
    if (!role || role.rolsuper || role.rolbypassrls) {
      throw new Error('Refusing to start: the database login can bypass row-level security. Use the replica_app_login role.');
    }
    if (!role.can_set) {
      throw new Error('Refusing to start: the database login is not a member of replica_app. Use the replica_app_login role.');
    }
    return { login: role.login, database: role.database };
  } finally {
    client.release();
  }
}

// Password hashing (scrypt, "salt:hash" hex). The format fits doctors.password_hash (32–512 chars).
export function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
export function verifyPassword(password, hash) {
  if (typeof hash !== 'string' || !hash.includes(':')) return false;
  const candidate = Buffer.from(passwordHash(password, hash.split(':')[0]));
  const stored = Buffer.from(hash);
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}
export const sessionHash = token => createHash('sha256').update(token).digest('hex');

// Empty form fields are stored as NULL: the schema rejects blank text.
export const textOrNull = (value, max = 8000) => {
  const text = String(value ?? '').trim().slice(0, max);
  return text === '' ? null : text;
};

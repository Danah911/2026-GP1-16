# REPLICA — Migration review (revision 4, with the revision 5 addendum in §7)

**Scope:**

- `migrations/0001`–`0004` (up and down), and `0005_clinic_identity` (revision 5, §7);
- the roster provisioning script (revision 4: `synthetic_roster.sql`, now `seed/archive/`; revision 5: `seed/replica_clinic_roster.sql`), `seed/migrate_to_replica_clinic.sql` and the administrator templates;
- `ops/backup_manifest.sql`.

**Method:** a line-by-line reading of every statement. At the time of this review (revision 4) **nothing was executed**, because no local PostgreSQL is available and you asked for no execution. Every item marked **Live** must be confirmed on the Neon `development` branch before the migrations count as verified. The later live results are in [rehearsal/phase-a-report.md](rehearsal/phase-a-report.md), [rehearsal/phase-c-report.md](rehearsal/phase-c-report.md) and, for revision 5, [identity-migration-report.md](identity-migration-report.md).

## 1. Fixed during this review

| # | Finding | Fix |
|---|---|---|
| F1 | The application role could `SELECT` every doctor's `password_hash` (the RLS read policy on `doctors` is `USING (true)`) | Column-level SELECT now excludes `password_hash`. Sign-in and the current-password check use the SECURITY DEFINER function `auth_credentials_for_email(email)`, which returns one account. |
| F2 | A blanket no-delete rule covered `sessions`, a technical table, so it would grow forever | Sessions removed from the no-delete guard. `purge_stale_sessions()` (SECURITY DEFINER, the only delete path) removes sessions 30 days after expiry or revocation (D27). |
| F3 | Session creation didn't check account state | The `sessions` INSERT policy now requires `app_doctor_may_sign_in()`: account activated, and temporary password not expired. |
| F4 | A doctor holding a temporary password could reach clinical data | The `patients` RLS policies require `app_doctor_cleared()`. Every other clinical policy goes through `app_owns_patient()`, so visits, histories, flags, reports and forecasts are gated too (D26). |
| F5 | Visit history recorded values but not *which* fields changed | `changed_fields text[]` added to `visit_revisions`, and to the new `patient_revisions` |
| F6 | `released_forecasts` would bypass RLS as a normal view | Already fixed in revision 3: `security_invoker = true` |
| F7 | The verification script's privilege checks missed column-level grants | Already fixed: uses `has_any_column_privilege` |

## 2. PostgreSQL correctness: reviewed, no issue found

- **Dependency order.** 0001 tables → 0002 functions and triggers (uses only 0001 objects) → 0003 (uses `no_delete_guard`, `assert_patient_owner`) → 0004 (SQL-language functions reference 0003 tables, which must exist because SQL function bodies are validated at creation). Down scripts drop objects in reverse dependency order.
- **Triggers.**
  - BEFORE triggers fire in **name order**. `*_record_revision` runs before `*_set_updated_at` and `*_validate`, so a rejected change also rolls back its history row.
  - `OLD` in INSERT triggers is NULL (PostgreSQL 11+), which the shared `follow_up_flags_validate` relies on.
  - The CHECK constraints `correction_reason IS NULL` and `change_note IS NULL` are evaluated after BEFORE triggers have cleared them.
- **History numbering.** `max(revision_number) + 1` runs while the UPDATE holds the parent row lock. `UNIQUE (…, revision_number)` is the backstop.
- **Column privileges.**
  - Trigger-modified columns (`updated_at`, password state) need no UPDATE privilege; only the statement's SET list is checked.
  - `RETURNING` and `ON CONFLICT` need SELECT on the referenced columns, which is granted. `follow_up_flags`' `ON CONFLICT (patient_id) WHERE resolved_at IS NULL` matches its partial unique index.
- **Row locks.** `visits_validate`'s `SELECT … FOR SHARE` on `patients` requires UPDATE privilege on at least one column, which `replica_app` has, and passes the patients UPDATE policy.
- **Version requirements.** `security_invoker` views (PG 15+), `GRANT … WITH INHERIT` (PG 16+) and `gen_random_uuid()` (PG 13+) are all available on Neon PG 18.6.

## 3. Transaction safety

| # | Point | Status |
|---|---|---|
| T1 | Each migration is one `BEGIN … COMMIT`, so a failure leaves no partial state. `CREATE ROLE` inside the transaction is rolled back too. | OK |
| T2 | **Apply with `psql -v ON_ERROR_STOP=1 -f <file>`, without `-1`/`--single-transaction`.** The files have their own `BEGIN`/`COMMIT`; combining them with `-1` would commit early. | Procedure |
| T3 | The Neon MCP `run_sql` tool runs single statements. Files with `DO $$ … $$` blocks and many statements should be applied with `psql`, or a multi-statement tool, against the **direct** (non-pooled) endpoint. | **Live (L1)** |
| T4 | The roster script is one transaction. Its post-condition (`roster_violations()` empty) aborts and rolls back everything on mismatch. It refuses a non-empty database, so it can't run twice. | OK |
| T5 | The prediction completeness check is a deferred constraint trigger. It runs at COMMIT, while the transaction-local `replica.current_doctor_id` is still set. | **Live (L9)** |
| T6 | The backend must use `set_config('replica.current_doctor_id', $1, true)` (transaction-local) inside an explicit transaction, and never a session-level `SET`. A session-level value would leak between requests on Neon's pooled connections. | Procedure + **Live (L12)** |
| T7 | The administrator templates are single transactions and roll back unless exactly one account matches | OK |

## 4. RLS security

| # | Point | Status |
|---|---|---|
| S1 | Tables are owned by `neondb_owner`, which **bypasses RLS** (no `FORCE ROW LEVEL SECURITY`). The website must therefore never connect as the owner. | Procedure (operations.md §1) |
| S2 | **Login roles must not bypass RLS.** Roles created in the Neon console or API join `neon_superuser`. The two login roles are created with SQL instead, and `verify_roster.sql` §8 (revision 4: `verify_synthetic_roster.sql`) flags any login role with `BYPASSRLS`, superuser, or `neon_superuser` membership. | **Live (L3)** |
| S3 | `replica.current_doctor_id` is set by the backend. RLS protects against **backend bugs** (a missing `WHERE`), not against someone holding the application's database credentials. The backend's authorization stays the primary control. | Accepted, documented |
| S4 | SECURITY DEFINER functions (`auth_credentials_for_email`, `app_doctor_may_sign_in`, `purge_stale_sessions`, the two history triggers) pin `search_path`. The callable ones have EXECUTE revoked from PUBLIC and granted only to `replica_app`. Trigger functions can't be called directly. | OK |
| S5 | No recursion between policies: `patients` and `doctors` policies don't query RLS tables that refer back to them | OK |
| S6 | The password-lifecycle trigger tells "doctor" from "administrator" with `pg_has_role(current_user, 'replica_app', 'USAGE')`. On PostgreSQL 16+, a role's creator gets membership *without* inherit, so the owner shouldn't count as `replica_app`. | **Live (L2, L8)** |
| S7 | `replica_backup` can read every row, including password hashes. It has no write privilege. Its secret lives only on the backup host, and dumps are encrypted. | Accepted |
| S8 | The website must not use `SELECT *` on `doctors`, because `password_hash` isn't readable; the current `server.mjs` does this at sign-in. | Website port item |
| S9 | Future tables need explicit grants, and a `_backup_read` policy if RLS is enabled. Add this to the migration checklist. | Procedure |

## 5. Neon `development` branch compatibility

| # | Point | Status |
|---|---|---|
| N1 | No extensions needed. Time-zone logic uses `Asia/Riyadh` explicitly; the server runs in GMT. | OK |
| N2 | `neondb_owner` must be able to `CREATE ROLE`, `GRANT … WITH INHERIT`, and create the roster database (created as `replica_synthetic` in revision 4, renamed `replica_clinic` in revision 5) | **Live (L2)** |
| N3 | Roles exist per branch. Roles created on `development` are **not** copied to `production` later, so promotion must recreate them. | Procedure |
| N4 | `pg_dump` and `pg_restore` must use the **direct** endpoint, not the pooler | Procedure + **Live (L11)** |
| N5 | The project keeps 6 hours of history. That doesn't replace off-Neon backups. | Covered by D25 |
| N6 | Before Phase C the development branch was empty: no user objects, `postgres` and `neondb` only, `plpgsql` only (checked read-only). It now holds `neondb` (schema only) and `replica_clinic` (schema + roster). | OK |

## 6. Live tests required before sign-off

The 12 live tests, with steps, pass conditions and the phase they run in, are maintained in **[execution-plan.md](execution-plan.md) §3**. The rollback plan is in §4. That list supersedes the earlier draft in this section; the numbering in §3–§5 above refers to it.

## 7. Revision 5 addendum: `0005_clinic_identity` and the relabelling

**What it does.** Run as the owner in both databases after 0001–0004, and after the Neon rename `replica_synthetic` → `replica_clinic` (ids and UUIDs preserved).

- `is_synthetic_database()` keeps its internal name and now returns true only in `replica_clinic`.
- `doctors_enforce_workspace`: in `replica_clinic` only `account_type = 'synthetic'` accounts with `@replica.com` logins; elsewhere (`neondb`) only `clinical` accounts, refusing `@replica.com` and `.invalid` logins.
- `patients_validate` (otherwise identical to 0002): in `replica_clinic` references must match `^REP-[0-9]{4}$`; in the clinical database that form is reserved and refused.
- New table `identity_migration_log`: append-only (no-update, no-delete and no-truncate guards), no RLS, no website access, `SELECT` for `replica_backup`.
- Resulting catalog: 19 tables + 1 view, 14 RLS tables, 45 policies, 66 triggers, 36 functions (5 SECURITY DEFINER), 273 constraints, 52 indexes.

**`seed/migrate_to_replica_clinic.sql`** (one transaction, owner, `replica_clinic` only): refuses to run unless 0005 is applied, the roster is exactly the revision-4 roster and the relabelling has not been applied before. It writes every old/new value to `identity_migration_log` first (349 rows), then relabels doctors (name, login, clinic), patient references (`SYN-A01…SYN-E10` → `REP-0001…REP-0050`, doctor A → 0001–0010, B → 0011–0020, …), visit codes (`SYN-A01-V1` → `REP-0001-V1`), the clinical-history development prefix, and the 5 seeded report snapshots. History, `set_updated_at`, reference-lock and snapshot triggers are paused for that transaction only and re-enabled before COMMIT; nothing is deleted or re-seeded, and `created_at`/`updated_at` and clinical values are unchanged.

**Down file.** `0005_clinic_identity.down.sql` restores the revision-4 guards and drops `identity_migration_log` with its contents (before go-live only; take a backup first). It does not relabel data back.

**Live results** (rehearsal branch, then `development`): 154/154 tests passed after the migration on `development` (L2/L4/L5/L10 52/52, L6/L7 45/45, L8 25/25, L9 32/32). Details: [identity-migration-report.md](identity-migration-report.md).

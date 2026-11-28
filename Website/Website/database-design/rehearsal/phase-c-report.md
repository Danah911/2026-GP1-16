# REPLICA · Phase C report: development branch

> **Revision 5 note:** the roster database was later renamed `replica_synthetic` → `replica_clinic` and its identifiers relabelled in revision 5 (see [../identity-migration-report.md](../identity-migration-report.md)). Names in this report are the pre-revision-5 names; its recorded values are unchanged.

**Date:** 2026-11-12
**Scope:** Phase C as approved: migrations and the persistent synthetic roster on `development`.
**Status:** Complete. Every check passed, and no security-critical check failed.

## 1. Where it ran

| Item | Value |
|---|---|
| Branch | `br-sweet-bonus-baolodh6` (`development`, parent production), verified before the phase |
| Database changes | Every change passed this branch ID explicitly |
| Databases | `neondb` (clinical): schema only, 0 rows. `replica_synthetic`: schema plus synthetic roster |

**Not touched:**
- Production `br-lucky-cherry-baxvnhtm`: re-checked read-only at the end. It has 0 public objects and 0 REPLICA roles.
- The rehearsal branch was not changed, other than one read-only comparison query.
- The website was not modified.

**No credentials:**
- No passwords, hashes or login roles were created.
- All 5 accounts have `password_hash = NULL`, so nobody can sign in yet.

## 2. Steps and results

| Step | Action | Result |
|---|---|---|
| C1 | Create `replica_synthetic` (owner `neondb_owner`) | Done |
| C2 | 0001 → 0004 on `neondb` (49 + 37 + 38 + 85 statements) | No errors |
| C3 | 0001 → 0004 on `replica_synthetic` | No errors |
| C4 | Structural fingerprint ([`schema_fingerprint.sql`](schema_fingerprint.sql)) | Both databases: `md5_all = 02c09eed4233a3ae44dadc760943fbea`, identical to the Phase A rehearsal (see below) |
| C5 | Provision the roster once (9 statements, built-in post-checks) | Done. A second run was refused with "P0001: Provisioning refused: the roster already exists" |
| C6 | Verify and record the baseline | See §3 |
| C7–C9 | Temporary test grant, live tests, revoke | Each test group ran in **one transaction** that grants, tests and revokes, so the test grant was never committed. See §4 |

C4 structure in both databases: 18 tables, 1 view, 14 RLS tables, 45 policies (14 backup), 63 triggers, 36 functions (5 SECURITY DEFINER), 264 constraints, 50 indexes, 206 columns.

## 3. Roster and data verification (`replica_synthetic`)

| Check | Result |
|---|---|
| `roster_violations()` | none |
| Roster policy | 5 doctors × 10 patients |
| Patients per doctor | doctor.a … doctor.e: 10 each |
| Accounts | 5 synthetic (`@synthetic.invalid`); 0 with a password; 0 change-required |
| Rows | 5 doctors, 50 patients, 224 visits, 15 flags (10 open), 5 reports |
| Empty tables | sessions, patient/visit revisions, audit events, model versions, prediction runs: all 0 |
| Patient references | All start with `SYN-` |
| Cross-owner rows | 0 visits, flags or reports created by a doctor who doesn't own the patient |
| Clinical `neondb` | 0 doctors, patients, visits, reports and roster policy rows |

**Same content as the validated rehearsal roster.** These hashes exclude only generated UUIDs and timestamps, and match exactly:

| Table | Content hash |
|---|---|
| doctors | `50834736…` |
| patients | `09e842e2…` |
| visits | `19abc72f…` |
| flags | `3462e19e…` |
| reports | `ee9552d1…` |

The visits hash also covers visit dates and `created_at`.

**Baseline full-row md5s (development).** The values were identical before and after the tests.

| Table | md5 |
|---|---|
| doctors | `c8ee538f62f72d5e43e2dbcba16d1337` |
| patients | `f9e88eb423da1d897a1ae248113ece25` |
| visits | `80cbee2be69c7632508e91a9ca14d185` |
| follow_up_flags | `28b04a81a9e879ab53ab68a40fd1eec9` |
| reports | `8338fa1065d8777a2914ccc2ff16899f` |

These full-row values differ from the rehearsal branch's on purpose: they include the generated UUIDs and the provisioning timestamps.

## 4. Permissions and live tests (executed on development)

| Group | Tests | Checks passed |
|---|---|---|
| 1 | L2 (4), L4 (19), L5 (21), L10 (8) | **52 / 52** |
| 2 | L6 (21), L7 (24) | **45 / 45** |
| 3 | L8 (25) | **25 / 25** |
| 4 | L9 (32) | **32 / 32** |
| 5 | L12 performance, as `replica_app` under RLS | 6 queries, all ≤ 0.909 ms |
| | **Total** | **154 / 154**, 0 failures |

**Roles after the tests:**
- `replica_app` and `replica_backup`: NOLOGIN, no BYPASSRLS, not superuser.
- The owner has only the default ADMIN-only membership (inherit = false, set = false, granted by `cloud_admin`), so the test grant is gone.
- No other role is a member of either group role.

**Residue after the tests:** the five full-row md5s are unchanged, and all technical tables still have 0 rows.

**12-test status on development:**

| Status | Tests |
|---|---|
| PASS | L1 (catalog match; the down/up cycle was done in Phase A, as planned), L2, L4, L5, L6, L7, L8, L9, L10 |
| Partial | L12: performance passed, pooling not tested |
| NOT TESTED (Phase D) | L3, L11, L12 pooling |

**Corrections and notes:**
- The Phase A report listed group 1 as 53 checks. The scripts contain 52, so the Phase A total is 154, not 155. That report has been corrected.
- One read-only query got a transient Neon connector error ("HTTP 401: supplied credentials do not pass authentication"). An identical retry succeeded. No database change was affected.

## 5. Website integration: specific next steps

Findings from a read-only review of `website/REPLICA` (about 1,000 lines, Node 24, no dependencies, `node:sqlite`).

### 5.1 Prerequisites outside the website (Phase D, administrators)

1. **Create the website's login role.** Use SQL as the owner. *Superseded on 2026-11-12: Neon rejects psql `\password`. Use `npm run admin -- create-login-role` instead; see [../phase-d-runbook.md](../phase-d-runbook.md).* **Do not use the Neon console or API**: those roles join `neon_superuser`, which bypasses RLS (operations.md §1). Then run L3.
2. **Store the connection string as a server environment secret only** (for example `DATABASE_URL`, pooled endpoint, `sslmode=require`). Never commit it. Point it at `replica_synthetic` for the project deployment.
3. **Activate one synthetic doctor** with `seed/activate_doctor_login_TEMPLATE.sql`, so sign-in can be tested end to end.

### 5.2 Code changes required (no file changed yet)

| # | Area | Today | Needed |
|---|---|---|---|
| W1 | Database layer (`store.mjs`) | Synchronous `DatabaseSync`; `all/get/run` are sync; schema created on start-up | Async PostgreSQL client (adds a dependency, e.g. `pg`). Remove the start-up `CREATE TABLE`/`ALTER` code: the migrations own the schema. Placeholders change from `?` to `$n`. |
| W2 | Request transaction (`server.mjs`) | `BEGIN IMMEDIATE` only around POST actions | Every request runs `BEGIN` (or `READ ONLY` for GET), then `set_config('replica.current_doctor_id', $id, true)`, then queries, then `COMMIT`, on **one** pooled client. Every `all/get/run` call becomes `await`. Transaction-local settings are what make this safe with the pooler. |
| W3 | Session lookup | `sessions.token` and `expires` in ms; `JOIN doctors` | `sessions.token_hash`, `expires_at > now() AND revoked_at IS NULL`. Read `doctors` columns without `password_hash` (the column is not granted). |
| W4 | Sign-in | Reads `doctors.password` directly | Call `auth_credentials_for_email(email)`. Verify the scrypt hash (the existing `salt:hash` format fits the 32–512 length check). Refuse an expired temporary password. Set `current_doctor_id`, then `INSERT INTO sessions (token_hash, doctor_id, expires_at)`. |
| W5 | Sign-out and "revoke other sessions" | `DELETE FROM sessions` | `UPDATE sessions SET revoked_at = now()`, because the website has no DELETE right. Clean up expired sessions with `SELECT purge_stale_sessions()` instead of `DELETE … WHERE expires <`. |
| W6 | **Forced password change** (new) | Doesn't exist | If `password_change_required`, allow only the change-password page and sign-out. RLS already hides clinical data until the change. The change is `UPDATE doctors SET password_hash = $new`; the trigger clears the flag and expiry. Revoke the doctor's other sessions afterwards. |
| W7 | Column names | `doctor`, `condition`, `history`, `dob`, `phone`, `baseline`, `trend`, `date`, `score`, `cdr_care`, `adas13`, `notes`, `created_by`, `name` | `doctor_id`, `recorded_condition`, `clinical_history`, `date_of_birth`, `contact_phone`, `baseline_date`, `trajectory_classification`, `visit_date`, `cdr_sb`, `cdr_personal_care`, `adas_cog13`, `clinician_notes`, `created_by_doctor_id`, `display_name`. Send empty form fields as **NULL**, not `''`: the CHECK constraints reject blank text. |
| W8 | Remove "Add patient" | `/patients/new` inserts patients | Remove the route and its button. The roster is fixed, and the database refuses the insert anyway. |
| W9 | Patient edit history (new) | Overwrites values | Add an optional "change note" (`change_note`). Show `patient_revisions` on the patient page. |
| W10 | Visit correction (new) | `/visits/edit` overwrites values | Require a **correction reason** (`correction_reason`). Show `visit_revisions`. New visits pass `created_by_doctor_id`. |
| W11 | Flags | `patient_flags` with upsert and delete | `follow_up_flags`. "Remove" becomes **resolve** (`resolved_at`, `resolved_by_doctor_id`); one open flag per patient. |
| W12 | Reports | `/reports/delete`; `created` date | Remove delete: reports are permanent snapshots. Use `created_at` and `delivery_status`. |
| W13 | Activity log | `audit(doctor, action, path, created)` | `audit_events(doctor_id, action, request_path)`. Drop the "Report deleted" and "Patient added" actions. |
| W14 | Legacy follow-ups | `clinicalOverview` and `/workspace` read the `followups` table (no write path exists) | Remove, per D4. Show open flags instead. |
| W15 | Remove "Explore demo" | `demo-session.mjs`, `/demo/*`, per-browser SQLite sandbox | Remove, per D11. The synthetic doctors sign in normally to `replica_synthetic`. |
| W16 | CLI scripts | `add-doctor.mjs` creates doctors; `backup.mjs` uses SQLite backup | Retire both. Activation and reset use the administrator SQL templates; backups use `pg_dump` (operations.md). |
| W17 | Error mapping | SQLite messages | Map SQLSTATE 23514, 23505 and 42501 to the existing 400 messages. A cross-doctor insert returns 23514 "does not own" (Phase A finding). |
| W18 | Tests | `smoke.test.mjs` on temporary SQLite files | Rewrite against a Postgres test database, for example the rehearsal branch. Then run the **L12 pooling test** with the real pooled client. |

### 5.3 Proposed order once you approve website changes

1. W1–W5 (database layer, transactions, sessions, sign-in).
2. W6 (forced password change).
3. W7 (column port).
4. W8–W16 (feature removals and changes).
5. W17–W18 (errors and tests), run against the rehearsal branch with a dummy activated account.
6. Phase D: login role, L3, L11, L12 pooling.

### 5.4 Decisions needed before website work starts

- Approval to change the website.
- Approval to add the PostgreSQL client dependency: `pg` (node-postgres), or Neon's serverless driver.

## 6. Remaining blockers

| ID | Blocker |
|---|---|
| B1 | Formal approval of D1–D28 |
| B3 | Confirm the backup locations (needed for L11 and automated backups) |
| D | Login roles and passwords; doctor activation; PostgreSQL 18 client tools; then L3, L11 and L12 pooling |
| I1 | Real GRU-ODE-Bayes artifacts. The prediction tables are ready but empty. |
| Branch | The rehearsal branch `br-blue-silence-bahzhqpm` is kept. Deleting it needs your approval. |

## 7. Website port: status (2026-11-12, approved "Approve, use pg")

**Code.** W1–W18 are implemented in `website/REPLICA`. The original is backed up at `Replica Database/website-backup-2026-11-12-pre-postgres/`.

| Item | Details |
|---|---|
| Dependencies | `pg` 8.23.1. Test-only: `@electric-sql/pglite` 0.5.16. `npm audit`: 0 vulnerabilities |
| Toolchain | Node.js 26.13.1 LTS, installed via winget from nodejs.org (installer hash verified) |
| Removed | `demo-session.mjs`, `demo.mjs`, `add-doctor.mjs`, `backup.mjs`, "Add patient", "Explore demo", report deletion |
| Added | Per-request transaction with `SET LOCAL ROLE replica_app`; start-up role check; forced password change page; patient record history; required visit correction reason with correction history; flags resolved instead of removed |

**Tests run** (`npm test`, PGlite with the real migrations 0001–0004, no network or credentials): **1 test, PASS.** It covers:
- public pages and the removed demo;
- sign-in, including the wrong password and the origin check;
- assessment validation (7 invalid cases), a successful insert, and a duplicate date;
- the quick-add visit;
- the flag upsert, and resolve without delete;
- a report snapshot, view and download; report deletion refused;
- a visit correction refused without a reason, and the history recorded with one;
- a patient edit with a change note in the history;
- all 14 workspace pages render with no undefined/null;
- an account update and the activity log;
- transaction-local settings don't persist on the shared connection;
- sign-out revokes the session (the row is kept);
- cross-doctor isolation on 10 actions;
- forced password change (gate, wrong current password, short password, success);
- an expired temporary password and a not-activated account are refused.

**Extra verification** (scratch script):
- A cross-doctor flag update through `replica_app` changes **0 rows** (RLS). The same statement without the role switch is still refused by the ownership trigger (23514).
- The start-up check refuses a superuser and a non-member login. It accepts `replica_app_login` created with the operations.md statement.
- Without `DATABASE_URL`, the server exits with a clear error.

**Doc change.** `operations.md` §1 now grants `replica_app TO replica_app_login WITH INHERIT TRUE, SET TRUE`. Setting SET explicitly does not change behaviour, because it is the PostgreSQL default; the website relies on it for `SET LOCAL ROLE`.

**Not yet tested:**
- The website against Neon itself. It needs `replica_app_login` and its password (Phase D, administrators), plus one activated synthetic doctor.
- The L12 pooling test through the Neon pooler, and L3.
- A visual browser check of the redesigned pages. The HTML responses were only checked by the automated test.

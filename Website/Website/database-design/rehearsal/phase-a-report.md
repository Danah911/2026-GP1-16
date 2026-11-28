# REPLICA · Phase A rehearsal report

> **Revision 5 note:** the roster database was later renamed `replica_synthetic` → `replica_clinic` and its identifiers relabelled in revision 5 (see [../identity-migration-report.md](../identity-migration-report.md)). Names in this report are the pre-revision-5 names; its recorded values are unchanged.

**Date:** 2026-11-12
**Scope:** Phase A only (isolated rehearsal), as approved. Phases C and D not started.
**Status:** Complete, waiting for review.

## 1. Where it ran

| Item | Value |
|---|---|
| Project | `shy-rice-45581616` (Replica) |
| Rehearsal branch | `br-blue-silence-bahzhqpm` (`rehearsal-db-v4`), parent `br-sweet-bonus-baolodh6` (development) |
| Databases on the rehearsal branch | `neondb` (schema only, empty), `replica_synthetic` (schema + synthetic roster) |
| PostgreSQL | 18.6 |
| Branch ID check | Verified before every database-changing step |

**Untouched (checked read-only at the end):**

| Branch | Public objects | REPLICA roles | Databases |
|---|---|---|---|
| Production `br-lucky-cherry-baxvnhtm` | 0 | 0 | neondb, postgres |
| Development `br-sweet-bonus-baolodh6` | 0 | 0 | neondb, postgres |

Also not done, by design:

- The website was not modified.
- No login roles were created.
- No doctor account was activated.
- No password or real credential was created, read or displayed.
- All test hashes were dummy strings inside rolled-back transactions.

## 2. Results: the 12 tests

| # | Test | Result | Evidence |
|---|---|---|---|
| L1 | Migrations, catalog, down/up cycle | **PASS** | See §3.1 |
| L2 | Neon prerequisites and roles | **PASS** | Group 1 |
| L3 | Login isolation (login roles) | **NOT TESTED** | Phase D: the login roles don't exist yet |
| L4 | RLS cross-doctor isolation | **PASS** | Group 1 |
| L5 | Fixed roster, no hard deletion | **PASS** | Group 1 |
| L6 | Patient editing and history | **PASS** | Group 2 |
| L7 | Visit corrections and history | **PASS** | Group 2 |
| L8 | Password lifecycle | **PASS** | Group 3, 25 of 25 checks |
| L9 | Prediction-table integrity | **PASS** | Group 4, 32 of 32 checks |
| L10 | Sessions retention | **PASS** | Group 1 |
| L11 | Backup and restore | **NOT TESTED** | Phase D, after B3; needs pg_dump 18 and the backup login |
| L12 | Pooling and performance | **Performance part PASS. Pooling part NOT TESTED** | Group 5; pooling needs a website-like pooled client (Phase D) |

**Tally:** 9 PASS, 2 NOT TESTED, 1 partially tested, 0 FAIL.

**Check totals (all executed live, every check matched its expected result):**

| Group | Tests | Checks |
|---|---|---|
| 1 | L2, L4, L5, L10 | 52 (originally reported as 53; recount on 2026-11-12) |
| 2 | L6, L7 | 45 |
| 3 | L8 | 25 |
| 4 | L9 | 32 |
| | **Total** | **154** (originally reported as 155) |

Group 5 also ran 6 `EXPLAIN ANALYZE` queries.

Each check compares the actual result (`OK…` or `ERR <SQLSTATE>: <message>`) with an expected pattern. All test groups ran inside a sandbox block that always rolls back.

## 3. Evidence

### 3.1 L1: migrations and down/up cycle

**Apply.** 0001 (49 statements), 0002 (37), 0003 (38) and 0004 (85) were applied to both databases with no errors.

**Down cycle on `neondb`.** The down migrations ran in order 0004 → 0003 → 0002 → 0001 with no errors.

| After | State |
|---|---|
| 0004 down | 0 policies, 0 RLS tables, 0 role grants, 30 functions |
| 0003 down | 10 tables, 0 views, 22 functions, 38 triggers |
| 0002 down | Only the 0001 objects remain (2 functions, 4 `set_updated_at` triggers) |
| 0001 down | 0 relations, 0 functions, 0 types, 0 policies |

The cluster-wide roles `replica_app` and `replica_backup` were kept on purpose (NOLOGIN, no BYPASSRLS).

**Up cycle.** 0001 → 0004 were re-applied with no errors.

**Catalog check.** [`schema_fingerprint.sql`](schema_fingerprint.sql) was run on the rebuilt `neondb` and on `replica_synthetic`, which never went through the down cycle. Every count and every one of the 11 hashes is identical.

| Item | Both databases |
|---|---|
| Tables | 18 |
| Views | 1 |
| RLS tables | 14 |
| Policies (of which backup) | 45 (14) |
| Triggers | 63 |
| Functions (of which SECURITY DEFINER) | 36 (5) |
| Constraints | 264 |
| Indexes | 50 |
| Columns | 206 |
| Column-privilege entries | 61 |
| Column comments | 12 |
| Combined hash `md5_all` | `02c09eed4233a3ae44dadc760943fbea` |

**Fix needed in the docs:** `execution-plan.md` L1 says "15 tables + 1 view". The correct count is **18 tables + 1 view**: 10 core tables plus 8 model/prediction tables. This is a document error only. **Corrected on 2026-11-12** after Phase A was accepted.

### 3.2 L2 and L4–L10: behavioural tests (groups 1–4)

The scripts are in this folder: [`harness.sql`](harness.sql), then [`group1_rls_roster_sessions.sql`](group1_rls_roster_sessions.sql) through [`group4_prediction_integrity.sql`](group4_prediction_integrity.sql). "As doctor A" means a transaction-local `SET ROLE replica_app` plus `replica.current_doctor_id`.

**L2 (roles)**
- Both group roles exist, NOLOGIN, with no BYPASSRLS.
- The owner does **not** inherit `replica_app` (USAGE = false).
- Inside `SET ROLE`, `current_user` is `replica_app`, and it is subject to RLS.

**L4 (RLS isolation)**
- Doctors A and B each see exactly their 10 patients.
- B's patient looked up by ID returns 0 rows. An UPDATE of it changes 0 rows.
- A visit, flag or report for B's patient is refused.
- Correcting B's visit or updating B's profile changes 0 rows.
- Activity written for B is refused.
- With no doctor set: 0 patients, visits or reports are visible.
- `released_forecasts` is empty.
- `password_hash` can't be read (42501).

**L5 (fixed roster, no hard deletion)**
- As the website role, these are refused with 42501:
  - insert patient, including with the provisioning setting forced on;
  - insert doctor;
  - delete patient, visit, report or flag;
  - reassign a patient;
  - change a reference or an e-mail;
  - truncate.
- As the owner:
  - DELETE and TRUNCATE are refused with "records are never deleted";
  - an insert without provisioning is refused with "roster is fixed";
  - reassigning a patient or changing a reference is refused by trigger.
- `roster_violations()` stays empty.
- A clinical account is refused in `replica_synthetic`.

**L6 (patient editing and history)**
- An edit with a note updates the row and writes one revision. It holds the right `changed_fields`, the old values and the note. The note is not kept on the row.
- A no-change update writes no revision.
- An edit by the owner with no doctor set is refused.
- Direct writes to the history are refused.
- A future date of birth, or a baseline after the first visit, is refused.

**L7 (visit corrections and history)**
- A correction with a reason writes a revision with the old values and the reason. `correction_reason` goes back to NULL.
- A correction without a reason is refused.
- These are refused:
  - personal care = 0.5;
  - CDR-SB not equal to the box sum;
  - a future date;
  - a duplicate date;
  - B's visit;
  - an update to the history.

**L8 (password lifecycle)**
- Administrator activation sets `password_change_required` and an expiry of about 72 hours. Clinical data is hidden until the doctor changes the password.
- The doctor's own change clears both and makes the 10 patients visible.
- The website can't remove a password or set the state columns.
- A reset revokes sessions, is logged, and forces a change again.
- An expired temporary password can't open a session.
- A doctor who hasn't been activated has no session and no auth row.
- Disabling an account clears its state.

**L9 (prediction-table integrity)**
- Setup: a dummy, unverified model with 8 features and 3 calibrations. A complete run (inputs, mask, statics, 3 horizons) is accepted.
- Each of these is refused:
  - a missing horizon;
  - an interval that doesn't equal clip(mean ± z·σ);
  - only one CDR-SB observation;
  - another doctor's visit used as input;
  - a change to a completed run;
  - a run for B's patient.
- `released_forecasts` stays empty while the model is unverified.

**L10 (sessions retention)**
- `purge_stale_sessions()` removes only the session that ended more than 30 days ago.
- The website can't DELETE sessions.
- Sign-out sets `revoked_at` once. A second revoke is refused.
- A can't revoke B's sessions.
- A doctor who hasn't been activated can't open a session.

### 3.3 L12: performance (group 5)

Run as doctor A through the `replica_app` role, with RLS active.

| Query | Execution time |
|---|---|
| Patient list with the latest CDR-SB | 0.538 ms |
| Patient page visits | 0.101 ms |
| All visits of the doctor | 0.488 ms |
| Open follow-up flags | 0.099 ms |
| Patient revision history | 0.012 ms |
| Released forecasts | 0.152 ms |

All queries are under 1 ms at this size (50 patients, 224 visits).

**Pooling part not tested.** Whether the doctor ID can carry over between transactions on a pooled connection needs the website's real pooled client. Planned for Phase D. The design uses only transaction-local settings (`set_config(..., true)`), so no carry-over is expected. This has not been shown live.

### 3.4 Synthetic data and residue

- The roster was provisioned once: 5 doctors, 50 patients (10 each), 224 visits, 15 flags (5 resolved), 5 reports, 0 prediction runs. Accounts are synthetic, and no sign-in is activated.
- A second provisioning run was refused: "Provisioning refused: the roster already exists".
- After all tests, the content hashes are the same as the baseline, so the tests left no data behind.

| Table | md5 (before = after) |
|---|---|
| doctors | `a31f5cb32e8cb71e6249d3afaad1a465` |
| patients | `eaaeabbe09882cdd548e80ae17dd90d6` |
| visits | `c0df50e7acc785ffaff45079951dffac` |
| follow_up_flags | `075f48bc8add0ee49efda67bedd68b35` |
| reports | `e1639d739d32725f33381f5e4eb9a0ca` |

- Sessions, revisions, audit events, model versions and prediction runs all have 0 rows.
- Identity sequences advanced because of rolled-back inserts, so IDs have gaps. This is expected PostgreSQL behaviour.

### 3.5 Temporary test grant (granted and revoked)

To run "as doctor A" from the owner connection, one temporary grant was added on the rehearsal branch only:

`GRANT replica_app TO neondb_owner WITH INHERIT FALSE, SET TRUE`

- It was revoked after the tests with `REVOKE … GRANTED BY neondb_owner`.
- Checked afterwards: the owner keeps only the default ADMIN-only membership (inherit = false, set = false), granted by `cloud_admin`.

## 4. Findings and notes (no test failed)

1. **Error code order (backend note).** When a doctor inserts a visit, flag or report for another doctor's patient, the ownership trigger fails first with 23514 "does not own". RLS would otherwise fail with 42501. The insert is denied either way. The website should treat both codes as "not permitted".
2. **Deferred completeness check (backend note).** After `SET CONSTRAINTS … IMMEDIATE`, the check stays immediate for the rest of the transaction. The prediction service should complete each run in its own transaction.
3. **`neondb_owner` has BYPASSRLS** (Neon default, member of `neon_superuser`). The website must never connect as the owner. L3 checks this in Phase D.
4. **Input values vs visit values.** The prediction tables check that each input visit belongs to the patient and its date matches. They do not check that the input values equal the visit's scores. This is a backend responsibility (documented).
5. **Roster generator.** During Phase A, `seed/generate_synthetic_roster.py` was changed to write a compact form. The data is the same: same draw order and insert order, and spot-checked values match. The size went from 137K to 40K, in 9 statements. The verbose copy was not kept, so equivalence is shown by construction, the spot checks and the verification queries.
6. **Docs.** `execution-plan.md` L1 table count (see §3.1).

## 5. State left in place (not deleted, pending your decision)

- Rehearsal branch `br-blue-silence-bahzhqpm`:
  - `neondb`: schema only, empty;
  - `replica_synthetic`: schema plus synthetic roster;
  - roles `replica_app` and `replica_backup` exist on this branch only.
- Compute auto-suspends when idle.
- Nothing was created on any other branch.

## 6. Remaining blockers before Phase C or D

| ID | Blocker | Owner |
|---|---|---|
| B1 | Formal approval of decisions D1–D28 | You |
| B3 | Confirm the two backup locations (operations.md §5.1a) before automated backups and L11 | You and the team |
| C | Approval to apply the migrations and roster to `development` (Phase C, which re-runs L1–L10 and L12-perf there) | You |
| D | Login roles and passwords (administrators), doctor activation, PostgreSQL 18 client tools; then L3, L11 and the L12 pooling test | Database team |
| I1 | Real GRU-ODE-Bayes artifacts. The current zip is a NumPy stand-in. The prediction schema is ready but no model can be registered. | AI team |
| Doc | Fix the `execution-plan.md` L1 table count (15 → 18) | Me, when approved |
| Branch | Keep or delete the rehearsal branch | You |

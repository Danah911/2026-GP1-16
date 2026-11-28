# REPLICA — Pre-execution plan (revision 4, names updated for revision 5)

**Status:** Phases A and C were executed in revision 4 ([rehearsal/phase-a-report.md](rehearsal/phase-a-report.md), [rehearsal/phase-c-report.md](rehearsal/phase-c-report.md)), with the roster database named `replica_synthetic`. Revision 5 renamed it `replica_clinic`, applied migration 0005 and relabelled the roster identifiers on `development`, after a rehearsal branch ([identity-migration-report.md](identity-migration-report.md)). Phase D is in [phase-d-runbook.md](phase-d-runbook.md). Each phase still needs its own go-ahead, and no credentials are created by me.

**Names in this plan** are the revision-5 names, so the steps also describe how to rebuild the setup today: database `replica_clinic`, migrations 0001–0005, roster `seed/replica_clinic_roster.sql`, verification `seed/verify_roster.sql`. The roster is fictional research data ([data-provenance.md](data-provenance.md)).

| Target | ID | Touched by this plan? |
|---|---|---|
| Neon project `Replica` | `shy-rice-45581616` | Only through the two branches below |
| Branch `development` | `br-sweet-bonus-baolodh6` | **Yes**, in Phase C |
| Rehearsal branch (new, child of `development`) | created in Phase A | **Yes**: a disposable copy |
| Branch `production` | `br-lucky-cherry-baxvnhtm` | **No: never** |
| Website `website/REPLICA` | local files | **No: never** |

## 1. Remaining high-risk design decisions

Most of these are risks to confirm by live testing, not open choices. D1–D28 remain **unapproved** until you approve them (B1).

| # | Risk | Why it matters | Mitigation / where it's settled |
|---|---|---|---|
| H1 | **RLS bypass through role setup.** Tables are owned by `neondb_owner`, which bypasses RLS. Neon console-created roles join `neon_superuser`. | If the website ever connects as the owner, or as a role that bypasses RLS, doctor isolation silently disappears | Website and backup logins are created with SQL by the administrators, never in the console (operations.md §1). Live test **L3**. |
| H2 | **RLS trusts the backend's doctor ID** (`replica.current_doctor_id`) | It protects against backend bugs, not against stolen application credentials | Backend authorization stays primary. Credentials live only in the server's secret store. |
| H3 | **Password lifecycle depends on role-membership semantics** (`pg_has_role … 'USAGE'`) | If misjudged, an administrator reset might not force a change, or a doctor's own change might keep forcing one | Live tests **L2** and **L8** |
| H4 | **No hard deletion, even for the owner** | A provisioning mistake can't be fixed with DELETE once committed | Rehearse first (Phase A). Before go-live, the remedy is recreating the `replica_clinic` database (§4); after go-live, correction with history only. |
| H5 | **SQL never executed so far** | First application may expose syntax or ordering errors | Rehearsal branch first; each file is one transaction; stop at the first error (§4) |
| H6 | **Backups not yet running** (B3 pending) | Until then the only safety net is Neon's 6-hour history | Backups must be enabled before the website uses these records (§5 of this plan, and operations.md) |
| H7 | **Genetic data (APOE ε4)** | Fine for the fictional REPLICA Clinic roster; storing it for real patients needs approval | Deferred (AI/clinical decision Q19). `neondb` stays empty. |
| H8 | **The website still uses SQLite** | The new database and its restrictions aren't used by the website until a separate port task | Out of scope here. The website stays untouched. |
| H9 | **No usable model artifacts** | Prediction tables stay empty, and no forecast can be shown (the release view requires a verified model) | Deferred to the AI team. The schema and contract are preserved. |

## 2. Exact order of execution

**Method:** each migration file runs as **one transaction** through the Neon MCP tool `run_sql_transaction`, with the file's own `BEGIN`/`COMMIT` lines removed, on the **direct** endpoint and with an explicit `branch_id` on every call. PostgreSQL client tools aren't installed locally; they are needed later for backups (L11). No credentials are created by me at any point. Login roles and passwords are created by the two project administrators (B2).

### Phase A: rehearsal (disposable branch). Approval A required.

| Step | Action | Database | Rollback point |
|---|---|---|---|
| A0 | Read-only pre-flight on `development`: confirm the branch ID, that it is still empty, PG 18.x, the attributes of `neondb_owner` (CREATEROLE, CREATEDB, BYPASSRLS?) and the existing roles | `neondb` | — |
| A1 | Create branch `rehearsal-db-v4` from `development` | — | Delete the branch |
| A2 | Create database **`replica_clinic`** (owner `neondb_owner`) on the rehearsal branch (revision 4 created `replica_synthetic`) | — | Drop the database |
| A3 | Apply **0001 → 0002 → 0003 → 0004 → 0005** to `neondb` (revision 4 stopped at 0004) | `neondb` | Down files 0005 → 0001 |
| A4 | Apply **0001 → 0002 → 0003 → 0004 → 0005** to `replica_clinic` (0004 finds the roles already created) | `replica_clinic` | Down files 0005 → 0001 |
| A5 | Structural check: list tables, triggers, policies and grants in both databases; compare with the spec | both | — |
| A6 | Run **`replica_clinic_roster.sql` once**, then attempt a second run (expect refusal) | `replica_clinic` | Recreate the database |
| A7 | Run `verify_roster.sql` and `ops/backup_manifest.sql` (baseline) | `replica_clinic` | — |
| A8 | Temporarily `GRANT replica_app TO neondb_owner WITH INHERIT FALSE, SET TRUE`, so tests can `SET LOCAL ROLE replica_app` **without creating any login or password** | — | `REVOKE` at the end of A9 |
| A9 | Live tests **L1, L2, L4–L10, L12** (§3). Every data-changing test runs inside a transaction that is **rolled back**, so the roster stays exactly as provisioned. | both | Automatic (rollback) |
| A10 | Down/up cycle: apply the down files 0005 → 0001 in both databases, then re-apply 0001 → 0005 and the roster (part of L1) | both | — |
| A11 | Report the results to you. **Delete the rehearsal branch only with your approval.** | — | — |

### Phase B: review the rehearsal results with you. Approval B required.

### Phase C: development branch. Approval C required.

Same as A2–A10, but on `development` (`br-sweet-bonus-baolodh6`) and **without** the down/up cycle:

C1 create `replica_clinic` → C2 migrations to `neondb` → C3 migrations to `replica_clinic` → C4 structural check → C5 roster provisioning (once) → C6 verification and baseline manifest → C7 temporary test grant → C8 the same live tests, all rolled back → C9 revoke the test grant.

### Phase D: administrator steps, by the two database team members (not by me). Approval D required.

| Step | Action |
|---|---|
| D1 | Create `replica_app_login` and `replica_backup_login` with SQL, via `npm run admin -- create-login-role` (operations.md §1; full steps in [phase-d-runbook.md](phase-d-runbook.md)). Neon rejects psql `\password`. |
| D2 | Activate the five doctor accounts with temporary passwords (`activate_doctor_login_TEMPLATE.sql`); deliver them privately |
| D3 | Live test **L3** (login isolation) and **L11** (backup/restore), once B3 is confirmed and the PostgreSQL 18 client tools are installed |
| D4 | Enable the scheduled backups (after B3 is confirmed) |

## 3. The 12 live tests

All tests run on the rehearsal branch (Phase A), and again on `development` (Phase C) where marked. They use only the REPLICA Clinic roster (fictional research data). After the revision-5 migration on `development`, L2/L4/L5/L10 (52/52), L6/L7 (45/45), L8 (25/25) and L9 (32/32) were re-run: 154/154 passed. Any test value that looks like a credential, such as a password hash, is a dummy string inside a rolled-back transaction. "As doctor A" means `SET LOCAL ROLE replica_app` plus `set_config('replica.current_doctor_id', <A's id>, true)`.

| # | Area | What is tested | Pass condition | Phase |
|---|---|---|---|---|
| **L1** | Migrations | Apply 0001–0005 to both databases; compare the catalog with the spec (19 tables + 1 view: 10 core + 8 model/prediction + `identity_migration_log`; 14 RLS tables, 45 policies, 66 triggers, 36 functions, 273 constraints, 52 indexes, grants); down 0005 → 0001 and re-apply. Revision 4 (0001–0004) had 18 tables, 63 triggers, 264 constraints and 50 indexes. | No errors; objects match; down/up cycle is clean | A (C without down/up) |
| **L2** | Neon prerequisites and roles | Owner can create roles and the database; `replica_app` and `replica_backup` exist once per branch; `pg_has_role(owner, 'replica_app', 'USAGE')` is **false** | All true as stated | A, C |
| **L3** | **Login isolation** | The administrator-created login roles: no superuser, no BYPASSRLS, not in `neon_superuser` (`verify` §8). The website login can't read `password_hash`, can't create a session for another doctor or an unactivated account, and is refused after a temporary password expires. | Zero rows from `verify` §8; each forbidden action denied | D |
| **L4** | **RLS cross-doctor isolation** | As doctor A: patients visible = A's 10 only; B's patient by ID → 0 rows; UPDATE of B's patient → 0 rows affected; visit or flag or report for B's patient → RLS error; with no doctor set → 0 rows everywhere; `released_forecasts` shows only own rows | As stated, for all 14 RLS-protected tables | A, C |
| **L5** | Fixed roster and no hard deletion | As doctor A: insert or delete a patient, change `doctor_id`, `reference` or `email` → permission denied. As the owner: DELETE and TRUNCATE on every guarded table → refused. `roster_violations()` stays empty. | All denied; roster unchanged | A, C |
| **L6** | **Patient editing and history** | As doctor A: edit medications and care plan with a note → patient row updated; one `patient_revisions` row with `changed_fields = {medications, care_plan}`, the old values and the note. A no-change update → no revision. As the owner without a doctor set → refused. Direct INSERT or UPDATE of `patient_revisions` → denied. Future birth date or a baseline after the first visit → refused. | As stated | A, C |
| **L7** | **Visit corrections and history** | As doctor A: correct CDR-SB with a reason → visit updated, `visit_revisions` row with old values, `changed_fields` and reason, and `correction_reason` back to NULL. Without a reason → refused. Invalid boxes (personal care 0.5; CDR-SB ≠ box sum), a future date, or a duplicate date → refused. Correcting B's visit → refused. History update → refused. | As stated | A, C |
| **L8** | Password lifecycle | As the owner, set a dummy hash on an account → `password_change_required` true, expiry ≈ now + 72 h; doctor A's patients are hidden. As doctor A, set a new dummy hash → requirement cleared, patients visible. The reset template's logic: all sessions revoked and an activity entry written. | As stated (all rolled back) | A, C |
| **L9** | **Prediction-table integrity** | In a rolled-back transaction: register a *dummy, unverified* model version with 8 features and 3 calibrations. As doctor A, create a run with input visits, a full value/mask matrix, statics and 3 predictions; `SET CONSTRAINTS … IMMEDIATE` and mark it succeeded → accepted. Then the negative cases, each refused: a missing horizon; an interval not equal to `clip(mean ± z·σ)`; only one CDR-SB observation; another doctor's visit as input; changing a completed run; a run for B's patient. `released_forecasts` stays empty while the model is unverified. | As stated; nothing committed | A, C |
| **L10** | Sessions retention | Insert sessions that ended 31 days ago and 1 day ago; `purge_stale_sessions()` removes only the first. The website role can't DELETE sessions directly. Sign-out marks `revoked_at`. | As stated (rolled back) | A, C |
| **L11** | Backup and restore | `pg_dump --enable-row-security` as `replica_backup_login` (direct endpoint) → manifest; restore into an empty `replica_clinic` on a scratch branch; the manifest matches exactly; `verify` passes | As stated | D (after B3) |
| **L12** | Pooling and performance | Two transactions on one pooled connection: the doctor ID doesn't carry over. `EXPLAIN ANALYZE` the patient list, the patient page and the visit list as doctor A. | No carry-over; plans acceptable at this size | A (pooling part in D) |

## 4. Rollback and recovery plan

**Principles:** stop at the first error, report it to you, and change nothing else until you decide. I never improvise on `production`, and no destructive step runs without your explicit approval.

| Situation | Effect | Recovery |
|---|---|---|
| A migration file fails part-way | The whole file rolls back automatically (one transaction); earlier files stay applied | Report the error. Fix the draft, get your review, re-run **the same file**. Don't continue to the next file meanwhile. |
| A file applied but turns out wrong (before go-live) | — | Run the down files in reverse order (0005 → 0001) in that database. 0001's down drops the tables; the no-delete triggers don't block `DROP TABLE`. Re-apply the corrected files. |
| Roles left behind after a rollback | Roles are shared by both databases on the branch | Run 0004's down in **both** databases, then `DROP ROLE` (approval) |
| Roster provisioning fails | The script is one transaction with post-checks, so no partial roster can remain | Fix and re-run once |
| Roster committed but wrong (before go-live) | It can't be deleted (by design) | **Drop and recreate `replica_clinic`**, then re-apply 0001–0005 and the roster (approval; fictional roster data only) |
| Rehearsal branch in a bad state | — | Delete it and create a new one from `development` (approval) |
| `development` in a bad state | — | Either Neon point-in-time restore within the 6-hour history window, or **reset `development` to its parent** (production's empty state). Both need approval; production is only read, never changed. |
| After go-live (records in use) | No drops, no resets | Restore the latest backup into a **new** database and verify it against the manifest (operations.md §6). Mistaken edits are corrected with history, never deleted. |
| A test leaves data behind | All test transactions end with `ROLLBACK` | Check with `backup_manifest.sql`: the counts must match the A7/C6 baseline |

## 5. Confirmation of what stays untouched

- **Production branch** (`br-lucky-cherry-baxvnhtm`): no SQL, no database or role creation, no reset, no data. Every Neon call in this plan passes an explicit `branch_id`, either `development` or the rehearsal branch, and I confirm the ID before each phase. Roles created on `development` are not copied to production.
- **Website** (`website/REPLICA`): no file is modified. It keeps using its local SQLite database until a separately approved port task.
- **Credentials:** I create none. Login roles, their passwords and the doctors' temporary passwords are created only by the two project administrators, using no-echo prompts. Test values are dummy strings inside rolled-back transactions.
- **What has been executed:** Phases A and C (revision 4) and the revision-5 identity migration, on the rehearsal branches and `development` only, as recorded in the phase reports and [identity-migration-report.md](identity-migration-report.md). Phase D is tracked in [phase-d-runbook.md](phase-d-runbook.md).

# REPLICA · Revision 5: REPLICA Clinic identity migration report

**Date:** 2026-11-12
**Decision:** D29 (decisions-and-questions.md)
**Status:** Executed and verified on the rehearsal branch and the **development** branch.
- Production was not touched.
- No credentials were created; no login role or activated account exists.

## 1. What changed

| Item | Before (revision 4) | After (revision 5) |
|---|---|---|
| Roster database | `replica_synthetic` | **`replica_clinic`**: renamed through Neon, same database (id 452348 on development) |
| Organization / clinic | REPLICA Synthetic Memory Clinic | **REPLICA Clinic** |
| Doctors | Dr. Amal / Faisal / Reem / Khalid / Noura "(synthetic)", `doctor.a…e@synthetic.invalid` | **Dr. Ahmed Alharbi, Dr. Sara Alqahtani, Dr. Khalid Alotaibi, Dr. Nora Alghamdi, Dr. Faisal Almutairi**; logins `<first>.<last>@replica.local` |
| Patient references | SYN-A01 … SYN-E10 | **REP-0001 … REP-0050**: doctor 1 → 0001–0010, …, doctor 5 → 0041–0050 |
| Visit codes | SYN-A01-V1 … | REP-0001-V1 … |
| Clinical histories | "Synthetic project case (fictional). …" | prefix removed; the rest unchanged |
| Seeded report snapshots (5) | header "REPLICA — SYNTHETIC PROJECT RECORD (FICTIONAL)", SYN references | header **"REPLICA Clinic"**, REP references; content otherwise identical |
| Website report header | "REPLICA — SYNTHETIC PROJECT RECORD (FICTIONAL)" in the roster database | **"REPLICA Clinic"** everywhere |

**How it was done:**

1. **Rename** the database through the Neon API.
2. **Migration `0005_clinic_identity`** in both databases on the branch. It:
   - updates the roster-database guard for `replica_clinic`;
   - restricts `replica_clinic` to `@replica.local` logins and REP-#### references;
   - makes the clinical `neondb` refuse both;
   - adds the append-only `identity_migration_log`.
3. **`seed/migrate_to_replica_clinic.sql`**, one transaction. It:
   - checks the exact starting state;
   - logs every old and new value first;
   - pauses only the history, `updated_at`, reference-lock and report-lock triggers while relabelling, then re-enables them;
   - verifies the result before committing.

## 2. Verification evidence

### 2.1 Local rehearsal (PGlite, `database-design/rehearsal/rehearse_clinic_migration.mjs`): 21/21 checks passed

- **Invariants:** unchanged.
- **Log:** 349 changes logged.
- **Assignment:** correct for every doctor.
- **Report snapshots:** relabelled.
- **Repeat runs:** the script refuses to run before 0005 and refuses a second run.
- **Locks and guards:**
  - references are still locked afterwards;
  - old-style logins are refused by the workspace guard;
  - the log can't be updated or deleted;
  - all triggers are enabled.
- **Fresh provisioning:** `seed/replica_clinic_roster.sql` produces **identical content**.

### 2.2 Neon rehearsal branch, then development

**Invariant hashes.** These cover ids, UUIDs, timestamps, every clinical value, flags and report metadata (`rehearsal/clinic_migration_checks.sql`, query 1). They are identical before and after the migration on both branches. Development values:

| Item | Before = after (development) |
|---|---|
| inv.doctors | `5:d84ca2c37f0277d3c41345967e309654` |
| inv.patients | `50:ef89f69469687c3c7e5b4fafb206fb80` |
| inv.visits | `224:866fc5067c5abf520e1edbd3ceca2c7d` |
| inv.follow_up_flags | `15:28b04a81a9e879ab53ab68a40fd1eec9` |
| inv.reports | `5:d6c85b084f35258617569496f5393722` |
| other rows | sessions 0, revisions 0, audit 0, models 0, runs 0, predictions 0; roster_policy unchanged |

**Content hashes of the relabelled columns** (query 2). They are identical on development, on the rehearsal branch, and in a fresh local provisioning with the new generator:

| Table | Content hash |
|---|---|
| doctors | `941571157bc0252b97664f431a58d0f6` |
| patients | `742b82d27a3445946222479153511ae5` |
| visits | `6f0768a3e12ee7b47b229f544338b3b5` |
| flags | `3462e19edb0340ead7cad93e8c0357be` (unchanged from revision 4) |
| reports | `f935b034da0feaa86a79f75cbed6b10b` |

**Migration log:** 349 rows:

| Table | Rows |
|---|---|
| doctors (email, display_name, clinic) | 15 |
| patients (reference, clinical_history) | 100 |
| visits (visit_code) | 224 |
| reports (title, content) | 10 |

**Schema.** Both development databases are identical (`md5_all` `8406114c6c369fa96940e9589bb088c1`):

| Item | Count |
|---|---|
| Tables | 19 (adds `identity_migration_log`) |
| Views | 1 |
| RLS tables | 14 |
| Policies | 45 |
| Triggers | 66 |
| Functions (SECURITY DEFINER) | 36 (5) |
| Constraints | 273 |
| Indexes | 52 |

**Live tests on development after the migration.** Run with the new identifiers; each group granted, tested and revoked in one rolled-back transaction:

| Group | Tests | Checks |
|---|---|---|
| 1 | L2, L4, L5, L10 | **52/52** |
| 2 | L6, L7 | **45/45** |
| 3 | L8 (includes the case-insensitive sign-in lookup of `AHMED.ALHARBI@replica.local`) | **25/25** |
| 4 | L9 | **32/32** |

**Afterwards:**
- no residue;
- the test grant is gone; the owner has only an ADMIN membership;
- no login roles, and 0 activated accounts;
- production: 0 objects, 0 REPLICA roles.

### 2.3 Website (`npm test` in website/REPLICA): 3/3 test files pass

- **`clinic.test.mjs` (new).** It builds `replica_clinic` with the real roster, creates `replica_app_login` and activates Dr. Ahmed Alharbi with the admin tools, then runs the website **as `replica_app_login`**, a non-superuser login. It checks:
  - the start-up role check;
  - the forced password change;
  - Dr. Ahmed Alharbi sees exactly REP-0001…REP-0010 and gets 404 for REP-0011;
  - **every public and workspace page** contains none of: synthetic, fictional, demo, fake, invalid, example, test, SYN-;
  - the seeded and new reports start with "REPLICA Clinic";
  - a visit correction is recorded in the history under the doctor's name.
- **`smoke.test.mjs`:** the full workflows, now including 0005.
- **`admin/admin.test.mjs`:** the admin tools on the new identities.

## 3. Blockers and decisions before account activation

| # | Item | Status / needed from you |
|---|---|---|
| 1 | **Phase D approval** to create `replica_app_login` and activate doctors (credentials) | Waiting for you. Follow `phase-d-runbook.md`, which is updated for `replica_clinic` and the new logins. |
| 2 | **Internal provenance flag.** `doctors.account_type` keeps the value `synthetic` for the five accounts. It is not an identifier and is never displayed. | **Your decision.** Keep it (recommended: it is the database-level record of provenance and drives the separation guard), or rename the value, which needs a small migration. |
| 3 | **Report snapshots were rewritten** (5 seeded reports) despite the "reports are permanent snapshots" rule. | Done as a one-time, logged exception: the original content is preserved in `identity_migration_log`. Reports created by doctors are never altered. Please confirm this is acceptable. |
| 4 | **Rehearsal branch** `br-blue-silence-bahzhqpm` | Migrated too, and kept. It is the branch for the Phase D dress rehearsal. Delete only with your approval. |
| 5 | **Old `replica_synthetic` connection strings** | None exist, because no login role was ever created, so nothing breaks. |
| 6 | **Remaining earlier blockers** | B1 (formal approval of D1–D29), B3 (backup locations, L11), I1 (model artifacts). |

## 4. Prepared for the Neon-connected end-to-end test (needs only Phase D credentials)

**Ready now:**
- Website configuration: `.env.example` points at `replica_clinic`.
- The start-up role check, and the admin tools (`npm run admin -- …`) for creating the login role, activating doctors, and running the L3 and pooling checks.
- The runbook: `phase-d-runbook.md`, §0–§10.

**Sequence:**
1. On the **rehearsal** branch:
   1. `create-login-role replica_app_login`
   2. `check-app-login` (13 checks)
   3. `check-pooling`
   4. `activate-doctor --email ahmed.alharbi@replica.local`
   5. `npm start`
   6. sign in, change the password, run the workflow checks (§6)
2. Repeat on **development**, with read-mostly checks.
3. Activate the other four doctors.

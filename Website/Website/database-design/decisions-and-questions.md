# REPLICA — Decisions and open questions (revision 4)

This file is in five parts:

- **§1** what is still blocking database implementation;
- **§2** the decisions awaiting approval;
- **§3** questions already answered;
- **§4** questions that don't block, because a default applies;
- **§5** model questions, deferred to the AI team.

## 1. Remaining decisions that block database implementation

| # | Decision needed | Why it blocks |
|---|---|---|
| **B1** | **Approve D1–D28** as written in §2, or name the ones to change. Most important are the items new or changed in revision 4: D11 (synthetic naming), D18, D19, D22, D25, D26, D27, D28. | Migrations 0001–0004 encode them |
| ~~B2~~ | **Resolved:** the two database team members act as project administrators for account activation and password resets. No admin dashboard; they use the SQL templates (operations.md §2–3). | — |
| **B3** | **Confirm the backup destinations and key custodians.** Proposed: institutional cloud storage plus an independent object store with Object Lock, `age`-encrypted to the two database team members' keys (operations.md §5.1a). | Required before automated backups are enabled, and before the website uses these records. Not required for the rehearsal. |

Everything else either has a safe default (§4) or belongs to the model work (§5).

D1–D28 are **not yet formally approved** (B1). The step-by-step execution order, the 12 live tests and the rollback plan are in [execution-plan.md](execution-plan.md). Each phase there needs its own approval.

## 2. Design decisions awaiting approval (B1)

| # | Decision |
|---|---|
| D1 | Store no patient names; keep only the `reference` code |
| D2 | Optional fields are NULL, never `''` |
| D3 | Follow-up flags keep their history (`resolved_at`), with one open flag per patient |
| D4 | Don't create the legacy `followups` appointments table |
| D5 | Integrity rules also live in the database |
| D6 | Single-owner rule enforced by triggers |
| D7 | Reports are immutable except for delivery status |
| D8 | `ON DELETE RESTRICT` for foreign keys |
| D9 | `public` schema, no extensions, lists in CHECK constraints |
| D10 | *(Superseded by D13/D14.)* The prediction schema is applied now; model **registration** waits for the AI team (§5). |
| **D11** | **Synthetic / clinical separation (revised in revision 4).** The 5 doctors and 50 patients are **persistent synthetic project records**, not temporary demo sessions. They live in the database `replica_synthetic`, with `doctors.account_type = 'synthetic'`, e-mails `doctor.a…e@synthetic.invalid`, and patient references `SYN-A01…SYN-E10`. A `current_database()` guard refuses synthetic rows in any other database, and clinical rows in `replica_synthetic`. `neondb` stays reserved for real clinical data. The website's "Explore demo" throwaway sessions are removed. |
| D12 | `public_id uuid` on patients, visits, flags, reports and prediction runs |
| D13 | Relational forecast-input provenance plus `request_sha256` |
| D14 | Model interface as data, frozen once used or verified |
| D15 | Deterministic synthetic roster with no predictions |
| D16 | `patients.education_years` and `apoe4_allele_count` (nullable, meaning mask 0) |
| **D17** | **Fixed roster.** Doctors and patients are created only by the one-time provisioning script (`synthetic_roster.sql`), which opts in with `SET LOCAL replica.roster_provisioning = 'on'`. The `roster_guard` trigger refuses any other INSERT into `doctors` or `patients`. Doctors and patients are never deleted (D22). A patient's `doctor_id` (assignment) and `reference` (patient ID code), and a doctor's `email` and `account_type`, are immutable after provisioning. Triggers enforce this for every role, and the application role has no UPDATE privilege on those columns. |
| **D18** | **Least-privilege runtime role (refined in revision 4).** The website connects as `replica_app_login`, a SQL-created member of the NOLOGIN group role `replica_app`; it never uses the owner role. `replica_app` has: no INSERT on `doctors` or `patients`; **no DELETE or TRUNCATE on any table**; **no read access to `password_hash`** (sign-in uses `auth_credentials_for_email()`); column-level UPDATE only on editable fields (patient clinical details plus `change_note`, visit clinical fields plus `correction_reason`, flag reason and resolution, report delivery status, own profile and password, session `revoked_at`, forecast run status); read-only access to roster, model and history tables; and EXECUTE on `purge_stale_sessions()`. Migrations, provisioning, activation and resets, model registration and restores run as the owner role only. |
| **D19** | **Row-level security as defence in depth (refined in revision 4).** RLS is enabled on every doctor-scoped table: doctors, sessions, patients, patient_revisions, visits, visit_revisions, follow_up_flags, reports, audit_events, and all prediction tables. Policies allow `replica_app` to see and write only rows belonging to the doctor in the transaction-local setting `replica.current_doctor_id`, which the backend sets after validating the session cookie. **Clinical rows stay hidden while that doctor must change an administrator-issued password.** Sessions can only be created for an activated account whose temporary password hasn't expired. `released_forecasts` is a `security_invoker` view. The backend's own authorization stays the primary control. |
| **D20** | **Roster size defined once.** A single-row table `roster_policy` (`expected_doctors = 5`, `patients_per_doctor = 10`) records the intended roster, and `roster_violations()` reports any difference between it and the actual data. No table, constraint or trigger hard-codes 5 or 10. The seed generator defines the size in exactly one place, and the seed aborts unless `roster_violations()` is empty. |
| **D21** | **Permanent persistence.** There is no reset script and no scheduled data job. `synthetic_roster.sql` is a one-time provisioning script that refuses to run when any doctor, patient or roster policy exists. Every change a doctor makes through the website is stored permanently. Recovery from mistakes is by correction (with history, D23 and D28) or by restoring a backup into a new database (D25), never by deleting or overwriting data. |
| **D22** | **No hard deletion of records (refined in revision 4).** `no_delete_guard` triggers refuse row DELETE and TRUNCATE, for every role including the owner, on all clinical and project tables: doctors, patients, patient_revisions, visits, visit_revisions, follow_up_flags, reports, audit_events, roster_policy, and the model and prediction tables. `replica_app` has no DELETE or TRUNCATE privilege. **Sessions are excluded**, because they are technical records (D27). |
| D23 | **Visit corrections with an audit trail.** Every change to a visit's clinical fields needs the owning signed-in doctor and a reason. Previous values, changed fields, author, time and reason go to the append-only `visit_revisions`. |
| D24 | **Credential initialization.** An administrator generates a unique temporary password per doctor, hashes it locally, activates the account with `activate_doctor_login_TEMPLATE.sql`, and delivers the password privately. No password or hash is ever stored in files. |
| **D25** | **Off-Neon backups (refined in revision 4).** Daily encrypted `pg_dump` backups of both databases, **kept 30 days**, plus a **monthly** copy **kept 12 months**, plus a backup before every change. Each has a manifest and checksum, and is stored in two locations outside Neon. Backups use the read-only **`replica_backup_login`** role, with RLS read policies and `pg_dump --enable-row-security`; there is no BYPASSRLS. **Fallback:** the owner role, if live test L11 fails. Restores go into a new empty database, verified against the manifest, with a monthly rehearsal (operations.md). |
| **D26** | **Password lifecycle (new).** Any password set by an administrator (activation or reset) is temporary: `password_change_required = true`, expiring after **72 hours**. The doctor must choose a new password at first sign-in; until then RLS hides all clinical data. A reset follows the identity-verified procedure in operations.md §3, revokes all of that doctor's sessions, and is logged. The `doctors_password_lifecycle` trigger manages these state columns; the website can't set them. |
| **D27** | **Retention of technical records (new).** Sessions are removed **30 days** after expiry or revocation by `purge_stale_sessions()`, the only delete path in the schema. Rate-limit counters stay in memory. Application logs are kept 90 days and must contain no secrets or clinical free text. Backup files follow D25. Clinical and project records are never deleted (D22). |
| **D28** | **Patient clinical-detail history (new).** Every edit to an editable patient field (condition, birth date, gender, education, APOE ε4, phone, baseline, trajectory label, clinical history, medications, allergies, care plan) must come from the owning signed-in doctor. The previous values, the changed field names, the author, the time and an optional note go to the append-only `patient_revisions`. |
| **D29** | **REPLICA Clinic identity (revision 5, decided by the project owner on 2026-11-12; implemented on development).** The roster database is named `replica_clinic`. The organization is **REPLICA Clinic**. Doctors are Dr. Ahmed Alharbi, Dr. Sara Alqahtani, Dr. Khalid Alotaibi, Dr. Nora Alghamdi and Dr. Faisal Almutairi, with logins `<first>.<last>@replica.com`. Patient references are REP-0001…REP-0050, in blocks of ten per doctor. No development label ("synthetic", "demo", "test", "fake", "example", "invalid") appears in the operational database name, account identifiers, patient references or the clinical UI. The fictional nature of the data is documented in [data-provenance.md](data-provenance.md) and the research methodology, and kept internally as the `account_type` flag. Existing records were relabelled in place (migration 0005 + `seed/migrate_to_replica_clinic.sql`), with nothing deleted or re-seeded, and every change was logged in `identity_migration_log`. This revises the naming parts of D11; the separation between the roster database and the clinical `neondb` stays. |

## 3. Answered questions

| # | Answer |
|---|---|
| Q2 | Synthetic records go in a separate database (D11) |
| Q7 / Q17 | Row-level security: yes (D19). Least-privilege role: yes (D18). |
| Q18 | Individual sign-in for each of the 5 doctors; data persists |
| Q24 | No hard deletion of clinical reports (D22) |
| Q25 | Patient reference IDs are immutable (D17) |
| Q26 | No visit deletion; corrections with an audit trail (D23) |
| Q27 | An administrator initializes and distributes the credentials (D24) |
| Q28 | Backups outside Neon, with a documented restoration procedure (D25) |
| Q30 | Force a password change at first sign-in: **yes** (D26) |
| Q31 | Forgotten password: **administrator-assisted reset** with identity verification (D26) |
| Q32 | Backup retention: **30 days daily, 12 months monthly** (D25) |
| Q33 | Backups: a **dedicated least-privilege backup role**, if verified in L6 (D25) |
| Q34 | Patient-detail history: **yes** (D28) |

## 4. Not blocking: a default applies unless you say otherwise

| # | Question | Default |
|---|---|---|
| Q1 | Import existing local SQLite data? | No import (the website's database starts empty) |
| Q3 / Q4 | No patient names (D1); flag history (D3) | As designed; covered by approving B1 |
| Q5 | Shared clinical teams? | No; single owner per patient |
| Q6 | Audit of *reads*, not just changes? | No |
| Q8 | Caregiver portal? | Out of scope |
| Q29 | A "withdrawn" status for mistaken reports? | Not added |
| — | 72-hour temporary-password lifetime, 30-day session retention, 90-day log retention, recovery targets (24 h data loss / 2 h restore) | As stated; adjustable later without changing the schema design |

## 5. Model-specific questions: deferred to the AI team, not blocking

The prediction schema (migration 0003: model versions, features, calibrations, runs, input provenance, predictions, `released_forecasts`) **is applied with the other migrations and stays empty**. The integration contract in [model-integration.md](model-integration.md) §2 and §6 is the reference for the AI team. Only model *registration* (`seed/register_model_version_TEMPLATE.sql`) waits.

| # | Question / issue |
|---|---|
| I1 | No usable trained artifacts: the local `gru_ode_bayes.pt` came from a NumPy stand-in and isn't PyTorch-loadable |
| I2 / Q21 | Which notebook is authoritative; who re-runs it with real PyTorch; who verifies the model |
| I3 / Q20 | Whether to show forecasts for dementia patients (the model was evaluated on MCI only) |
| I4 / Q19 | The website must collect education and APOE ε4; whether APOE (genetic data) may be stored for *real* patients. Synthetic values are already in the roster. |
| I6 | Display the unclipped mean |
| I7 / Q15 / Q16 | Inference service: sync or async, and hosting location |
| I10 / Q23 | Out-of-training-range inputs: clip, or send as unknown |
| I11 / Q22 | Require CDR-SB at the last input visit |
| I13 | Verification of model performance before any forecast is shown |

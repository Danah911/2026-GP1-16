# REPLICA — PostgreSQL schema specification (revision 5)

**Status:** APPLIED on the `development` branch: migrations 0001–0004 and the roster in revision 4 (Phase C), migration 0005 and the identity relabelling in revision 5. The production branch is untouched.
**Target:** Neon project `Replica` (`shy-rice-45581616`), branch `development` (`br-sweet-bonus-baolodh6`), PostgreSQL 18.6, schema `public`. The same migrations go into **two databases**:

- `neondb` for clinical data (empty);
- `replica_clinic` for the **persistent REPLICA Clinic roster** (5 doctors, 50 patients), which is fictional research data ([data-provenance.md](data-provenance.md)). It was created as `replica_synthetic` in revision 4 and renamed in revision 5, keeping every id and UUID.

**Read-only check of `development` before any change (2026-11-12, re-run for revision 2):**

- no user tables, views or functions;
- databases: `postgres` and `neondb`;
- extensions: `plpgsql` only.

**There are no conflicts.** No extensions are needed: `gen_random_uuid()` is built into PostgreSQL 13 and later.

## 0. What changed in revision 5

| Area | Change |
|---|---|
| Database | `replica_synthetic` renamed **`replica_clinic`** (Neon rename; all ids and UUIDs preserved). `neondb` remains the separate, empty clinical database. |
| Identifiers | Doctors have names and `@replica.com` logins (§7); clinic "REPLICA Clinic"; patient references `REP-0001`…`REP-0050` (doctor A → 0001–0010, B → 0011–0020, …); visit codes `REP-0001-V1`. The roster is fictional research data ([data-provenance.md](data-provenance.md)); provenance is recorded internally, not in identifiers. |
| Migration `0005_clinic_identity` | `is_synthetic_database()` (internal name kept) is true only in `replica_clinic`. New workspace guard rules (§3.1, §3.2, §5). New append-only table **`identity_migration_log`** (§3.5). |
| Relabelling | One-time `seed/migrate_to_replica_clinic.sql`: 349 logged changes (doctor names, logins and clinic; references; visit codes; the development prefix in clinical histories; the 5 seeded report snapshots). Nothing deleted or re-seeded; `created_at`/`updated_at` and clinical values unchanged. |
| Kept internal | `doctors.account_type = 'synthetic'` (provenance flag, never displayed) and the `roster_policy` description (says the roster is fictional) |
| Catalog | **19 tables + 1 view** (10 core, 8 model/prediction, `identity_migration_log`), 14 RLS tables, 45 policies, **66 triggers**, 36 functions (5 SECURITY DEFINER), 273 constraints, 52 indexes |
| Seed files | `generate_replica_clinic_roster.py` → `replica_clinic_roster.sql`; verification `verify_roster.sql`. Revision-4 generator and roster moved to `seed/archive/`. |
| Live tests | After the migration on `development`: 154/154 passed (L2/L4/L5/L10 52/52, L6/L7 45/45, L8 25/25, L9 32/32) |

## 0a. What changed in revision 4

| Area | Change | Decision |
|---|---|---|
| Synthetic records | "Demo" is renamed throughout: database `replica_synthetic`, `account_type = 'synthetic'`, references `SYN-A01…E10`, e-mails `doctor.a…e@synthetic.invalid`. The 5 doctors and 50 patients are persistent project records, not temporary demo sessions. *(Identifiers and database name replaced in revision 5, §0.)* | D11 (revised) |
| Technical retention | `sessions` is no longer under the no-delete guard. `purge_stale_sessions()` removes sessions 30 days after expiry or revocation. All clinical and project tables stay protected. | D22 (refined), D27 |
| Password lifecycle | `doctors.password_change_required`, `password_expires_at` and `password_changed_at`, managed by the `doctors_password_lifecycle` trigger. An administrator activation or reset gives a temporary password (72 h, must change); the doctor's own change clears it. RLS hides clinical rows until the change is made. Templates: `activate_doctor_login_TEMPLATE.sql`, `reset_doctor_password_TEMPLATE.sql`. | D26 |
| Patient detail history | New append-only **`patient_revisions`**, plus a write-only optional `patients.change_note`. The SECURITY DEFINER trigger `patients_record_revision` stores the previous values, the changed fields, the doctor and the time. `visit_revisions` also gains `changed_fields`. | D28 |
| Credential protection | `replica_app` can no longer read `password_hash`; sign-in uses `auth_credentials_for_email()`. Session creation is checked by `app_doctor_may_sign_in()`. | D18 (refined) |
| Backups | New read-only role **`replica_backup`**, with RLS read policies for `pg_dump --enable-row-security`. Retention: 30 daily + 12 monthly. | D25 (refined) |
| Review | [migration-review.md](migration-review.md): fixes made, correctness, transaction safety, RLS, Neon compatibility, and live tests L1–L12 | — |

## 0b. What changed in revision 3 (fixed roster, persistent data)

| Area | Change | Why |
|---|---|---|
| Roster | Doctors and patients can only be created or removed by the one-time provisioning script. Trigger `roster_guard` blocks it otherwise, and `replica_app` has no INSERT/DELETE privilege. | Doctors must not create or delete patients (D17) |
| Assignment | `patients.doctor_id` and `patients.reference` are immutable (trigger + no UPDATE privilege). Account `email` and `account_type` are immutable. | No reassignment (D17) |
| Roster size | A new single-row **`roster_policy`** table (5 doctors × 10 patients) plus `roster_violations()`. No table hard-codes the numbers. | Maintainability (D20) |
| Access | **New migration `0004_access_control`**: a least-privilege `replica_app` role with column-level grants, and **row-level security** scoped by `replica.current_doctor_id`. `released_forecasts` uses `security_invoker`. | Server-side enforcement (D18, D19) |
| Sign-in | Roster accounts now **sign in individually**. `password_hash` is NULL until an administrator activates the account (`seed/activate_doctor_login_TEMPLATE.sql`). No passwords are stored in any file. | Individual logins (D11, revised) |
| Persistence | **The reset script was removed.** The roster file (then `synthetic_roster.sql`) is a one-time provisioning script that refuses a non-empty database. | No resets (D21) |
| **Visit corrections (3.1)** | New append-only **`visit_revisions`** table, plus a write-only `visits.correction_reason`. The SECURITY DEFINER trigger `visits_record_revision` requires a reason and the owning signed-in doctor, then stores the previous values. `app_current_doctor_id()` moves from 0004 to 0002. | Your answer to Q26 (D23) |
| **Credentials and backups (3.1)** | [operations.md](operations.md) and `ops/backup_manifest.sql`: administrator activation procedure, daily encrypted off-Neon `pg_dump` backups, and a restore-into-new-database procedure with manifest verification | Your answers to Q27 and Q28 (D24, D25) |
| **No deletes** | `no_delete_guard` triggers on **every** table (0002 core, 0003 forecasts) refuse row DELETE and TRUNCATE for every role, including the owner. `replica_app` has no DELETE or TRUNCATE privilege. `sessions` gains `revoked_at`: sign-out and revocation set it instead of deleting. There is no session purge. | Your answer "no deletes at all" (D22) |
| Website port | A route-by-route authorization plan: remove "Add patient" and the website's temporary "Explore demo" sessions; turn "Remove flag" into "Resolve" | See [access-control.md](access-control.md) |

## 0c. What changed in revision 2

| Area | Change | Why |
|---|---|---|
| Synthetic records | A separate **`replica_synthetic` database**, plus `doctors.account_type`, plus triggers that refuse synthetic rows in the clinical database (and the reverse), plus a `SYN-` reference prefix. Demo accounts have no password. *(Renamed and relabelled in revision 5, §0.)* | Requirements 1 and 7 (D11) |
| Model inputs | `patients.education_years` and `patients.apoe4_allele_count` | They are the model's static covariates (D16) |
| API | `public_id uuid` on patients, visits, flags, reports and prediction runs | Non-enumerable IDs for a future API (D12) |
| Forecasts | 0003 is **finalized** from the real `ReplicaForecaster` interface: `model_features`, `model_horizon_calibrations`, relational input provenance, per-horizon outputs, and integrity checks | Requirement 4 (D13, D14) |
| Seed | `seed/`: a deterministic generator, the roster script (5 doctors × 10 patients, 224 visits), reset, verification, and a model registration template | Requirements 2 and 8 (D15) |
| Kept as-is | Everything else from revision 1: D1–D9, every table rule and every index | Requirement 9 |

At revision 2 the SQL had **not been executed anywhere**: no local PostgreSQL is installed, and running it on Neon waited for approval. It was reviewed by hand. The seed data was generated and checked by the generator's own assertions in Python.

## 1. Entity-relationship diagram

Relationships are shown below. The ERD with every column is in [erd.mmd](erd.mmd).

```mermaid
erDiagram
    doctors ||--o{ sessions : "signs in with"
    doctors ||--o{ patients : "owns"
    doctors ||--o{ visits : "records"
    doctors ||--o{ follow_up_flags : "flags / resolves"
    doctors ||--o{ reports : "creates"
    doctors ||--o{ audit_events : "performs"
    doctors ||--o{ prediction_runs : "requests"
    patients ||--o{ visits : "has observed"
    patients ||--o{ follow_up_flags : "is marked by"
    patients ||--o{ reports : "is summarised in"
    patients ||--o{ prediction_runs : "is forecast by"
    model_versions ||--|{ model_features : "declares inputs"
    model_versions ||--|{ model_horizon_calibrations : "calibrates"
    model_versions ||--o{ prediction_runs : "produces"
    prediction_runs ||--|{ prediction_input_visits : "uses visits"
    visits ||--o{ prediction_input_visits : "feeds"
    prediction_input_visits ||--|{ prediction_input_values : "values + masks"
    prediction_runs ||--|{ prediction_static_inputs : "uses covariates"
    prediction_runs ||--o{ predictions : "returns"
```

## 2. Design principles

These carry over from revision 1 unless marked new.

1. **Each doctor owns their patients.** Triggers refuse writes where the acting doctor doesn't own the patient.
2. **Observed data and model output are separate.** `visits` holds only observed scores. Forecasts live in the 0003 tables.
3. **NULL means "not recorded".** Blank strings are rejected. In model inputs, **NULL means mask 0**.
4. **Values computed on the fly are not stored.** The exception is `cdr_sb`, which can be entered without the six boxes. A CHECK keeps it equal to the boxes' sum whenever they are present.
5. **Snapshots are immutable.** This covers reports, completed prediction runs, and model interfaces once a version is used or verified.
6. **Rows are protected from deletion by default** (`ON DELETE RESTRICT`), except the CASCADE links from sessions and from prediction-run children.
7. **Keys and types:** identity `bigint` keys; `timestamptz` for times and `date` for calendar dates; "today" means Asia/Riyadh.
8. **Allowed values are lists in a CHECK constraint**, not enum types.
9. **3NF.** The one documented exception is `cdr_sb`.
10. **(New) The REPLICA Clinic roster (fictional research data) and clinical data are physically separated**, with a database-name guard (D11; revision-5 rules in 0005).
11. **(New) Model interfaces are data.** The model's features, order, normalization, ranges and calibration live in tables, so the database can check every run against the exact version that produced it (D14).
12. **(Revision 3) Fixed roster and least privilege.** Doctors and patients are provisioned once. The website's database role can only do what the website legitimately needs, and only on the signed-in doctor's rows. See [access-control.md](access-control.md).

## 3. Core tables (0001 + 0002)

Revision 1's column specifications still apply. Only the changes are listed here.

### 3.1 `doctors`: changed

| Column | Type | Null | Rule |
|---|---|---|---|
| **account_type** | text | NN | `'clinical'` (default) or `'synthetic'`. `'synthetic'` is the internal provenance flag of the REPLICA Clinic roster accounts; it is never displayed. |
| password_hash | text | **null** | NULL means sign-in is not yet activated. An administrator sets it once per doctor (revision 3). It is never present in a seed file. |

Trigger `doctors_enforce_workspace` (revision 5, migration 0005; `is_synthetic_database()` is true only in `replica_clinic`):

- In `replica_clinic`, only `synthetic` accounts with `@replica.com` logins are allowed.
- In any other database (`neondb`), only `clinical` accounts are allowed, and `@replica.com` and `.invalid` logins are refused.
- Revision 4 applied the same rule to `replica_synthetic` and `@synthetic.invalid`.

### 3.2 `patients`: changed

| Column | Type | Null | Rule |
|---|---|---|---|
| **public_id** | uuid | NN | `gen_random_uuid()`, UK |
| **education_years** | smallint | null | 0–30. The model was trained on 0–20 (I10). |
| **apoe4_allele_count** | smallint | null | 0–2. This is genetic data (Q19). |

The `patients_validate` trigger also enforces the reference form (revision 5, migration 0005):

- In `replica_clinic`, references must match `^REP-[0-9]{4}$` (`REP-0001`…).
- In the clinical database, that form is reserved and refused.
- Revision 4 used the prefix `SYN-` for the same rule.

### 3.3 `visits`, `follow_up_flags`, `reports`: changed

Each gains `public_id uuid` (UK). Nothing else changed.

`visits_patient_date_key` (one visit per patient per date) also guarantees the strictly increasing visit times the model needs.

### 3.4 Unchanged

The following are as specified in revision 1:

- `sessions` and `audit_events`;
- all CHECKs on score ranges, CDR box values, the all-or-none rule and the box-sum rule;
- the baseline and future-date triggers;
- ownership, report immutability, the open-flag partial unique index, and every index.

### 3.5 `identity_migration_log`: new in revision 5 (0005)

Append-only record of every value changed by a one-time identity migration. Written once by `seed/migrate_to_replica_clinic.sql` (349 rows, `migration = 'replica-clinic-identity'`) before the values were changed.

| Column | Type | Null | Rule |
|---|---|---|---|
| id | bigint identity | NN | PK |
| migration | text | NN | name of the identity migration |
| table_name | text | NN | `doctors`, `patients`, `visits` or `reports` (CHECK) |
| row_id | bigint | NN | id of the changed row; index on (table_name, row_id) |
| public_id | uuid | null | the row's `public_id`, where the table has one |
| column_name | text | NN | the changed column |
| old_value, new_value | text | null | must differ (CHECK) |
| migrated_at | timestamptz | NN | default `now()` |

Triggers `identity_migration_log_no_update`, `identity_migration_log_no_delete` and `identity_migration_log_no_truncate` refuse UPDATE, DELETE and TRUNCATE for every role. No RLS; the website role (`replica_app`) has no access; `replica_backup` can read it.

## 4. Forecast tables (0003): finalized

The interface source is `ReplicaForecaster` (see [model-integration.md](model-integration.md) §2).

### 4.1 `model_versions`

| Column | Type | Null | Rule / meaning |
|---|---|---|---|
| id | bigint identity | NN | PK |
| model_name, version_label | text | NN | UK together |
| architecture | text | NN | default `'GRU-ODE-Bayes'` |
| framework, framework_version | text | NN | e.g. `PyTorch`, `2.11.0+cu130` (from `library_versions`) |
| hyperparameters | jsonb | NN | the `architecture` block of `model_config.json` |
| interval_coverage | numeric(4,3) | NN | 0 < x < 1 (0.900) |
| interval_z | numeric(12,10) | NN | > 0 (1.6448536270) |
| weights_sha256, config_sha256 | text | NN | 64 hex characters; UK as a pair |
| artifact_location | text | NN | path or URI, with no credentials |
| training_data_summary | text | NN | data release and split |
| validated_population | text | null | e.g. "MCI at index visit, ADNI" |
| validation_status | text | NN | `unverified` (default), `verified` or `retired` |
| validated_at, validation_summary | | null | `verified` requires both, plus `validated_population` |
| registered_at | timestamptz | NN | |

Trigger rules:

- The artifact metadata is immutable.
- A version can only be verified once it has one target feature, its channels, and calibrations for 6, 12 and 24 months.
- A retired version can't be re-verified.

### 4.2 `model_features`: the input/output interface

| Column | Type | Rule |
|---|---|---|
| model_version_id, feature_code | PK | FK → model_versions (CASCADE). The code is lower snake_case. |
| feature_role | text | `time_varying` or `static` |
| input_position | smallint | ≥ 0; UK per (version, role). This is the position in `channel_order` / `static_order`. |
| source_mapping | text | REPLICA source, e.g. `visits.cdr_sb` |
| normalization_mean, normalization_std | numeric | Both or neither; std > 0. **Required for channels.** NULL for `female` and `apoe4_count` (passed raw). |
| valid_min, valid_max | numeric | min < max. Input values are checked against them. |
| is_forecast_target | boolean | At most one per version (partial unique index). Must be a time-varying feature with a range. |

The rows to register for this model (`seed/register_model_version_TEMPLATE.sql`):

- **Time-varying:** `cdrsb` (0–18, the target), `mmse` (0–30), `adas13` (0–85), `faq` (0–30).
- **Static:** `baseline_age` (0–120), `female` (0–1), `education` (0–20), `apoe4_count` (0–2).

### 4.3 `model_horizon_calibrations`

PK (model_version_id, horizon_months). `horizon_months IN (6, 12, 24)` and `sigma_scale > 0`.

Both `model_features` and this table are **frozen** once the version is verified, retired, or used by any run (trigger `model_interface_guard`).

### 4.4 `prediction_runs`

| Column | Type | Rule |
|---|---|---|
| id / public_id | bigint / uuid | PK / UK |
| patient_id, model_version_id, requested_by_doctor_id | bigint | FKs (RESTRICT). The requester must own the patient. The model must not be retired. |
| status | text | Created as `pending`, then set to `succeeded` or `failed` exactly once. Frozen afterwards. |
| request_sha256 | text | SHA-256 of the canonical de-identified payload. **Partial UK (patient, model, sha) where status ≠ failed** gives idempotency. |
| requested_at, completed_at | timestamptz | `completed_at` is set exactly when the status is not pending, and is ≥ `requested_at` |
| error_message | text | Required exactly when the status is `failed` |

### 4.5 Input provenance

| Table | PK | Columns | Rules |
|---|---|---|---|
| `prediction_input_visits` | (run, sequence_index) | visit_id (FK → visits), visit_date (snapshot), t_years numeric(8,5) | UK (run, visit). The visit must belong to the run's patient, and the date must match the visit's date at write time. `t_years = 0` exactly at sequence 0. |
| `prediction_input_values` | (run, sequence_index, feature_code) | raw_value, `is_observed` (generated as `raw_value IS NOT NULL`) | FK → input visit (CASCADE). The feature must be a time-varying feature of the run's model, within its valid range. |
| `prediction_static_inputs` | (run, feature_code) | raw_value, `is_observed` (generated) | The feature must be a static feature of the run's model, within its valid range. |

### 4.6 `predictions`

| Column | Rule |
|---|---|
| PK (run, target_feature, horizon_months) | The target must be the model's forecast target, and the horizon must be calibrated for the model |
| predicted_mean | Stored raw and **not clipped** (I6) |
| predicted_sigma | > 0, calibrated |
| interval_lower, interval_upper | lower ≤ upper, and each must equal `clip(mean ∓ z·σ, valid range)` to within 1e-4 |

### 4.7 Commit-time completeness (deferred constraint trigger)

When a run becomes `succeeded`, these must all hold:

- at least 2 input visits, numbered 0..n−1;
- strictly increasing `t_years` and dates;
- n × 4 value rows, with at least one observed value per visit;
- **at least 2 observed CDR-SB values** (the website rule);
- all 4 static rows;
- one prediction per calibrated horizon.

A `failed` run must have no predictions.

### 4.8 View `released_forecasts`

It returns the latest `succeeded` run per patient from a **verified** model version, joined to its predictions. It adds:

- `anchor_visit_id` / `anchor_visit_date`: the last input visit;
- `target_date`: anchor date + round(h/12 × 365.25) days;
- `is_current`: false when there is a newer visit with a model channel, or when any input visit was corrected after the run.

The application must still filter by doctor ownership.

## 5. Roster / clinical separation

| Layer | Mechanism |
|---|---|
| Physical | Separate databases: `neondb` (clinical) and `replica_clinic` (the persistent REPLICA Clinic roster, fictional research data). The application uses separate connection settings, as the website already does with separate SQLite files. |
| Accounts | `doctors.account_type` (internal), with `@replica.com` logins in `replica_clinic`. Each of the 5 doctors signs in with an individual password, which an administrator activates. |
| Database guard | Triggers compare `current_database()` (`is_synthetic_database()`, 0005), so a misconfigured connection can't create roster rows in the clinical database, or clinical rows in `replica_clinic`. |
| Identifiers and provenance | `REP-####` patient references (reserved for `replica_clinic`, refused in the clinical database). Reports start with "REPLICA Clinic"; no development label is displayed. Provenance is recorded internally: `account_type = 'synthetic'`, the `roster_policy` description, `identity_migration_log` and [data-provenance.md](data-provenance.md). Revision 4 used `SYN-` references and a "SYNTHETIC PROJECT RECORD (FICTIONAL)" report header. |
| Scripts | `replica_clinic_roster.sql` runs once: it refuses to run outside `replica_clinic` or on a non-empty database, and rolls back unless `roster_violations()` is empty. `migrate_to_replica_clinic.sql` refuses a second run. There is no reset script. |

## 6. Mapping from the current SQLite schema (for the app port)

Revision 1's mapping still applies. Additions:

- `patients.education_years` and `apoe4_allele_count` are new, so the website form needs fields for them (I4).
- `doctors.account_type` replaces the original website's separate-file convention and its `@synthetic.invalid` demo addresses (no longer used as logins since revision 5; the old values survive only in `identity_migration_log`).

## 7. REPLICA Clinic roster provisioning (`seed/`)

| File | Purpose |
|---|---|
| `generate_replica_clinic_roster.py` | Deterministic generator (`random.Random(20261112)`), standard library only. Asserts every rule before writing. The roster size is defined once, as `DOCTORS × len(MIX)`. |
| `replica_clinic_roster.sql` | **One-time** provisioning output for a new, empty `replica_clinic` (after 0001–0005): `roster_policy` (5 × 10), **5 doctors (sign-in not yet activated), 50 patients (10 each), 224 visits**, 15 follow-up flags (10 open, 5 resolved), 5 draft reports. No predictions, no passwords. |
| `activate_doctor_login_TEMPLATE.sql` | Admin activation of one doctor's sign-in, taking a locally generated hash as a psql variable. Rolls back unless exactly one account is activated. |
| `migrate_to_replica_clinic.sql` | **One-time** revision-5 relabelling of the existing revision-4 roster (applied on `development`). Logs every old/new value in `identity_migration_log`; the result is the same data that `replica_clinic_roster.sql` provisions. |
| `verify_roster.sql` | Read-only checks: `roster_violations()`, separation, activation status, score rules, **privilege and RLS checks** |
| `register_model_version_TEMPLATE.sql` | Model registration. **Blocked** until real artifacts exist (I1). |

The earlier reset script has been removed: data persists permanently (D21). The revision-4 generator and roster are kept in `seed/archive/` for the record only.

What the roster contains (all fictional research data, see [data-provenance.md](data-provenance.md)):

- **Doctors:** 5 fictional doctors in "REPLICA Clinic", each with a different specialty: Dr. Ahmed Alharbi (`ahmed.alharbi@replica.com`, patients REP-0001–0010), Dr. Sara Alqahtani (`sara.alqahtani@replica.com`, REP-0011–0020), Dr. Khalid Alotaibi (`khalid.alotaibi@replica.com`, REP-0021–0030), Dr. Nora Alghamdi (`nora.alghamdi@replica.com`, REP-0031–0040) and Dr. Faisal Almutairi (`faisal.almutairi@replica.com`, REP-0041–0050). Revision 4 used `doctor.a … e@synthetic.invalid` and "REPLICA Synthetic Memory Clinic".
- **Patient mix per doctor:**
  - 2 stable MCI;
  - 2–3 slowly declining MCI;
  - 1–2 MCI converters;
  - 2–3 mild Alzheimer's dementia;
  - 1 moderate Alzheimer's dementia;
  - 1 new referral with 1–2 visits.
- **No identifying details:** no names or phone numbers. Ages, sex, education and APOE ε4 are varied, and some education and APOE values are unknown (to exercise the model's masks).
- **Visits:** about every 6 months, sometimes 12. The most recent visit was 15–150 days ago. All dates are relative to `replica_today()`.
- **Scores:**
  - CDR boxes follow the instrument's allowed values; personal care is never 0.5 and is impaired only after memory and home/hobbies reach 1.
  - CDR-SB always equals the box sum. 7 visits are CDR-SB-only entries and 3 visits have no CDR-SB.
  - MMSE, ADAS-Cog 13 (one decimal), FAQ and NPI are correlated with severity and education, and some values are missing.
  - MCI never has CDR-SB 0.
- **Forecast eligibility:** every patient's first and last visits carry a full CDR, so all 48 patients with ≥ 2 visits have ≥ 2 CDR-SB values. 2 single-visit patients show the "not enough visits" state.

## 8. Execution order (development branch only)

On `development`, steps 1–4 were done in revision 4 (as `replica_synthetic`, with migrations 0001–0004 and the revision-4 roster); revision 5 then renamed the database, applied 0005 to both databases and ran `migrate_to_replica_clinic.sql`. For a fresh build the order is:

1. Create the `replica_clinic` database on `development`.
2. Apply 0001, 0002, 0003, 0004 and 0005 to **both** `neondb` and `replica_clinic`.
3. Create the website login role **with SQL, never in the Neon console**: console roles join `neon_superuser` and bypass row-level security. Use `npm run admin -- create-login-role replica_app_login` (operations.md §1, phase-d-runbook.md §1). The tool sets the password at a hidden prompt and grants `replica_app` WITH INHERIT TRUE, SET TRUE.
4. In `replica_clinic`, run `replica_clinic_roster.sql` **once**, then `verify_roster.sql`.
5. Activate each doctor's sign-in with `activate_doctor_login_TEMPLATE.sql`.
6. In `neondb`, run the rule tests and the access-control tests ([access-control.md](access-control.md) §7), using fictional data inside a transaction that is **rolled back**.
7. Model registration only after I1 is resolved.
8. Promote to `production` only after `development` is signed off.

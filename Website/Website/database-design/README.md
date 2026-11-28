# REPLICA — Database design package (revision 5)

**Status: revision 5 applied on `development`.** Migrations 0001–0005 and the REPLICA Clinic roster are in place on branch `development`; the production branch is untouched. Phase D (login roles, doctor activation; [phase-d-runbook.md](phase-d-runbook.md)) and backups are separate steps.
Prepared 2026-11-12 for Neon project `Replica` (`shy-rice-45581616`), branch `development` (`br-sweet-bonus-baolodh6`), PostgreSQL 18. It uses two databases:

- `neondb`: real clinical data, empty;
- `replica_clinic`: the persistent REPLICA Clinic roster (5 doctors × 10 patients), which is fictional research data ([data-provenance.md](data-provenance.md)). Revision 4 created it as `replica_synthetic`; revision 5 renamed it, keeping every id and UUID.

**Start with [execution-plan.md](execution-plan.md):** risks, execution order, live tests, rollback, and what stays untouched. Then [decisions-and-questions.md](decisions-and-questions.md) §1 for the remaining approvals.

| File | Contents |
|---|---|
| [execution-plan.md](execution-plan.md) | Pre-execution plan: high-risk items, exact order (rehearsal branch → development), 12 live tests, rollback and recovery, untouched-scope confirmation |
| [decisions-and-questions.md](decisions-and-questions.md) | Blockers B1–B3, decisions D1–D28, answered questions, defaults, and **model questions deferred to the AI team** |
| [migration-review.md](migration-review.md) | Correctness, transaction safety, RLS security and Neon compatibility review; fixes made; **live tests L1–L12** |
| [access-control.md](access-control.md) | What doctors can and can't do, the enforcement layers, the backend request pipeline (sign-in, forced password change), website route changes, column permissions, tests |
| [operations.md](operations.md) | Roles and secrets, credential activation, administrator password reset, retention of technical records, backups (30 daily / 12 monthly, read-only backup role), restoration |
| [schema-specification.md](schema-specification.md) | Tables, constraints and indexes; changes in revisions 2–5 |
| [data-provenance.md](data-provenance.md) | **New (revision 5).** States that every doctor, patient, visit, flag and report in `replica_clinic` is fictional research data |
| [erd.mmd](erd.mmd) | Mermaid ERD with all columns |
| [model-integration.md](model-integration.md) | The `ReplicaForecaster` interface, the artifact assessment and the API contract, **preserved for the AI team** |
| [website-analysis.md](website-analysis.md) | The original website analysis (historical; identifiers superseded in revision 5) |
| `migrations/0001_core_schema` | Core tables, `roster_policy`, `patient_revisions`, `visit_revisions`, password-state columns |
| `migrations/0002_integrity_rules` | Roster/clinical workspace guard, roster guard, no-delete guards (clinical and project tables), password lifecycle, both history triggers, `roster_violations()` |
| `migrations/0003_predictions` | Forecast storage (applied now, empty; model registration deferred) |
| `migrations/0004_access_control` | `replica_app` and `replica_backup` roles, column-level grants, RLS, sign-in functions, session cleanup |
| `migrations/0005_clinic_identity` | **New (revision 5).** Workspace guard for `replica_clinic` (`@replica.com` logins, `REP-####` references; both refused in `neondb`) and the append-only `identity_migration_log` |
| `seed/generate_replica_clinic_roster.py` → `seed/replica_clinic_roster.sql` | **One-time** provisioning of a new, empty `replica_clinic`: 5 doctors × 10 patients, 224 visits, 15 flags, 5 draft reports. The revision-4 generator and roster are kept in `seed/archive/`. |
| `seed/migrate_to_replica_clinic.sql` | **One-time** revision-5 relabelling of the existing roster (349 changes, each recorded in `identity_migration_log`). Already applied on `development`. |
| `seed/activate_doctor_login_TEMPLATE.sql`, `seed/reset_doctor_password_TEMPLATE.sql` | Administrator activation and password reset. No passwords in files; both result in a forced change at next sign-in. |
| `seed/verify_roster.sql`, `ops/backup_manifest.sql` | Read-only verification and backup/restore manifest |
| `seed/register_model_version_TEMPLATE.sql` | Model registration, for the AI team later |

## Revision 5 in brief

- **Operational identity.** The roster database is now `replica_clinic` (renamed from `replica_synthetic`; all ids and UUIDs preserved). The clinic and organization are "REPLICA Clinic". Doctors have names and `@replica.com` logins (for example Dr. Ahmed Alharbi, `ahmed.alharbi@replica.com`); patient references are `REP-0001`…`REP-0050`; visit codes are `REP-0001-V1` and so on.
- **Migration 0005** (`0005_clinic_identity`): `is_synthetic_database()` (name kept, internal) is now true only in `replica_clinic`. There, the workspace guard accepts only roster accounts with `@replica.com` logins and references matching `^REP-[0-9]{4}$`; the clinical database refuses `@replica.com` and `.invalid` logins and `REP-####` references.
- **`identity_migration_log`**: a new append-only table recording every old and new value changed by the relabelling. Schema now: **19 tables + 1 view**, 14 RLS tables, 45 policies, **66 triggers**, 36 functions (5 SECURITY DEFINER), 273 constraints, 52 indexes.
- **Relabelling, not re-seeding.** `seed/migrate_to_replica_clinic.sql` changed 349 values (logins, names, clinic, references, visit codes, a development prefix in clinical histories, and the 5 seeded report snapshots). Nothing was deleted; `created_at`/`updated_at` and all clinical values are unchanged.
- **Provenance stays internal.** `doctors.account_type = 'synthetic'` and the `roster_policy` description still mark the roster as fictional; neither is shown in the website. See [data-provenance.md](data-provenance.md).
- **Live tests after the migration on `development`:** 154/154 passed (L2/L4/L5/L10 52/52, L6/L7 45/45, L8 25/25, L9 32/32).

## Revision 4 in brief

- **Persistent project records.** In revision 4 "Demo" was renamed throughout to `replica_synthetic`, `SYN-` references and `@synthetic.invalid` accounts; revision 5 replaced these identifiers (above).
- **No hard deletion of records.** This covers clinical and project records, including reports, visits and both change histories. Sessions are technical records instead: they are removed 30 days after they end.
- **Forced password change at first sign-in**, with a temporary password that expires after 72 hours. There is an identity-verified administrator reset, and the website role can no longer read password hashes.
- **Patient-detail change history** (`patient_revisions`) alongside visit correction history.
- **Backups:** daily copies kept 30 days and monthly copies kept 12 months, outside Neon, made by a dedicated read-only backup role (to be verified live).
- **Model work separated.** The prediction schema and contract are preserved; artifacts and deployment are left to the AI team.

## Safety record

- Revision 5 changed only the `development` branch (and a disposable rehearsal branch). The production branch was not touched.
- No credential was created or stored in any file. Login roles and doctor passwords are created only by the administrators (Phase D).
- All roster data is fictional research data, generated locally by a deterministic script and checked by its own assertions ([data-provenance.md](data-provenance.md)).

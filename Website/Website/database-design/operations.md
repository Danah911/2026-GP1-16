# REPLICA — Operations runbook (revision 5)

**Status:** PROPOSED. The administrator procedures below are run in Phase D ([phase-d-runbook.md](phase-d-runbook.md)); backups wait for B3. Revision 5 renamed the roster database `replica_synthetic` → `replica_clinic` (applied on `development`); the names below are the revision-5 names. It covers:

- roles and secrets;
- credential initialization and first sign-in (D24, D26);
- administrator-assisted password reset (D26);
- retention of technical records (D27);
- off-Neon backups with a dedicated backup role (D25);
- restoration.

## 1. Roles and secrets

| Role | Kind | Used by | Secret held in |
|---|---|---|---|
| `neondb_owner` | Owner (existing) | Migrations, roster provisioning and the one-time relabelling, sign-in activation, password resets, model registration, **restores** | Administrator's password manager only |
| `replica_app` | NOLOGIN group (0004) | Holds the website's privileges | — |
| `replica_app_login` | LOGIN, member of `replica_app` | The website at runtime | Website server secret store |
| `replica_backup` | NOLOGIN group (0004) | Holds read-only backup privileges | — |
| `replica_backup_login` | LOGIN, member of `replica_backup` | Daily backup job | Backup host secret store |

**Create the two login roles with SQL as the owner, not in the Neon console.** Console- and API-created roles are made members of `neon_superuser`. Login roles must not inherit anything beyond their group role, so that row-level security applies to them. This is live test L3 in [migration-review.md](migration-review.md).

The SQL that runs, as `neondb_owner` on the target branch (roles belong to a branch and are shared by its databases):

```sql
CREATE ROLE replica_app_login    LOGIN NOINHERIT PASSWORD '<from password manager>';  GRANT replica_app    TO replica_app_login    WITH INHERIT TRUE, SET TRUE;
CREATE ROLE replica_backup_login LOGIN NOINHERIT PASSWORD '<from password manager>';  GRANT replica_backup TO replica_backup_login WITH INHERIT TRUE;
```

**Do not type this by hand.** Run `npm run admin -- create-login-role <role>` in `website/REPLICA`.

- The tool prompts, with hidden input, for the owner connection string and the new password, then runs exactly these statements.
- It never prints or stores either value.
- Afterwards it runs the L3 attribute checks.

The full procedure is in [phase-d-runbook.md](phase-d-runbook.md).

**Correction (2026-11-12).** An earlier revision used psql `\password`. That sends a pre-hashed SCRAM verifier, and **Neon rejects hashed passwords**: "Passwords must be supplied in plain text but are encrypted when stored" (Neon docs, *Manage roles with SQL*). Neon also requires about 60 bits of entropy, so the tool insists on at least 20 characters from at least three character classes.

`NOINHERIT` combined with `WITH INHERIT TRUE` means each login role inherits from its own group role only. The website relies on `SET TRUE` for `SET LOCAL ROLE replica_app`.

## 2. Credential initialization and first sign-in (Q27, D24, D26)

1. The REPLICA Clinic roster is provisioned once (`seed/replica_clinic_roster.sql`; on `development` it was provisioned in revision 4 and relabelled by `seed/migrate_to_replica_clinic.sql` in revision 5). All five accounts start with sign-in **disabled** (`password_hash` NULL). The logins are `ahmed.alharbi`, `sara.alqahtani`, `khalid.alotaibi`, `nora.alghamdi` and `faisal.almutairi`, each `@replica.com`.
2. For each doctor, the administrator:
   1. generates a unique random **temporary** password of at least 16 characters in the administrator's password manager;
   2. runs `npm run admin -- activate-doctor --email <e-mail> --admin "<name>"` in `website/REPLICA`. The tool:
      - takes the owner connection string and the temporary password at hidden prompts;
      - hashes the password in memory with the website's algorithm (`store.mjs passwordHash`, scrypt);
      - runs the same transaction as `seed/activate_doctor_login_TEMPLATE.sql`.

      Use the psql template only if psql is available. It needs the hash as a psql variable.
3. The database trigger then:
   - marks the account **must change password**;
   - sets the temporary password to expire after **72 hours**;
   - writes an activity entry.
4. The administrator delivers each temporary password **privately**: in person, or through a password-manager share. Never put it in the same message as the sign-in e-mail, and never in group chats or shared documents.
5. **First sign-in.** The website accepts the temporary password but allows only "Choose a new password" and "Sign out". Row-level security also hides every clinical row until the change is made. The new password must be 12–128 characters and must differ from the temporary one.
6. When the doctor saves a new password:
   - the trigger clears the requirement;
   - the website revokes the doctor's other sessions and logs the change.
7. If the temporary password expires unused, sign-in is refused; the database's session policy enforces this too. The administrator repeats the procedure with a reset (§3).

## 3. Administrator-assisted password reset (D26)

1. **Request.** The doctor asks through the agreed channel: in person, or a call-back to a number already on record. The administrator never acts on an unverified e-mail or chat message.
2. **Verify identity** out of band, and record a request reference.
3. **Generate** a new temporary password and hash it locally, as in §2.
4. **Run** `seed/reset_doctor_password_TEMPLATE.sql` with the e-mail, hash, administrator name and request reference. In one transaction it:
   - sets the temporary password (must change, 72-hour expiry);
   - **revokes all of that doctor's sessions**;
   - writes an activity entry.
5. **Deliver** the temporary password privately. The doctor sets a new one at next sign-in.
6. Clinical data is untouched, and no other account is affected.

## 4. Retention of technical records (D27)

Clinical and project records are **never hard-deleted**: doctors, patients, visits, both revision histories, follow-up flags, reports, activity history, the roster policy, the identity migration log (0005), and the model registry and forecasts. Only technical records have a retention period:

| Record | Retention | Mechanism |
|---|---|---|
| Sign-in sessions (`sessions`) | Kept **30 days** after they expire or are revoked, then removed | `SELECT purge_stale_sessions()`, called by the website at sign-in (as today) and by a daily job. It can only delete stale sessions. |
| Sign-in rate-limit counters | In memory only; cleared on restart or after 10 minutes | Website (unchanged) |
| Application/server logs | 90 days (proposal) | Hosting configuration. Logs must never contain passwords, hashes, session tokens or clinical free text. |
| Backup files | 30 daily + 12 monthly (§5) | Backup job rotation, outside the database |
| Local unencrypted dump files | Removed as soon as encryption succeeds | Backup job |

## 5. Backups outside Neon (Q28, D25)

### 5.1 Policy

| Item | Decision / proposal |
|---|---|
| Databases | **Both** `replica_clinic` (the persistent REPLICA Clinic roster, fictional research data: [data-provenance.md](data-provenance.md)) and `neondb` (clinical, currently empty) |
| Daily backup | Every day, **kept 30 days** |
| Monthly backup | The first successful daily backup of each month is copied to the monthly set, **kept 12 months** |
| Extra backup | Immediately before every migration or administrative change, kept like a daily backup |
| Role | **`replica_backup_login`**: read-only, with no write privileges and no `BYPASSRLS`. Row-level security policies grant it read access to every row, and `pg_dump --enable-row-security` uses those policies. Fallback if live test L11 fails: run backups as the owner. |
| Format | `pg_dump --format=custom`, client version **18 or newer** |
| Integrity | Manifest (`ops/backup_manifest.sql`: row counts + content fingerprints) and a SHA-256 checksum for every dump |
| Encryption | `age` (or `gpg`) with a recipient key held by two named team members. The private key is never stored with the backups. |
| Locations | **Two locations outside Neon**, e.g. university-approved storage plus a second provider or offline copy (Q35) |
| Monitoring | Daily success or failure notice to the team; a missed backup is an incident |
| Recovery targets (proposal) | Up to 24 hours of data loss; restore within 2 hours. Neon's 6-hour history can cover very recent mistakes. |

### 5.1a Proposed backup locations and key custody (B3, to be confirmed)

Two locations, independent of Neon and of each other: a different provider, different credentials and different people. Neither holds a decryption key.

| | **Location 1: institutional storage** | **Location 2: independent object storage with immutability** |
|---|---|---|
| Example | University-managed cloud storage (for example the institution's Microsoft 365 SharePoint/OneDrive for Education, or Google Drive for Education), in a restricted project folder | An S3-compatible bucket from a different provider (for example Backblaze B2, or AWS S3 in a separate account), with **versioning + Object Lock** |
| Why | Already approved for student and project data; managed accounts; institutional retention | Independent of the university account; Object Lock prevents deletion or overwrite, including by ransomware or a leaked credential, until retention ends |
| Retention | `daily/` 30 days, `monthly/` 12 months (folder retention or a cleanup step) | Lifecycle rules: `daily/` expire after 30 days, `monthly/` after 12 months; Object Lock retention equal to these periods |
| Write access | The backup job's upload identity, which can write but can't read other project files | A write-only application key restricted to the bucket, with no delete permission |
| Owner | Database team member 1 | Database team member 2 |

**Encryption and keys.**

- Every file is encrypted with `age` *before* upload, to **two recipients**: one public key per database team member.
- Each member keeps their private key in their own password manager, plus a sealed offline copy (a printed or offline USB backup).
- Either key alone can decrypt, so losing one key doesn't lose the backups.
- Keys are never stored in either backup location, the repository, Neon, or the backup host. The backup host holds only the *public* keys.

**Data residency:** the current records are fictional research data ([data-provenance.md](data-provenance.md)). Before any real clinical data goes into `neondb`, confirm that both locations meet the institution's data-protection and residency requirements (for example Saudi PDPL), and adjust the locations if needed.

You confirm the exact destinations, the two custodians, and who runs the backup host before automated backups are enabled.

### 5.2 Backup job

The job runs on a trusted host. The backup login's connection settings come from its secret store.

```bash
set -euo pipefail
STAMP=$(date -u +%Y%m%dT%H%MZ)
for DB in replica_clinic neondb; do
  URL="$BACKUP_URL_BASE/$DB"                     # replica_backup_login, sslmode=require
  pg_dump --format=custom --no-owner --enable-row-security --dbname="$URL" --file="${DB}_${STAMP}.dump"
  psql "$URL" -At -F ',' -f ops/backup_manifest.sql > "${DB}_${STAMP}.manifest.csv"
  sha256sum "${DB}_${STAMP}.dump" "${DB}_${STAMP}.manifest.csv" > "${DB}_${STAMP}.sha256"
  age -R backup_recipients.txt -o "${DB}_${STAMP}.dump.age" "${DB}_${STAMP}.dump" && rm "${DB}_${STAMP}.dump"
done
# Upload *.dump.age, *.manifest.csv and *.sha256 to BOTH locations (daily/ prefix);
# on the 1st successful run of a month also copy them to monthly/.
# Rotation: remove daily/ objects older than 30 days and monthly/ objects older than 12 months
# (prefer the storage provider's lifecycle rules so the job itself never deletes).
```

## 6. Restoration procedure

**Principle:** never restore over the live database. Restore into a **new, empty database**, verify it, then switch the website over. The damaged database is kept for investigation.

1. **Declare the incident.** Put the website in maintenance mode and note the time.
2. **Choose and check the backup.** Take the newest backup whose manifest shows `roster_violations = none`. Decrypt it (`age -d`) and check the checksum (`sha256sum -c`).
3. **Prepare the target.**
   - Create a new Neon branch, or a new project, and an empty database on it named **exactly `replica_clinic`** (for a `neondb` backup: `neondb`). The workspace guard (`is_synthetic_database()`, migration 0005) trusts that name only.
   - Make sure the group roles exist there: run the role-creation `DO` block from 0004.
4. **Restore as the owner:**
   ```bash
   pg_restore --no-owner --exit-on-error --single-transaction --dbname="$TARGET_OWNER_URL" replica_clinic_<stamp>.dump
   ```
   `pg_dump` puts triggers, foreign keys and policies in its *post-data* section, after the rows are loaded. The roster guard, workspace guard, no-delete guards (including those on `identity_migration_log`), password and history triggers therefore don't interfere with the load. This is live test L11.
5. **Verify.**
   - Run `ops/backup_manifest.sql` on the target. The output must **match the stored manifest exactly**.
   - `seed/verify_roster.sql` must return all `ok_*` true and no problem rows.
   - Run the access-control tests (access-control.md §7) as `replica_app_login`.
6. **Cut over.** Create or grant the login roles on the target (§1). Update the website's connection setting, bring the site back, and sign in as one doctor.
7. **Record** the backup used, the times, the results and the operator.

**Rehearsal:** perform steps 2–5 on a scratch branch **monthly** and before the project demonstration. A backup is "tested" only once a rehearsal using it has passed.

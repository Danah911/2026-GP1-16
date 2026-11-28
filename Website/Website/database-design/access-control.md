# REPLICA — Access control and backend authorization (revision 5)

**Status:** the database layers (2–4 below) are applied on the `development` branch, including migration 0005 (revision 5). Revision 5 renamed the roster database `replica_synthetic` → `replica_clinic` and relabelled its identifiers; it changed no privilege, policy or route rule in this document.

## 1. Requirement

The system has **5 doctors**, each with a **fixed, pre-assigned roster of 10 patients**. This is the REPLICA Clinic roster in `replica_clinic`: persistent records, not temporary sessions, and fictional research data ([data-provenance.md](data-provenance.md)). The size comes from `roster_policy` and is not hard-coded in the tables. All authorized changes persist permanently, with no resets.

| Doctors CAN | Doctors CANNOT |
|---|---|
| Sign in to their own account | Create patients |
| View their own assigned patients | Delete patients |
| Edit their patients' existing information (every edit is kept in `patient_revisions`) | Reassign a patient to another doctor |
| Add visits and assessments, and correct them with a reason (every correction is kept in `visit_revisions`) | See or change another doctor's patients, or anything belonging to them |
| Mark, edit and resolve follow-up flags | Create or delete doctor accounts |
| Create, view and download reports | Change their account e-mail or a patient's ID code |
| Request forecasts (once a verified model exists) | **Delete any record**: reports, visits, patients, flags, forecasts, histories or activity (D22) |
| Edit their own profile and password, and revoke their other sessions | See any clinical data before changing an administrator-issued temporary password (D26) |

**No hard deletion of records.** Clinical and project records are never deleted, by doctors or by the system. Resolving a flag keeps the flag, and reports can't be deleted. Sign-in **sessions** are technical records: sign-out marks them revoked, and `purge_stale_sessions()` removes them 30 days after they end (D27).

## 2. Enforcement layers

Each restriction is enforced **on the server**, and in more than one place. The user interface only mirrors these rules.

| # | Layer | Where | What it stops |
|---|---|---|---|
| 1 | **Backend authorization (primary)** | Node backend: route handlers and middleware | Every request is tied to the session's doctor. Removed routes don't exist. Client-supplied owner fields are ignored. |
| 2 | **Database privileges** | `0004_access_control` (role `replica_app`) | The runtime role has no `INSERT` on `patients` or `doctors`, **no `DELETE` or `TRUNCATE` on any table**, no read access to `password_hash`, and no `UPDATE` on `doctor_id`, `reference` or `email`. A bug, or a crafted SQL path, gets `permission denied`. |
| 3 | **Row-level security** | `0004_access_control` | Each query only sees rows for `replica.current_doctor_id`. A query that forgets `WHERE doctor_id = …` still returns only the doctor's own rows. Clinical rows stay hidden while that doctor must still change a temporary password. |
| 4 | **Triggers** | `0002`, `0003`, `0005` | Roster guard on doctor/patient insert. Workspace guard (0005): only `@replica.com` logins and `REP-####` references in `replica_clinic`, neither in `neondb`. **`no_delete_guard` on every clinical and project table blocks DELETE and TRUNCATE, even for the owner role.** No reassignment. Immutable patient ID code and account e-mail. Password lifecycle. Change histories for patients and visits. Ownership checks on every visit, flag, report and forecast write. |

Layers 2–4 are defence in depth. They protect against backend bugs, but not against stolen application database credentials, because the backend sets `replica.current_doctor_id` itself. The application's credentials therefore belong only in server-side configuration (Q17).

## 3. Request pipeline (backend)

1. **Authenticate.** Read the `replica` cookie and hash it with SHA-256. Run `SELECT doctor_id FROM sessions WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`. If there is no row, respond `303 → /sign-in`.
2. **Scope the transaction.** Every request runs in one transaction that starts with `SELECT set_config('replica.current_doctor_id', $doctorId, true)`. The setting is transaction-local, so it is safe with Neon's pooled connections.
3. **Authorize the resource.** Load any patient-scoped object through its patient, with `… WHERE p.id = $1 AND p.doctor_id = $doctorId`. If it isn't found, respond **404**, never 403, so the response doesn't reveal that another doctor's patient exists.
4. **Write server-owned fields from the session**, never from the form. That covers `created_by_doctor_id`, `flagged_by_doctor_id`, `resolved_by_doctor_id`, `requested_by_doctor_id` and the audit `doctor_id`. A `doctor_id` in a request body or query string is ignored.
5. **Map database errors.** `42501` (insufficient privilege / roster guard) → 403 with a generic message, and log it. `23514` (check violation) → 400 with the rule's message. `23505` (unique violation) → 409.

```js
// Sketch for the website port (node-postgres). The pool connects as replica_app_login.
async function withDoctor(doctorId, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('replica.current_doctor_id', $1, true)", [String(doctorId)]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
```

**Sign-in** happens before a doctor is known:

1. Look the account up with `SELECT * FROM auth_credentials_for_email($1)`. The website role can't read `password_hash` directly.
2. Verify the password, keeping the existing rate limiting. Refuse if `password_expires_at` has passed; the database refuses the session too.
3. Run `withDoctor(id, …)` to insert the session. If the browser already had a session, revoke it with `UPDATE sessions SET revoked_at = now()`.
4. Replace the website's `DELETE FROM sessions WHERE expires < ?` with `SELECT purge_stale_sessions()`, which removes only sessions that ended more than 30 days ago.
5. **If `password_change_required` is true**, the session may only reach "Choose a new password" and "Sign out". Every other route redirects there, and RLS returns no clinical rows. The new password (12–128 characters, different from the temporary one) is saved with `UPDATE doctors SET password_hash = $1 WHERE id = $doctorId`. The database then clears the requirement. The website revokes the doctor's other sessions and logs the change.

**Sign-out, "revoke other sessions" and password changes** all use `UPDATE sessions SET revoked_at = now() WHERE …`, never `DELETE`.

## 4. Website routes after the port

| Route (current website) | Decision | Notes |
|---|---|---|
| `GET /patients/new`, `POST /patients/new` | **Remove** | Also remove the "Add patient" buttons in the overview, directory and guide, and the redirect to `/patients/new` when a doctor has no patients |
| `POST /patients/edit` | Keep, restricted | Updates only the editable columns (§5). Ignores `reference` and `doctor_id`. Patient loaded by ID **and** doctor. Add an optional **"Note about this change"** field, sent as `change_note`; every edit is recorded in `patient_revisions` (D28). |
| *(new)* `/account/first-password` | Add | The forced password change after an administrator activation or reset (D26) |
| *(new)* patient-detail history | Add | Show "Edited n times" with the prior values, changed fields, date and note, read from `patient_revisions` |
| `GET /patient?patient=ID`, `/patients`, `/workspace`, `/welcome` | Keep | Lists come from `WHERE doctor_id = $doctorId`, and RLS enforces the same |
| `POST /assessments`, `POST /visits` | Keep | The patient must belong to the doctor. `created_by_doctor_id` comes from the session. |
| `POST /visits/edit` ("Correct assessment") | Keep, changed | Add a required **"Reason for correction"** field and send it as `correction_reason` in the same UPDATE. The database rejects a correction without a reason and records the previous values in `visit_revisions` (D23). No visit-delete route. |
| *(new)* correction history on the patient page | Add | Show "Corrected n times" per visit, with the prior values, the date and the reason, read from `visit_revisions` |
| `POST /flags` | Keep | Upsert of the open flag: `ON CONFLICT (patient_id) WHERE resolved_at IS NULL DO UPDATE SET reason = …` |
| `POST /flags/remove` | **Change** to *resolve* | `UPDATE … SET resolved_at = now(), resolved_by_doctor_id = $doctorId`, so the history is kept (D3) |
| `POST /reports`, `GET /reports/view/:id`, `GET /reports/download/:id` | Keep | Report loaded through the patient's owner |
| `POST /reports/delete` | **Remove** | Also remove the "Delete report" button. Reports are permanent (Q24 answered: no deletes at all). |
| `/activity` | Keep | Shows the doctor's own events |
| `/account`, `/account/password`, `/account/sessions` | Keep, changed | Updates only the doctor's own row (RLS). Sessions are **revoked** (`revoked_at`), not deleted. |
| `POST /sign-in`, `POST /sign-out` | Keep, changed | See §3. Sign-out revokes the session. |
| `/demo/start`, `/demo/reset`, `/demo/exit` and "Explore demo" | **Remove** | The 5 roster doctors sign in individually. The per-browser throwaway accounts, their seeding, and `removeDoctor()` (automatic deletion) all go. |
| `add-doctor.mjs` | **Replace** | With an admin tool that only *activates sign-in* for an existing roster doctor (`seed/activate_doctor_login_TEMPLATE.sql`). It never creates accounts. |
| `demo-session.mjs`, `demo.mjs` | **Remove** | Superseded by the persistent REPLICA Clinic roster in `replica_clinic` |

## 5. Column-level permissions for `replica_app`

| Table | SELECT | INSERT | UPDATE (columns) | DELETE |
|---|---|---|---|---|
| doctors | all rows, **except `password_hash`** (use `auth_credentials_for_email`) | — | own row: display_name, clinic, specialty, password_hash (password state set by trigger) | — |
| sessions | all (lookup by hash) | own, only if sign-in is allowed | own: revoked_at | — (cleanup only through `purge_stale_sessions()`) |
| patients | own | — | own: recorded_condition, date_of_birth, gender, education_years, apoe4_allele_count, contact_phone, baseline_date, trajectory_classification, clinical_history, medications, allergies, care_plan, change_note | — |
| patient_revisions | own patients | — (written only by the SECURITY DEFINER trigger) | — (append-only) | — |
| visits | own patients | own patients (clinical columns + created_by) | own patients: date, code, scores, notes, correction_reason (required by the trigger for any change) | — |
| visit_revisions | own patients' visits | — (written only by the SECURITY DEFINER trigger) | — (append-only) | — |
| follow_up_flags | own patients | own patients | reason, resolved_at, resolved_by_doctor_id | — |
| reports | own patients | own patients | delivery_status, delivery_confirmed_at | — |
| audit_events | own | own | — | — |
| prediction_runs | own patients | own patients | status, completed_at, error_message | — |
| prediction_input_* / predictions | own runs | own runs | — | — |
| roster_policy, model_versions, model_features, model_horizon_calibrations | all | — | — | — |
| identity_migration_log (0005) | — (no website access; owner and `replica_backup` only) | — | — (append-only) | — |

Owner-only operations, which never run through the website:

- migrations;
- one-time roster provisioning (`replica_clinic_roster.sql`) and the one-time revision-5 relabelling (`migrate_to_replica_clinic.sql`);
- sign-in activation and administrator password resets;
- model registration and verification;
- restores.

Backups run as the read-only `replica_backup_login` (operations.md).

## 6. Persistence

- There is **no reset script** and no scheduled data job. `replica_clinic_roster.sql` refuses to run on a non-empty database, and `migrate_to_replica_clinic.sql` refuses a second run.
- **Clinical and project records are never deleted.** Every clinical and project table refuses `DELETE` and `TRUNCATE` for every role.
- **Technical records have retention** (D27): sessions are removed 30 days after expiry or revocation by `purge_stale_sessions()`, the only delete path in the schema. Other retention rules are in operations.md §4.
- Removing data would need a deliberate, reviewed migration that drops the guard triggers. It can't happen through the website.
- **Backups:** Neon keeps only **6 hours** of history on this project. Daily encrypted `pg_dump` backups are kept outside Neon, and restores go into a new database (D25, [operations.md](operations.md)).

## 7. Tests to run after implementation

All of these use the `replica_app` role and only the REPLICA Clinic roster (fictional research data). Each test is expected to be **denied**, except the last two. Dr. A is Dr. Ahmed Alharbi (`ahmed.alharbi@replica.com`, patients REP-0001…REP-0010); Dr. B is Dr. Sara Alqahtani (`sara.alqahtani@replica.com`, REP-0011…REP-0020).

| # | Attempt (as Dr. A) | Backend result | Database result (if the backend were bypassed) |
|---|---|---|---|
| 1 | `POST /patients/new` | 404 (route removed) | `INSERT INTO patients` → permission denied |
| 2 | Delete patient REP-0001 | No route | `DELETE FROM patients` → permission denied |
| 3 | Reassign REP-0001 to Dr. B | Field ignored | `UPDATE patients SET doctor_id` → permission denied, and the trigger also blocks it |
| 4 | Change REP-0001's reference | Field ignored | `UPDATE patients SET reference` → permission denied |
| 5 | Open `/patient?patient=<id of REP-0011>` | 404 | `SELECT` returns 0 rows (RLS) |
| 6 | Add a visit to REP-0011 | 400 or 404 | RLS `WITH CHECK` fails, and the ownership trigger also blocks it |
| 7 | Resolve or flag REP-0011 | 404 | RLS denies |
| 8 | View or download Dr. B's report | 404 | 0 rows |
| 9 | `INSERT INTO doctors` | No route | Permission denied, and the roster guard also blocks it |
| 10 | `SET LOCAL replica.roster_provisioning = 'on'` then `INSERT INTO patients` | n/a | Still permission denied (privileges are the boundary) |
| 10a | Delete own report, visit, flag or session | No route | Permission denied. As the owner role, `no_delete_guard` still refuses. |
| 10b | `TRUNCATE` any table (owner role) | n/a | Refused by the statement-level guard |
| 10c | Sign out, then reuse the old cookie | Redirect to sign-in | The session row still exists, with `revoked_at` set |
| 10d | Correct a visit's CDR-SB **without** a reason | 400 "A reason is required…" | `check_violation`; nothing changes |
| 10e | Correct a visit **with** a reason | **Allowed** | The visit is updated, a `visit_revisions` row holds the old values, and `correction_reason` is NULL again |
| 10f | `INSERT INTO visit_revisions` or `UPDATE visit_revisions` directly | No route | Permission denied, and `no_update_guard` refuses the update |
| 10g | Correct Dr. B's visit while signed in as Dr. A | 404 | RLS hides the visit, and the trigger's ownership check also fails |
| 10h | Edit a clinical detail (e.g. medications) of own patient | **Allowed** | Patient updated; a `patient_revisions` row lists `medications` with the old value |
| 10i | Sign in with an administrator-issued temporary password, then open a patient | Redirect to the forced password change | RLS returns 0 patient rows until the password is changed |
| 10j | Sign in after the temporary password expired | Refused | Session insert refused by policy |
| 10k | `SELECT password_hash FROM doctors` as the website role | n/a | Permission denied |
| 10l | `SELECT purge_stale_sessions()` | n/a | Removes only sessions that ended more than 30 days ago |
| 11 | Edit REP-0001's medications, add a visit, resolve a flag | **Allowed**; persists after restart | **Allowed** |
| 12 | `SELECT * FROM roster_violations()` (owner) after all of the above | n/a | **Empty**: the roster is unchanged |

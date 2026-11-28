# REPLICA — Website requirements analysis

> **Revision 5 note:** this is a historical analysis of the original website. The identifiers and the demo described here were superseded in revision 5: the roster is now the REPLICA Clinic roster in the database `replica_clinic` (renamed from `replica_synthetic`), with `@replica.com` logins and `REP-####` patient references. See [data-provenance.md](data-provenance.md) and `migrations/0005_clinic_identity.up.sql`.

> **Revision 2 note:** this analysis of the website is unchanged and still valid. New requirements change two things:
>
> - **The demo** becomes 5 fixed demo doctors × 10 patients in a separate `replica_synthetic` database. The website currently creates a throwaway account with 12 patients per browser (issue I8).
> - **Revision 3:** the 5 doctors sign in individually to a **fixed roster**. They can't create, delete or reassign patients, or see other doctors' patients. All changes persist. "Explore demo" and "Add patient" are to be removed when the website is ported ([access-control.md](access-control.md)).
> - **The forecast panel** is now specified from the notebook's model. It needs education and APOE ε4, which the website doesn't collect (issue I4).
>
> See [model-integration.md](model-integration.md) and [decisions-and-questions.md](decisions-and-questions.md).

**Status:** analysis only. No website files were modified.
**Source analysed:** `website/REPLICA/` (24 files, ~1,970 lines; Node.js 24, no npm dependencies, SQLite via `node:sqlite`).
**Date:** 2026-11-12

## 1. What the website is

REPLICA is a clinician workspace for patients with **MCI or Alzheimer's disease**. Doctors use it to:

1. keep a patient record that is shown by an identification code, not by name;
2. record dated, observed assessments (CDR domain boxes → CDR-SB, plus optional MMSE, ADAS-Cog 13, FAQ, NPI);
3. look at the observed CDR-SB trajectory over time;
4. mark patients for follow-up review;
5. create report snapshots they can view, print or download.

It also has a forecast panel for 6, 12 and 24 months. It shows "Not available" until a model is connected and verified.

The app ships with an SQLite schema in `store.mjs`, and its README says it should be ported to a production database: *"port the schema in store.mjs and the parameterized queries in server.mjs to your database, retaining the doctor ownership checks"*.

## 2. User roles

| Role | Status in website | Evidence |
|---|---|---|
| **Doctor (clinician)** | Active. The only authenticated role. Accounts are created by an admin CLI, not self sign-up. | `add-doctor.mjs`, `server.mjs` `/sign-in` |
| **Demo doctor** | Active. A temporary account with fictional data that is thrown away. Today it lives in a *separate* SQLite file. | `demo-session.mjs` |
| **Caregiver** | Not implemented. The UI shows "Coming soon" and the FAQ says caregivers have no data access. | `views.mjs` `/caregiver`, `/sign-in` role switch |
| **Administrator** | Only implied by the CLI. There is no admin UI or admin table. | `add-doctor.mjs` |

**Access rule (confirmed):** each doctor sees only their own patients. Every query joins through `patients.doctor = signed-in doctor`.

## 3. Pages, forms and data flows

| Route | Purpose | Reads | Writes (POST) |
|---|---|---|---|
| `/sign-in` | Doctor login (email + password). Includes a role switch whose caregiver option is a stub. | doctors | sessions (insert, delete stale ones) |
| `/sign-out` | Logout | — | sessions (delete) |
| `/welcome` | Greeting plus patient count and flag count | patients, patient_flags | — |
| `/workspace` | Overview: patient table, counts by trajectory and condition, rapid-decline list, draft reports | patients (+ latest CDR-SB), flags, reports | — |
| `/patients` | Patient directory with search (filtered in the browser) | patients | — |
| `/patients/new` | Add patient | — | patients |
| `/patients/edit` | Edit patient. Baseline date may not be later than the first visit. | patients, visits | patients |
| `/patient?patient=ID` | Patient folio: trajectory chart, forecast placeholder, details, visit history | patients, visits | — |
| `/assessments` | Six-domain CDR form with running sum and staging band (computed in the browser), plus optional scores and "Record as a visit" | patients | visits |
| `/visits` | Visit list and a quick add form (CDR-SB optional, boxes not required) | visits | visits |
| `/visits/edit` | Correct a visit | visits | visits (update) |
| `/follow-up`, `/flags`, `/flags/remove` | Mark a patient for review (one flag per patient; marking again replaces the reason), remove a flag | patient_flags | patient_flags (upsert / delete) |
| `/reports`, `/reports/new` | Create a text snapshot of the patient record, list reports, delete | reports | reports (insert / delete) |
| `/reports/view/:id`, `/reports/download/:id` | Printable view, `.txt` download | reports | — |
| `/activity` | Latest 100 successful changes | audit | — |
| `/account`, `/account/password`, `/account/sessions` | Profile (name, clinic, specialty), password change, revoke other sessions | doctors | doctors, sessions |
| `/demo/start`, `/demo/reset`, `/demo/exit` | Fictional sandbox | demo DB | demo DB (seed or delete) |
| `/caregiver` | "Coming soon" | — | — |

All writes run inside one transaction (`BEGIN IMMEDIATE` … `COMMIT`), and each successful write adds an `audit` row (`clinical.mjs` `auditAction`).

## 4. Current SQLite schema (as written in `store.mjs`)

| Table | Columns | Notes |
|---|---|---|
| `doctors` | id, name, email UNIQUE, password, clinic, specialty | `password` holds a scrypt `salt:hash` |
| `sessions` | token (holds SHA-256 of the cookie token), doctor, expires (epoch ms) | 8-hour lifetime |
| `patients` | id, doctor, name, reference, condition, history, dob, phone, medications, allergies, care_plan, gender, baseline, trend; UNIQUE(doctor, reference) | `name` is always set equal to `reference` |
| `visits` | id, patient, date, score (0–18), notes, cdr_memory … cdr_care, mmse, adas13, faq, npi_total, created_by, visit_code, created_at | Uniqueness per patient/date is enforced by triggers |
| `followups` | id, patient, date, notes, completed | **Legacy** appointments. No write path is left, and pages no longer show it. |
| `patient_flags` | id, patient UNIQUE, reason, created | Current follow-up concept |
| `reports` | id, patient, title, created (date), content, delivery_status | Snapshot; `delivery_status` is `draft` or `sent` |
| `audit` | id, doctor, action, path, created | Convenience history, not a compliance log |

Weaknesses of the current schema that the PostgreSQL design fixes:

- Almost all optional fields are `TEXT NOT NULL DEFAULT ''`, so "not recorded" and an empty value can't be told apart. Dates are stored as text.
- Patient `name` duplicates `reference`.
- `created_by` is stored as `REAL`.
- Score domains, ranges and the all-or-none rule are only enforced in application code.
- There are no `ON DELETE` rules, and report immutability is only a convention.

## 5. Entities and data requirements (confirmed)

### 5.1 Doctor

- Name: required, ≤150 characters. Email: required, unique, lower-cased, ≤254 characters. Password: 12–128 characters, stored only as a hash. Clinic and specialty: optional, ≤150 characters.
- Sign-in attempts are rate-limited **in memory** (12 attempts per 10 minutes). This is not persisted.

### 5.2 Session

- Random 32-byte token in an HttpOnly cookie. The database stores only `sha256(token)`. Expires after 8 hours.
- Sessions are revoked on sign-out, on "revoke other sessions", and on password change (other sessions only).

### 5.3 Patient

| Field | Rule (source) |
|---|---|
| reference (Patient ID) | required, ≤80 characters, unique per doctor (`server.mjs`) |
| condition | required, ≤150 characters. The overview groups it by text match: "MCI / mild cognitive impairment" or "dementia / alzheimer". |
| dob | optional, valid date, not in the future (Asia/Riyadh) |
| phone | optional, `maxlength=80` in the form |
| baseline | optional, valid date, not in the future, not later than the first visit |
| gender | '', Female, Male, Other, Not recorded |
| trend | '', Stable, Gradual decline, Rapid decline. Labelled "clinician-reviewed", not computed. |
| history, medications, allergies, care_plan | optional free text, ≤8000 characters |

Age is **derived** from date of birth, and "last CDR-SB" is **derived** from visits. Neither should be stored.

### 5.4 Visit / assessment (longitudinal)

| Field | Rule (`assessments.mjs`) |
|---|---|
| date | required, valid, not in the future, not before baseline, **one per patient per date** |
| six CDR boxes | all or none. Values {0, 0.5, 1, 2, 3}; **personal care has no 0.5**. |
| CDR-SB | 0–18 in 0.5 steps. Optional on the quick form. If the six boxes are present it must equal their sum. |
| MMSE | 0–30, whole number |
| ADAS-Cog 13 | 0–85, one decimal place |
| FAQ | 0–30, whole number |
| NPI total | 0–144, whole number |
| visit_code | optional, ≤40 characters |
| notes | optional, ≤8000 characters |
| created_by, created_at | set on insert |

Visits can be corrected (edited). The CDR-SB staging band and global CDR are **not stored**: staging is computed in the browser and global CDR is deliberately not calculated.

### 5.5 Follow-up

- **Current meaning:** a *flag* that marks a patient for clinical review, with a reason of ≤2000 characters. There is at most one flag per patient, and marking again replaces the reason. "Remove flag" deletes the row.
- The legacy `followups` table (dated appointments with completed/reopen) still exists for migration only. The website has no route that writes to it, and the README says it is "no longer displayed as the follow-up workflow".

### 5.6 Report

- Title: ≤150 characters. Created date. `content` is a **frozen text snapshot** of the patient details, every visit's scores, and the report notes. The README says that after a visit correction, *"existing reports keep their saved contents"*.
- `delivery_status`: `draft`, shown as "Not sent". It may only become `sent` once a future delivery integration confirms delivery. No send operation exists today.
- Reports can be deleted.

### 5.7 Activity (audit)

- Stores the action label, request path and timestamp per doctor. The activity page shows the latest 100. The README says it is *"not a compliance audit system"*.

### 5.8 Forecast / AI model (planned, not implemented)

- Horizons are **6, 12 and 24 months**. A forecast needs **at least two scored visits**.
- The README says to keep *"observed visits distinct from any future predictions"*.
- The FAQ says model accuracy and interval coverage must be verified before forecasts are released.
- The FAQ lists the data a doctor must enter: *visit date and CDR-SB, MMSE, ADAS-Cog 13, FAQ*. This hints at model inputs but is **not a model contract**.
- The README says model integration should be *"a separate service or module"*.

### 5.9 Demo sandbox

- Uses the same schema in a **physically separate** database. Demo doctors use `@synthetic.invalid` emails and expire with their session.
- Each demo seeds 12 fictional patients, 56 visits, 6 reports and 5 flags. Demo records must never mix with clinical records.

## 6. Out of scope — not supported by the website

The following were **not** designed, because the website has no requirement for them:

- caregiver accounts and caregiver–patient links;
- appointments and scheduling;
- prescriptions or structured medication and allergy lists;
- file attachments;
- shared clinical teams;
- MFA and password recovery;
- persisted login rate-limit counters;
- report delivery recipients.

Each is listed as a question in [decisions-and-questions.md](decisions-and-questions.md) where relevant.

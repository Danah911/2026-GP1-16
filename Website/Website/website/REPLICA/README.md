# REPLICA

REPLICA is a clinical workspace for organizing patient history and tracking observed CDR-SB scores over time. It stores its records in PostgreSQL (Neon). The schema, row-level security and record-history rules live in the database, in `../../database-design/migrations` and `../../database-design/access-control.md`.

## Database connection

The website connects as **`replica_app_login`**, a login role created by a project administrator with SQL (`database-design/operations.md` §1). It is a member of the group role `replica_app` and nothing else.

- Put the connection string in `.env` (copy `.env.example`) or the hosting provider's secret settings. **Never commit it.** Use the pooled endpoint with `sslmode=require`.
- The deployment points at the `replica_clinic` database (REPLICA Clinic): five doctors (`ahmed.alharbi@replica.com`, `sara.alqahtani@replica.com`, `khalid.alotaibi@replica.com`, `nora.alghamdi@replica.com`, `faisal.almutairi@replica.com`), each with ten fixed patients (REP-0001 to REP-0050). These records are fictional research data; see `database-design/data-provenance.md`. The `neondb` database is reserved for real clinical records.
- At start-up the server **refuses to run** if the login can bypass row-level security (superuser, `BYPASSRLS`, or a role created in the Neon console) or cannot act as `replica_app`. The owner role fails this check.

Each request runs in one transaction on one pooled connection:

1. `SET LOCAL ROLE replica_app`.
2. `set_config('replica.current_doctor_id', …, true)` for the signed-in doctor.
3. The queries.
4. `COMMIT`.

Both settings end with the transaction, so nothing carries over to the next user of a pooled connection. Doctor ownership is enforced by row-level security in the database, in addition to the checks in this code.

## Run

Use Node.js 24 or newer. From this directory:

```powershell
npm install
npm start
```

Then open http://127.0.0.1:8791.

**Accounts.** Doctors can't be created from the website. Administrators use `npm run admin -- <command>` (`admin/replica-admin.mjs`) to:
- create the login roles;
- activate or reset a doctor;
- run the L3 and pooling checks.

The tool takes secrets only at hidden prompts. See `database-design/phase-d-runbook.md`. The doctor signs in with the temporary password (valid 72 hours) and must choose a new one before any patient data is shown.

## Tests

Run `npm test` to exercise the workflows and access boundaries against the real migrations. The test uses PGlite, an in-process PostgreSQL, so no server, credentials or network are used. Every account and record in the test is a throwaway fixture. The website still acts through `SET LOCAL ROLE replica_app`, so row-level security applies exactly as on Neon. Set `REPLICA_MIGRATIONS_DIR` if the migrations are not at `../../database-design/migrations`.

## Source layout

- `server.mjs` routes requests, validates forms, handles sessions and the forced password change, and wraps each request in a transaction.
- `store.mjs` holds the PostgreSQL pool, the transaction helper, the start-up role check, and the password and session hashing.
- `clinical.mjs` and `assessments.mjs` hold the patient and visit queries. `views.mjs` renders the public pages, the welcome screen and the workspace shell; `clinical-pages.mjs` and `workspace-pages.mjs` render the workspace pages.
- `viz.mjs` builds the server-rendered SVG visuals (sparklines, CDR-SB scale, gauges, monthly columns, stacked bars, forecast ranges) and the cohort arithmetic behind them. `icons.mjs` holds the stroke icons.
- `public/` contains the stylesheets, browser code and logo. `style.css` and `interface.js` serve the landing and sign-in pages; `workspace.css` and `workspace.js` are loaded only after sign-in (interactive trajectory chart, patient filters and sorting, tabs, live CDR-SB gauge).

## Workspace experience

Sign-in leads to a full-screen welcome page (`/welcome`), then to the overview (`/workspace`).

- **Overview:** summary strip, a patient ledger (CDR-SB history, position on the 0–18 scale, change per year, last visit) with filters and sorting, a “Needs attention” column (open follow-ups, largest recorded increase, patients without a visit in six months), cohort composition, visit rhythm and draft reports.
- **Patient record:** latest CDR-SB, MMSE, ADAS-Cog 13 and FAQ with change since the previous visit; an interactive trajectory chart for each measure (hover or arrow keys for exact values) with the forecast and its 90% interval; the CDR domain profile per visit; clinical context; visits, full record and record history in tabs.
- Every figure is calculated from recorded values only. CDR-SB bands follow O'Bryant et al. (2008) and are shown as shading, never as a diagnosis. Pages work without JavaScript; animation respects reduced-motion settings.

## Record rules

These rules are enforced by the database.

- **Fixed roster.** The patients are pre-assigned. Doctors can't add, delete or reassign patients, or see another doctor's patients.
- **Nothing clinical is deleted.**
  - Patient edits keep the previous values, the changed fields and an optional change note in the record history.
  - Visit corrections require a reason and keep the previous values.
  - Follow-up flags are marked reviewed, not removed.
  - Reports are permanent snapshots.
- **Sessions.** Sign-out and "revoke other sessions" mark sessions as revoked. Expired sessions are purged 30 days after they end.
- **Activity.** The activity page lists the last 100 successful changes. It is a convenience history, not a compliance audit.

## Deployment

For an HTTPS reverse proxy, set:
- `NODE_ENV=production`
- `PUBLIC_ORIGIN=https://your-hostname`
- the internal `PORT`

Set `BIND_HOST` only to the interface your proxy needs. Production requires an HTTPS origin and enables Secure cookies.

Backups use `pg_dump` with the read-only backup role (`database-design/operations.md`). Before storing real clinical records, verify hosting, TLS, rate limiting at the proxy, backups with a tested restore, and the institutional privacy requirements.

Not implemented:
- MFA
- e-mail verification and recovery
- shared clinical teams
- caregiver access (shows Coming Soon)
- forecasting: the prediction tables exist, but no verified model is registered

## Assessments

`/assessments` records the six CDR domains, a running sum and research staging bands. Personal care omits 0.5. Global CDR is not calculated.

The app and the database both validate new visits:
- all-or-none box scores, and a CDR-SB total equal to the box sum;
- score ranges and precision;
- the date is not in the future and not before the baseline;
- doctor ownership;
- one visit per patient per date.

Blank optional scores are stored as NULL. Trajectory labels are clinician-reviewed selections, not automatic diagnoses.

CDR descriptors were supplied in the user specification. Review the CDR instrument's licensing and training requirements before institutional distribution. Staging reference: https://pubmed.ncbi.nlm.nih.gov/18695059/

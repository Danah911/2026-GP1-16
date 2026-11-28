# REPLICA · Phase D runbook: login roles, doctor activation, live checks

**For:** the two database team members acting as administrators (decision B2).
**Status:** Ready to run. Nothing in this runbook has been executed yet. Phase D needs your approval.
**Scope:**
- the website login role;
- tests L3 and the L12 pooling part;
- activating the five REPLICA Clinic doctors;
- the first end-to-end sign-in.

**Out of scope:**
- the backup login and L11, which wait for B3 (§8);
- anything on the **production** branch, which needs separate approval.

**Rules for the whole runbook:**
- Never send a password or a connection string by chat, e-mail or screenshot, and never put one in a file in the repository.
- Generate every password in a password manager and paste it only into the hidden prompts below.
- If any check prints `FAIL` or `Stopped:`, **stop**. Record the output and report it before doing anything else.

## 0. Before you start

| Item | Value / action |
|---|---|
| Machine | Node.js 24 or newer (this machine has 26.13.1). In `website/REPLICA`, run `npm install` once. |
| Tool | `npm run admin -- <command>`, run in `website/REPLICA`. It asks for every secret at a hidden prompt, and asks you to type the database name before any change. |
| Owner connection string | Neon console → project **Replica** → branch → **Connect** → role `neondb_owner`, database `replica_clinic`, **pooling off** (direct endpoint). Copy it to your clipboard only; don't save it. |
| Branches | Run every step on the **rehearsal** branch first (`br-blue-silence-bahzhqpm`, disposable). Then repeat on **development** (`br-sweet-bonus-baolodh6`). Roles belong to a branch, so each branch gets its own login role and its own password. |
| Endpoint check | The tool prints the endpoint ID (`ep-…`). In the Neon console, confirm it is the compute of the branch you intend before you type the database name. |
| Precondition | Revision 5 is applied on the branch: the database is named `replica_clinic`, migration 0005 is in place, and the identities are relabelled. This was done on rehearsal and development on 2026-11-12 (identity-migration-report.md). |

**Why the rehearsal branch first:** sign-in tests and the end-to-end workflow write permanent records. Nothing clinical is ever deleted, by design. Practising on the disposable branch keeps test entries out of development.

## 1. D1: create the website login role

```powershell
npm run admin -- create-login-role replica_app_login
```

**Prompts:**
1. The owner connection string.
2. The database name, to confirm.
3. The new role password, twice. Use at least 20 random characters with three or more character types. Neon requires about 60 bits of entropy.

**What the tool does:**
- runs `CREATE ROLE replica_app_login LOGIN NOINHERIT PASSWORD …` and `GRANT replica_app TO replica_app_login WITH INHERIT TRUE, SET TRUE`;
- checks the result.

Neon only accepts passwords in plain text inside the SQL statement. The statement travels over TLS, and the tool never prints or stores it.

**Expected output (L3, attributes):** 5 lines of `PASS`, then `All checks passed.`

| Check | Expected |
|---|---|
| can log in | PASS |
| not superuser / BYPASSRLS / CREATEROLE / CREATEDB / REPLICATION | PASS |
| not a member of `neon_superuser` | PASS |
| NOINHERIT | PASS |
| only membership is `replica_app` (INHERIT, SET) | PASS |

**Never create this role in the Neon console, CLI or API.** Those roles join `neon_superuser`, which bypasses row-level security, and the website refuses to start with them.

## 2. Build the website connection string

1. Neon console → **Connect** → role `replica_app_login`, database `replica_clinic`, **pooling on**. Copy the host name.
2. Build: `postgresql://replica_app_login:<password>@<pooled-host>/replica_clinic?sslmode=require`
   - **Percent-encode the password** if it contains `@ : / ? # [ ] %` or a space (for example `@` → `%40`, `#` → `%23`).
3. Store it where it will be used, and nowhere else:
   - **Local check (this runbook):** copy `website/REPLICA/.env.example` to `.env` and set `DATABASE_URL`. `.env` is git-ignored. Delete it, or move it into the server's secret store, when you finish.
   - **Server:** the hosting provider's secret or environment settings.

> **Treat `DATABASE_URL` as a master key.** The website login may act as any doctor. The website sets the doctor only after verifying that doctor's session (access-control.md), so anyone holding this string can read every record in the database. Keep it server-side only.

## 3. L3: behaviour of the website login

```powershell
npm run admin -- check-app-login
```

Uses `DATABASE_URL` from `.env`. **Expected: 13 lines of `PASS`.** Everything runs inside a transaction that is rolled back.

| # | Check | Expected |
|---|---|---|
| 1 | connected as `replica_app_login` | PASS |
| 2 | not a superuser | PASS |
| 3 | acts as `replica_app` (USAGE) | PASS |
| 4 | can `SET ROLE replica_app` | PASS |
| 5–7 | no doctor set: 0 patients, visits, reports visible | PASS |
| 8 | cannot read password hashes | PASS (42501) |
| 9 | cannot delete visits | PASS (42501) |
| 10 | cannot truncate sessions | PASS (42501) |
| 11 | cannot create doctors | PASS (42501) |
| 12 | cannot create patients | PASS (42501) |
| 13 | not-activated doctor: session refused | PASS (42501) |

Check 13 runs only while at least one doctor is still not activated, so run this before §5.

Optional owner-side re-check: `npm run admin -- check-login-role replica_app_login`.

## 4. L12: pooling

```powershell
npm run admin -- check-pooling
```

**What it does:**
1. Runs 20 concurrent read-only transactions through the pooled endpoint. Each switches to `replica_app` and sets its own (non-existent) doctor ID.
2. Opens 20 more transactions to confirm that nothing carried over.

**Expected: 2 lines of `PASS`.** This completes L12; the performance part already passed in Phases A and C.

## 5. D2: activate one doctor first

```powershell
npm run admin -- activate-doctor --email ahmed.alharbi@replica.com --admin "<your name>"
```

**Prompts:** the owner connection string, the database name, then the temporary password twice (16+ random characters, three or more character types).

**What the database does:**
- marks the account as **must change password**;
- sets the temporary password to expire after **72 hours**;
- writes an activity entry.

**Expected output:** `temporary password set; … expires <date time> (Riyadh time)`.

Deliver the temporary password **privately**: in person, or a password-manager share, never in the same message as the e-mail.

**Refusals mean nothing changed:**
- "already activated": the account was activated before;
- "acts as the website": you pasted the website's connection string instead of the owner's.

## 6. End-to-end website check (doctor A)

1. In `website/REPLICA`, run `npm start`. The expected log line is `REPLICA running at http://127.0.0.1:8791 (database replica_clinic, role replica_app_login)`.
   - If it says **"Refusing to start"**, the connection is not the website login. Stop and report it.
2. Open http://127.0.0.1:8791 and sign in as `ahmed.alharbi@replica.com` with the temporary password.
   - **Expected:** the "Choose a new password" page. Any other address redirects back to it.
3. Set a new password (12–128 characters). **Expected:** the welcome page, then exactly the 10 patients `REP-0001 … REP-0010`.
4. Check on the **rehearsal branch only**, because these create permanent records:
   - Edit one patient's medication with a change note. The note appears under **Record history**.
   - Correct one visit. It is refused without a reason and accepted with one. The previous values appear under **Correction history**.
   - Flag a patient, then **Mark reviewed**. The flag moves to **Reviewed flags**.
   - Create a report, then view and download it.
   - **Activity** lists these changes.
5. On **development**, only do steps 2–3 plus browsing; don't create test records.
6. Sign out. Reopening `/workspace` should redirect to sign-in.

## 7. D3: activate the remaining doctors

Repeat §5 for `sara.alqahtani@replica.com`, `khalid.alotaibi@replica.com`, `nora.alghamdi@replica.com` and `faisal.almutairi@replica.com`. Use a different temporary password for each doctor.

Run `check-app-login` (§3) **before** the last activation, while check 13 still has an unactivated account to test.

**Reset (operations.md §3):** after the out-of-band identity check, run:

```powershell
npm run admin -- reset-doctor-password --email <e-mail> --admin "<your name>" --ticket <request reference>
```

This sets a new temporary password, revokes all of that doctor's sessions, and logs the reset.

## 8. Later, after B3: backup login and L11

- Create the backup login: `npm run admin -- create-login-role replica_backup_login`. Store its password only on the backup host.
- Install the PostgreSQL 18 client tools (`pg_dump`, `pg_restore`, `psql`) on the backup host.
- Run L11 as described in operations.md §5–6, on a scratch branch.

## 9. If something goes wrong

| Situation | Action |
|---|---|
| A check prints FAIL, or the website refuses to start | Stop. Keep the output and report it. Don't retry with a different role. |
| A login role password may have leaked | `npm run admin -- rotate-login-password replica_app_login`, then update the secret store and restart the website. |
| A doctor's temporary password may have leaked | Reset it (§7). This revokes all of that doctor's sessions. |
| The wrong role was created, or the role must be removed | `DROP ROLE replica_app_login` as the owner. This needs **explicit approval**: it is destructive and disconnects the website. |
| A doctor must be disabled | As the owner, `UPDATE doctors SET password_hash = NULL WHERE email = …`. The trigger clears the temporary-password state, and the website rejects that doctor's sessions immediately. |

## 10. Record sheet

Fill in one row per step and per branch.

| Date | Operator | Branch | Step | Result (PASS / FAIL + note) |
|---|---|---|---|---|
| | | rehearsal | §1 D1 create login role | |
| | | rehearsal | §3 L3 behaviour (13) | |
| | | rehearsal | §4 L12 pooling (2) | |
| | | rehearsal | §5–6 activate + end-to-end | |
| | | development | §1 D1 | |
| | | development | §3 L3 | |
| | | development | §4 L12 pooling | |
| | | development | §5–6 activate doctor A + sign-in | |
| | | development | §7 remaining 4 doctors | |

## Appendix: how the tooling was verified (2026-11-12)

`npm test` in `website/REPLICA` runs two tests on PGlite, an in-process PostgreSQL. Both pass. The role layout mirrors Neon: a non-superuser owner with CREATEROLE runs the migrations and holds only an ADMIN membership in `replica_app`.

**Admin tools test:**
- password rules; create, duplicate refusal and rotate;
- a password containing a quote;
- the L3 attribute checks for both login roles;
- activation: forced change, 72-hour expiry, activity entry, once only;
- reset: sessions revoked, activity entry;
- refusal to run through the website role;
- all 13 L3 behaviour checks as `replica_app_login`;
- the pooling check.

**Website smoke test:** full doctor workflows and access boundaries.

**Not yet verified:** the tools against Neon itself. That is this runbook.

-- =============================================================================
-- REPLICA · Migration 0001 · Core clinical schema
-- STATUS: PROPOSED (revision 3.1) — NOT APPLIED. Do not run until the design is approved.
-- Target: Neon project "Replica", branch "development", PostgreSQL 18, schema "public".
--         Apply identically to BOTH databases: "neondb" (clinical) and "replica_synthetic" (persistent synthetic project records).
--         Both are currently empty / not yet created.
-- Source of requirements: website/REPLICA/store.mjs, server.mjs, clinical.mjs,
--         assessments.mjs, views.mjs, clinical-pages.mjs (see ../website-analysis.md).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Shared helpers
-- -----------------------------------------------------------------------------

-- The website defines "today" in the Asia/Riyadh time zone (clinical.mjs: today()).
-- Used by validation triggers in 0002 for "not in the future" rules.
CREATE FUNCTION replica_today() RETURNS date
LANGUAGE sql STABLE
AS $$ SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date $$;

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- -----------------------------------------------------------------------------
-- doctors — clinician accounts (provisioned by the add-doctor CLI; no self sign-up)
-- -----------------------------------------------------------------------------
CREATE TABLE doctors (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_type   text        NOT NULL DEFAULT 'clinical',
  display_name   text        NOT NULL,
  email          text        NOT NULL,
  password_hash  text,
  -- Password lifecycle (D26). Set by the 0002 trigger, never directly by the website:
  --   administrator activation/reset -> change required, temporary password expires after 72 h;
  --   doctor's own change            -> requirement cleared.
  password_change_required boolean     NOT NULL DEFAULT false,
  password_expires_at      timestamptz,
  password_changed_at      timestamptz,
  clinic         text,
  specialty      text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT doctors_email_key           UNIQUE (email),
  CONSTRAINT doctors_password_expiry_chk CHECK (password_expires_at IS NULL OR password_change_required),
  CONSTRAINT doctors_password_state_chk  CHECK (password_hash IS NOT NULL OR NOT password_change_required),
  -- 'synthetic' accounts may only exist in the replica_synthetic database and 'clinical'
  -- accounts only elsewhere (enforced by trigger in 0002, decision D11).
  CONSTRAINT doctors_account_type_chk    CHECK (account_type IN ('clinical', 'synthetic')),
  CONSTRAINT doctors_display_name_chk    CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 150),
  -- Website lower-cases and trims e-mail before storing and before lookup.
  CONSTRAINT doctors_email_normalized_chk CHECK (email = lower(btrim(email))),
  CONSTRAINT doctors_email_format_chk    CHECK (char_length(email) <= 254 AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  -- Hash format is owned by the application (currently "salt:scrypt" hex).
  -- Kept scheme-agnostic so the hashing algorithm can change without a migration.
  CONSTRAINT doctors_password_hash_chk   CHECK (char_length(password_hash) BETWEEN 32 AND 512),
  CONSTRAINT doctors_clinic_chk          CHECK (clinic    IS NULL OR char_length(btrim(clinic))    BETWEEN 1 AND 150),
  CONSTRAINT doctors_specialty_chk       CHECK (specialty IS NULL OR char_length(btrim(specialty)) BETWEEN 1 AND 150)
);

COMMENT ON TABLE  doctors IS 'Clinician accounts. Each doctor owns their patients; no shared teams yet.';
COMMENT ON COLUMN doctors.account_type IS 'clinical = real account (clinical database only); synthetic = persistent fictional project account (replica_synthetic database only).';
COMMENT ON COLUMN doctors.password_hash IS 'Application-generated password hash; never plaintext. NULL = sign-in not yet activated (set by an administrator, never by a seed file).';

-- -----------------------------------------------------------------------------
-- sessions — server-side sessions; only the SHA-256 hash of the cookie token is stored
-- -----------------------------------------------------------------------------
CREATE TABLE sessions (
  token_hash  text        PRIMARY KEY,
  doctor_id   bigint      NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  -- Sign-out, "revoke other sessions", password changes and resets set this.
  -- Sessions are technical records: purged 30 days after expiry/revocation (D27).
  revoked_at  timestamptz,

  CONSTRAINT sessions_token_hash_chk CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT sessions_expiry_chk     CHECK (expires_at > created_at),
  CONSTRAINT sessions_revoked_chk    CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

-- Active-session lookups (revoke others, password change) per doctor.
CREATE INDEX sessions_doctor_active_idx ON sessions (doctor_id) WHERE revoked_at IS NULL;
-- Retention cleanup (purge_stale_sessions, 0004).
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

COMMENT ON TABLE  sessions IS 'Sign-in sessions (8-hour lifetime set by the app). Stores SHA-256(token), never the token. Valid while revoked_at IS NULL AND expires_at > now(). Technical record: removed 30 days after expiry or revocation (D27).';

-- -----------------------------------------------------------------------------
-- patients — one record per patient, owned by exactly one doctor
-- -----------------------------------------------------------------------------
CREATE TABLE patients (
  id                         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id                  uuid        NOT NULL DEFAULT gen_random_uuid(),
  doctor_id                  bigint      NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  reference                  text        NOT NULL,
  recorded_condition         text        NOT NULL,
  date_of_birth              date,
  gender                     text,
  -- Static covariates required by the GRU-ODE-Bayes model (model_config.json static_order).
  -- NULL = unknown -> sent to the model with mask 0. Not yet collected by the website (issue I4).
  education_years            smallint,
  apoe4_allele_count         smallint,
  contact_phone              text,
  baseline_date              date,
  trajectory_classification  text,
  clinical_history           text,
  medications                text,
  allergies                  text,
  care_plan                  text,
  -- Write-only, optional: a note explaining an edit. The 0002 trigger moves it into
  -- patient_revisions and clears it, so it is always NULL at rest (D28).
  change_note                text,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT patients_change_note_at_rest_chk CHECK (change_note IS NULL),
  -- Patient ID / identification code is unique within a doctor's workspace.
  CONSTRAINT patients_public_id_key        UNIQUE (public_id),
  CONSTRAINT patients_doctor_reference_key UNIQUE (doctor_id, reference),
  CONSTRAINT patients_reference_chk        CHECK (reference = btrim(reference) AND char_length(reference) BETWEEN 1 AND 80),
  CONSTRAINT patients_education_chk        CHECK (education_years BETWEEN 0 AND 30),
  CONSTRAINT patients_apoe4_chk            CHECK (apoe4_allele_count BETWEEN 0 AND 2),
  CONSTRAINT patients_condition_chk        CHECK (char_length(btrim(recorded_condition)) BETWEEN 1 AND 150),
  CONSTRAINT patients_gender_chk           CHECK (gender IN ('Female', 'Male', 'Other', 'Not recorded')),
  CONSTRAINT patients_trajectory_chk       CHECK (trajectory_classification IN ('Stable', 'Gradual decline', 'Rapid decline')),
  CONSTRAINT patients_phone_chk            CHECK (contact_phone    IS NULL OR char_length(btrim(contact_phone))    BETWEEN 1 AND 80),
  CONSTRAINT patients_history_chk          CHECK (clinical_history IS NULL OR char_length(btrim(clinical_history)) BETWEEN 1 AND 8000),
  CONSTRAINT patients_medications_chk      CHECK (medications      IS NULL OR char_length(btrim(medications))      BETWEEN 1 AND 8000),
  CONSTRAINT patients_allergies_chk        CHECK (allergies        IS NULL OR char_length(btrim(allergies))        BETWEEN 1 AND 8000),
  CONSTRAINT patients_care_plan_chk        CHECK (care_plan        IS NULL OR char_length(btrim(care_plan))        BETWEEN 1 AND 8000)
);
-- patients(doctor_id) lookups are served by the leading column of patients_doctor_reference_key.

COMMENT ON TABLE  patients IS 'Patient records displayed by identification code (reference). No patient name column by design.';
COMMENT ON COLUMN patients.reference IS 'Clinician-assigned identification code, e.g. RP-2401. Unique per doctor.';
COMMENT ON COLUMN patients.trajectory_classification IS 'Clinician-reviewed selection. NULL = Not classified. Not an automatic diagnosis.';
COMMENT ON COLUMN patients.baseline_date IS 'Must not be later than the first recorded visit (enforced in 0002).';
COMMENT ON COLUMN patients.public_id IS 'Non-sequential identifier for the future API; internal joins use id.';
COMMENT ON COLUMN patients.education_years IS 'Years of formal education (model static covariate "education"). Model was trained on 0–20.';
COMMENT ON COLUMN patients.apoe4_allele_count IS 'Number of APOE e4 alleles, 0–2 (model static covariate "apoe4_count"). Genetic data: sensitive (Q19).';

-- -----------------------------------------------------------------------------
-- patient_revisions — audit history of edits to patient clinical details (D28).
-- One row per edit that changes any editable field, holding the values BEFORE the
-- edit, which fields changed, who, when and an optional note. Written only by the
-- 0002 trigger; append-only. Identity fields (doctor_id, reference) never change (D17).
-- -----------------------------------------------------------------------------
CREATE TABLE patient_revisions (
  id                                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_id                           bigint      NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  revision_number                      integer     NOT NULL,
  changed_by_doctor_id                 bigint      NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  changed_at                           timestamptz NOT NULL DEFAULT now(),
  changed_fields                       text[]      NOT NULL,
  change_note                          text,
  previous_recorded_condition          text        NOT NULL,
  previous_date_of_birth               date,
  previous_gender                      text,
  previous_education_years             smallint,
  previous_apoe4_allele_count          smallint,
  previous_contact_phone               text,
  previous_baseline_date               date,
  previous_trajectory_classification   text,
  previous_clinical_history            text,
  previous_medications                 text,
  previous_allergies                   text,
  previous_care_plan                   text,
  previous_updated_at                  timestamptz NOT NULL,

  CONSTRAINT patient_revisions_number_key UNIQUE (patient_id, revision_number),
  CONSTRAINT patient_revisions_number_chk CHECK (revision_number >= 1),
  CONSTRAINT patient_revisions_fields_chk CHECK (cardinality(changed_fields) >= 1),
  CONSTRAINT patient_revisions_note_chk   CHECK (change_note IS NULL OR char_length(btrim(change_note)) BETWEEN 1 AND 2000)
);
CREATE INDEX patient_revisions_changed_by_idx ON patient_revisions (changed_by_doctor_id);

COMMENT ON TABLE patient_revisions IS 'Append-only edit history of patient clinical details (medications, care plan, history, …).';

-- -----------------------------------------------------------------------------
-- visits — dated, observed assessments (longitudinal record)
-- -----------------------------------------------------------------------------
CREATE TABLE visits (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id             uuid         NOT NULL DEFAULT gen_random_uuid(),
  patient_id            bigint       NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  visit_date            date         NOT NULL,
  visit_code            text,

  -- CDR domain box scores (cdr-domains.json). Personal care has no 0.5 option.
  cdr_memory            numeric(2,1),
  cdr_orientation       numeric(2,1),
  cdr_judgment          numeric(2,1),
  cdr_community         numeric(2,1),
  cdr_home              numeric(2,1),
  cdr_personal_care     numeric(2,1),
  -- CDR Sum of Boxes; may be entered alone (quick visit form) or derived from the six boxes.
  cdr_sb                numeric(3,1),

  -- Optional additional instruments.
  mmse                  smallint,
  adas_cog13            numeric(3,1),
  faq                   smallint,
  npi_total             smallint,

  clinician_notes       text,
  -- Write-only: a correction (UPDATE) must supply a reason here; the 0002 trigger moves it
  -- into visit_revisions and clears it, so it is always NULL at rest (D23).
  correction_reason     text,
  created_by_doctor_id  bigint       NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  created_at            timestamptz  NOT NULL DEFAULT now(),
  updated_at            timestamptz  NOT NULL DEFAULT now(),

  CONSTRAINT visits_public_id_key         UNIQUE (public_id),
  -- One visit per patient per date (website: "uniqueness per patient/date").
  -- Also guarantees the strictly increasing visit times the model requires.
  CONSTRAINT visits_patient_date_key      UNIQUE (patient_id, visit_date),
  CONSTRAINT visits_visit_code_chk        CHECK (visit_code IS NULL OR char_length(btrim(visit_code)) BETWEEN 1 AND 40),
  CONSTRAINT visits_notes_chk             CHECK (clinician_notes IS NULL OR char_length(btrim(clinician_notes)) BETWEEN 1 AND 8000),
  CONSTRAINT visits_correction_reason_at_rest_chk CHECK (correction_reason IS NULL),

  CONSTRAINT visits_cdr_memory_chk        CHECK (cdr_memory        IN (0, 0.5, 1, 2, 3)),
  CONSTRAINT visits_cdr_orientation_chk   CHECK (cdr_orientation   IN (0, 0.5, 1, 2, 3)),
  CONSTRAINT visits_cdr_judgment_chk      CHECK (cdr_judgment      IN (0, 0.5, 1, 2, 3)),
  CONSTRAINT visits_cdr_community_chk     CHECK (cdr_community     IN (0, 0.5, 1, 2, 3)),
  CONSTRAINT visits_cdr_home_chk          CHECK (cdr_home          IN (0, 0.5, 1, 2, 3)),
  CONSTRAINT visits_cdr_personal_care_chk CHECK (cdr_personal_care IN (0, 1, 2, 3)),
  CONSTRAINT visits_cdr_sb_chk            CHECK (cdr_sb BETWEEN 0 AND 18 AND cdr_sb * 2 = trunc(cdr_sb * 2)),

  -- All six domain boxes are recorded together or not at all.
  CONSTRAINT visits_cdr_domains_all_or_none_chk CHECK (
    num_nonnulls(cdr_memory, cdr_orientation, cdr_judgment, cdr_community, cdr_home, cdr_personal_care) IN (0, 6)
  ),
  -- When boxes are present, CDR-SB must be present and equal their sum.
  CONSTRAINT visits_cdr_sb_equals_sum_chk CHECK (
    num_nonnulls(cdr_memory, cdr_orientation, cdr_judgment, cdr_community, cdr_home, cdr_personal_care) = 0
    OR (cdr_sb IS NOT NULL AND cdr_sb = cdr_memory + cdr_orientation + cdr_judgment
                                       + cdr_community + cdr_home + cdr_personal_care)
  ),

  CONSTRAINT visits_mmse_chk       CHECK (mmse       BETWEEN 0 AND 30),
  CONSTRAINT visits_adas_cog13_chk CHECK (adas_cog13 BETWEEN 0 AND 85),
  CONSTRAINT visits_faq_chk        CHECK (faq        BETWEEN 0 AND 30),
  CONSTRAINT visits_npi_total_chk  CHECK (npi_total  BETWEEN 0 AND 144)
);
-- (patient_id, visit_date) lookups and ordering are served by visits_patient_date_key.
CREATE INDEX visits_created_by_doctor_id_idx ON visits (created_by_doctor_id);

COMMENT ON TABLE  visits IS 'Observed clinical assessments. Never stores model output; forecasts live in prediction tables.';
COMMENT ON COLUMN visits.cdr_sb IS 'Observed CDR Sum of Boxes (0–18, 0.5 steps). NULL = not recorded.';
COMMENT ON COLUMN visits.adas_cog13 IS 'ADAS-Cog 13 total (0–85, one decimal place).';

-- -----------------------------------------------------------------------------
-- visit_revisions — audit trail of visit corrections (decision D23).
-- One row per correction, holding the values as they were BEFORE it, who corrected
-- the visit, when, and why. Written only by the 0002 trigger; append-only.
-- The current values stay in visits; the full history is visits + visit_revisions.
-- -----------------------------------------------------------------------------
CREATE TABLE visit_revisions (
  id                          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id                    bigint       NOT NULL REFERENCES visits (id) ON DELETE RESTRICT,
  revision_number             integer      NOT NULL,          -- 1 = first correction
  corrected_by_doctor_id      bigint       NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  corrected_at                timestamptz  NOT NULL DEFAULT now(),
  correction_reason           text         NOT NULL,
  changed_fields              text[]       NOT NULL,
  -- Snapshot of the visit before this correction
  previous_visit_date         date         NOT NULL,
  previous_visit_code         text,
  previous_cdr_memory         numeric(2,1),
  previous_cdr_orientation    numeric(2,1),
  previous_cdr_judgment       numeric(2,1),
  previous_cdr_community      numeric(2,1),
  previous_cdr_home           numeric(2,1),
  previous_cdr_personal_care  numeric(2,1),
  previous_cdr_sb             numeric(3,1),
  previous_mmse               smallint,
  previous_adas_cog13         numeric(3,1),
  previous_faq                smallint,
  previous_npi_total          smallint,
  previous_clinician_notes    text,
  previous_updated_at         timestamptz  NOT NULL,

  CONSTRAINT visit_revisions_number_key UNIQUE (visit_id, revision_number),
  CONSTRAINT visit_revisions_number_chk CHECK (revision_number >= 1),
  CONSTRAINT visit_revisions_fields_chk CHECK (cardinality(changed_fields) >= 1),
  CONSTRAINT visit_revisions_reason_chk CHECK (char_length(btrim(correction_reason)) BETWEEN 1 AND 2000)
);
-- (visit_id, revision_number) lookups use visit_revisions_number_key.
CREATE INDEX visit_revisions_corrected_by_idx ON visit_revisions (corrected_by_doctor_id);

COMMENT ON TABLE visit_revisions IS 'Append-only correction history for visits: prior values, author, time and reason.';

-- -----------------------------------------------------------------------------
-- follow_up_flags — "patient marked for clinical review" (not appointments)
-- -----------------------------------------------------------------------------
CREATE TABLE follow_up_flags (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id              uuid        NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  patient_id             bigint      NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  reason                 text        NOT NULL,
  flagged_by_doctor_id   bigint      NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  flagged_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  resolved_at            timestamptz,
  resolved_by_doctor_id  bigint      REFERENCES doctors (id) ON DELETE RESTRICT,

  CONSTRAINT follow_up_flags_reason_chk          CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
  CONSTRAINT follow_up_flags_resolution_pair_chk CHECK ((resolved_at IS NULL) = (resolved_by_doctor_id IS NULL)),
  CONSTRAINT follow_up_flags_resolution_order_chk CHECK (resolved_at IS NULL OR resolved_at >= flagged_at)
);

-- At most one open flag per patient (website: patient_flags.patient UNIQUE + upsert).
-- Resolved flags are kept as history instead of being deleted (decision D3).
CREATE UNIQUE INDEX follow_up_flags_one_open_per_patient_idx
  ON follow_up_flags (patient_id) WHERE resolved_at IS NULL;
CREATE INDEX follow_up_flags_patient_idx ON follow_up_flags (patient_id, flagged_at DESC);
CREATE INDEX follow_up_flags_flagged_by_idx  ON follow_up_flags (flagged_by_doctor_id);
CREATE INDEX follow_up_flags_resolved_by_idx ON follow_up_flags (resolved_by_doctor_id) WHERE resolved_by_doctor_id IS NOT NULL;

COMMENT ON TABLE follow_up_flags IS 'Patients marked for clinical review. resolved_at IS NULL = currently flagged.';

-- -----------------------------------------------------------------------------
-- reports — immutable text snapshots of a patient record at creation time
-- -----------------------------------------------------------------------------
CREATE TABLE reports (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id              uuid        NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  patient_id             bigint      NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  created_by_doctor_id   bigint      NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  title                  text        NOT NULL,
  content                text        NOT NULL,
  delivery_status        text        NOT NULL DEFAULT 'draft',
  delivery_confirmed_at  timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT reports_title_chk           CHECK (char_length(btrim(title)) BETWEEN 1 AND 150),
  CONSTRAINT reports_content_chk         CHECK (char_length(content) BETWEEN 1 AND 1000000),
  CONSTRAINT reports_delivery_status_chk CHECK (delivery_status IN ('draft', 'sent')),
  -- "sent" is only valid once a delivery integration has confirmed it.
  CONSTRAINT reports_delivery_pair_chk   CHECK ((delivery_status = 'sent') = (delivery_confirmed_at IS NOT NULL))
);

CREATE INDEX reports_patient_created_idx   ON reports (patient_id, created_at DESC);
CREATE INDEX reports_created_by_doctor_idx ON reports (created_by_doctor_id);

COMMENT ON TABLE  reports IS 'Report snapshots. Content is frozen at creation; later visit corrections do not change it.';
COMMENT ON COLUMN reports.delivery_status IS 'draft = Not sent. sent only after a future delivery service confirms delivery.';

-- -----------------------------------------------------------------------------
-- audit_events — convenience activity history (NOT a compliance audit log)
-- -----------------------------------------------------------------------------
CREATE TABLE audit_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doctor_id     bigint      NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  action        text        NOT NULL,
  request_path  text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT audit_events_action_chk CHECK (char_length(btrim(action)) BETWEEN 1 AND 100),
  CONSTRAINT audit_events_path_chk   CHECK (char_length(request_path) BETWEEN 1 AND 200)
);

-- Activity page: latest 100 events for the signed-in doctor.
CREATE INDEX audit_events_doctor_recent_idx ON audit_events (doctor_id, id DESC);

COMMENT ON TABLE audit_events IS 'Successful changes in a doctor account (Activity page). Not immutable; not a compliance audit.';

-- -----------------------------------------------------------------------------
-- roster_policy — the intended size of the fixed doctor/patient roster.
-- One optional row per database, written by the provisioning (seed) script.
-- The numbers live HERE only; no table hard-codes them. roster_violations()
-- (0002) compares the actual roster with this policy.
-- -----------------------------------------------------------------------------
CREATE TABLE roster_policy (
  singleton            boolean     PRIMARY KEY DEFAULT true,
  expected_doctors     smallint    NOT NULL,
  patients_per_doctor  smallint    NOT NULL,
  description          text        NOT NULL,
  established_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT roster_policy_singleton_chk CHECK (singleton),
  CONSTRAINT roster_policy_doctors_chk   CHECK (expected_doctors BETWEEN 1 AND 1000),
  CONSTRAINT roster_policy_patients_chk  CHECK (patients_per_doctor BETWEEN 1 AND 10000),
  CONSTRAINT roster_policy_desc_chk      CHECK (char_length(btrim(description)) BETWEEN 1 AND 500)
);

COMMENT ON TABLE roster_policy IS 'Fixed roster size for this project (e.g. 5 doctors x 10 patients). Checked by roster_violations(), not by per-table constraints.';

-- -----------------------------------------------------------------------------
-- updated_at maintenance
-- -----------------------------------------------------------------------------
CREATE TRIGGER doctors_set_updated_at         BEFORE UPDATE ON doctors         FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER patients_set_updated_at        BEFORE UPDATE ON patients        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER visits_set_updated_at          BEFORE UPDATE ON visits          FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER follow_up_flags_set_updated_at BEFORE UPDATE ON follow_up_flags FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;

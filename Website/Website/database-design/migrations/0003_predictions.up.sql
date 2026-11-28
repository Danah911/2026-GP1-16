-- =============================================================================
-- REPLICA · Migration 0003 · Forecast storage for the GRU-ODE-Bayes model
-- STATUS: PROPOSED (revision 3.1) — NOT APPLIED. Requires 0001 and 0002.
--         Apply to both databases. Registering a model version is a separate
--         step (seed/register_model_version_TEMPLATE.sql) that is BLOCKED until
--         usable trained artifacts exist (see ../model-integration.md, issue I1).
--
-- Interface source: REPLICA.ipynb §10 ReplicaForecaster and REPLICA_Model.zip
-- (model_config.json, replica_model.py):
--   * time-varying channels, in order: cdrsb, mmse, adas13, faq — raw values + 0/1 mask
--   * static covariates, in order: baseline_age, female, education, apoe4_count — raw + 0/1 mask
--   * visit clock: years since the FIRST input visit (days / 365.25), strictly increasing
--   * forecast: from the hidden state after the LAST input visit, delta = 0.5 / 1 / 2 years
--   * output per horizon: mean, sigma (calibrated by sigma_scale[horizon]),
--     90% interval = mean ± z·sigma clipped to the channel's valid range (0–18 for CDR-SB)
--   * calibration is fitted on CDR-SB only -> CDR-SB is the only forecast target
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- model_versions — one trained artifact set (weights + model_config.json)
-- -----------------------------------------------------------------------------
CREATE TABLE model_versions (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model_name             text          NOT NULL,
  version_label          text          NOT NULL,
  architecture           text          NOT NULL DEFAULT 'GRU-ODE-Bayes',
  framework              text          NOT NULL,      -- e.g. 'PyTorch'
  framework_version      text          NOT NULL,      -- from model_config.json library_versions.torch
  hyperparameters        jsonb         NOT NULL,      -- model_config.json "architecture" block
  interval_coverage      numeric(4,3)  NOT NULL,      -- calibration.coverage, e.g. 0.900
  interval_z             numeric(12,10) NOT NULL,     -- calibration.z, e.g. 1.6448536270
  weights_sha256         text          NOT NULL,      -- SHA-256 of gru_ode_bayes.pt
  config_sha256          text          NOT NULL,      -- SHA-256 of model_config.json
  artifact_location      text          NOT NULL,      -- storage path / URI of the artifact folder (no credentials)
  training_data_summary  text          NOT NULL,      -- e.g. 'ADNI release 2026-10-14, 70/10/10/10 patient split'
  validated_population   text,                        -- e.g. 'MCI at index visit, ADNI test patients'
  validation_status      text          NOT NULL DEFAULT 'unverified',
  validated_at           timestamptz,
  validation_summary     text,                        -- MAE / coverage per horizon, reviewer, evidence location
  registered_at          timestamptz   NOT NULL DEFAULT now(),

  CONSTRAINT model_versions_name_version_key UNIQUE (model_name, version_label),
  CONSTRAINT model_versions_artifact_key     UNIQUE (weights_sha256, config_sha256),
  CONSTRAINT model_versions_name_chk         CHECK (char_length(btrim(model_name))    BETWEEN 1 AND 100),
  CONSTRAINT model_versions_version_chk      CHECK (char_length(btrim(version_label)) BETWEEN 1 AND 50),
  CONSTRAINT model_versions_framework_chk    CHECK (char_length(btrim(framework)) BETWEEN 1 AND 50
                                                    AND char_length(btrim(framework_version)) BETWEEN 1 AND 50),
  CONSTRAINT model_versions_hyper_chk        CHECK (jsonb_typeof(hyperparameters) = 'object'),
  CONSTRAINT model_versions_coverage_chk     CHECK (interval_coverage > 0 AND interval_coverage < 1),
  CONSTRAINT model_versions_z_chk            CHECK (interval_z > 0),
  CONSTRAINT model_versions_sha_chk          CHECK (weights_sha256 ~ '^[0-9a-f]{64}$' AND config_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT model_versions_location_chk     CHECK (char_length(btrim(artifact_location)) BETWEEN 1 AND 500),
  CONSTRAINT model_versions_status_chk       CHECK (validation_status IN ('unverified', 'verified', 'retired')),
  CONSTRAINT model_versions_verified_chk     CHECK (validation_status <> 'verified'
                                                    OR (validated_at IS NOT NULL AND validation_summary IS NOT NULL
                                                        AND validated_population IS NOT NULL))
);

COMMENT ON TABLE model_versions IS 'Registered forecasting artifacts. Only verified versions reach clinicians (released_forecasts).';

-- -----------------------------------------------------------------------------
-- model_features — the model's input/output interface (channel_order, static_order,
-- normalization, valid ranges) and how each feature maps to REPLICA columns
-- -----------------------------------------------------------------------------
CREATE TABLE model_features (
  model_version_id    bigint   NOT NULL REFERENCES model_versions (id) ON DELETE CASCADE,
  feature_code        text     NOT NULL,      -- name used in model_config.json, e.g. 'cdrsb'
  feature_role        text     NOT NULL,      -- 'time_varying' (channel) | 'static'
  input_position      smallint NOT NULL,      -- index within channel_order / static_order
  source_mapping      text     NOT NULL,      -- e.g. 'visits.cdr_sb'
  normalization_mean  numeric,
  normalization_std   numeric,
  valid_min           numeric,
  valid_max           numeric,
  is_forecast_target  boolean  NOT NULL DEFAULT false,

  PRIMARY KEY (model_version_id, feature_code),
  CONSTRAINT model_features_position_key   UNIQUE (model_version_id, feature_role, input_position),
  CONSTRAINT model_features_code_chk       CHECK (feature_code ~ '^[a-z][a-z0-9_]{0,49}$'),
  CONSTRAINT model_features_role_chk       CHECK (feature_role IN ('time_varying', 'static')),
  CONSTRAINT model_features_position_chk   CHECK (input_position >= 0),
  CONSTRAINT model_features_mapping_chk    CHECK (char_length(btrim(source_mapping)) BETWEEN 1 AND 200),
  CONSTRAINT model_features_norm_pair_chk  CHECK ((normalization_mean IS NULL) = (normalization_std IS NULL)),
  CONSTRAINT model_features_norm_std_chk   CHECK (normalization_std > 0),
  -- Channels are always normalized; female / apoe4_count are passed raw (mean 0, std 1).
  CONSTRAINT model_features_channel_norm_chk CHECK (feature_role <> 'time_varying' OR normalization_mean IS NOT NULL),
  CONSTRAINT model_features_range_chk      CHECK (valid_min IS NULL OR valid_max IS NULL OR valid_min < valid_max),
  CONSTRAINT model_features_target_chk     CHECK (NOT is_forecast_target
                                                  OR (feature_role = 'time_varying' AND valid_min IS NOT NULL AND valid_max IS NOT NULL))
);

CREATE UNIQUE INDEX model_features_one_target_idx ON model_features (model_version_id) WHERE is_forecast_target;

-- -----------------------------------------------------------------------------
-- model_horizon_calibrations — calibration.sigma_scale_by_horizon_months
-- -----------------------------------------------------------------------------
CREATE TABLE model_horizon_calibrations (
  model_version_id  bigint   NOT NULL REFERENCES model_versions (id) ON DELETE CASCADE,
  horizon_months    smallint NOT NULL,
  sigma_scale       numeric  NOT NULL,

  PRIMARY KEY (model_version_id, horizon_months),
  CONSTRAINT model_horizon_calibrations_horizon_chk CHECK (horizon_months IN (6, 12, 24)),
  CONSTRAINT model_horizon_calibrations_scale_chk   CHECK (sigma_scale > 0)
);

-- -----------------------------------------------------------------------------
-- prediction_runs — one forecast request for one patient
-- -----------------------------------------------------------------------------
CREATE TABLE prediction_runs (
  id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id               uuid        NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  patient_id              bigint      NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  model_version_id        bigint      NOT NULL REFERENCES model_versions (id) ON DELETE RESTRICT,
  requested_by_doctor_id  bigint      NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  status                  text        NOT NULL DEFAULT 'pending',
  -- SHA-256 of the canonical (de-identified) payload sent to the model; supports idempotent API calls.
  request_sha256          text        NOT NULL,
  requested_at            timestamptz NOT NULL DEFAULT now(),
  completed_at            timestamptz,
  error_message           text,

  CONSTRAINT prediction_runs_status_chk     CHECK (status IN ('pending', 'succeeded', 'failed')),
  CONSTRAINT prediction_runs_sha_chk        CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT prediction_runs_completion_chk CHECK ((status = 'pending') = (completed_at IS NULL)),
  CONSTRAINT prediction_runs_order_chk      CHECK (completed_at IS NULL OR completed_at >= requested_at),
  CONSTRAINT prediction_runs_failure_chk    CHECK ((status = 'failed') = (error_message IS NOT NULL)),
  CONSTRAINT prediction_runs_error_len_chk  CHECK (error_message IS NULL OR char_length(error_message) BETWEEN 1 AND 2000)
);

-- The same inputs for the same patient and model are not run twice (unless the earlier attempt failed).
CREATE UNIQUE INDEX prediction_runs_idempotency_idx
  ON prediction_runs (patient_id, model_version_id, request_sha256) WHERE status <> 'failed';
CREATE INDEX prediction_runs_patient_recent_idx ON prediction_runs (patient_id, completed_at DESC);
CREATE INDEX prediction_runs_model_version_idx  ON prediction_runs (model_version_id);
CREATE INDEX prediction_runs_requested_by_idx   ON prediction_runs (requested_by_doctor_id);

COMMENT ON TABLE prediction_runs IS 'Forecast requests. Inputs are snapshotted in prediction_input_* tables; outputs in predictions.';

-- -----------------------------------------------------------------------------
-- Input provenance: exactly what the model saw
-- -----------------------------------------------------------------------------
CREATE TABLE prediction_input_visits (
  prediction_run_id  bigint       NOT NULL REFERENCES prediction_runs (id) ON DELETE CASCADE,
  sequence_index     smallint     NOT NULL,                 -- 0 = first input visit
  visit_id           bigint       NOT NULL REFERENCES visits (id) ON DELETE RESTRICT,
  visit_date         date         NOT NULL,                 -- snapshot (visits can be corrected later)
  t_years            numeric(8,5) NOT NULL,                 -- (visit_date - first input visit date) / 365.25

  PRIMARY KEY (prediction_run_id, sequence_index),
  CONSTRAINT prediction_input_visits_visit_key UNIQUE (prediction_run_id, visit_id),
  CONSTRAINT prediction_input_visits_seq_chk   CHECK (sequence_index >= 0),
  CONSTRAINT prediction_input_visits_time_chk  CHECK (t_years >= 0 AND (sequence_index = 0) = (t_years = 0))
);
CREATE INDEX prediction_input_visits_visit_idx ON prediction_input_visits (visit_id);

-- One row per input visit × model channel. raw_value NULL = not measured (mask 0).
CREATE TABLE prediction_input_values (
  prediction_run_id  bigint   NOT NULL,
  sequence_index     smallint NOT NULL,
  feature_code       text     NOT NULL,
  raw_value          numeric,
  is_observed        boolean  GENERATED ALWAYS AS (raw_value IS NOT NULL) STORED,   -- the model's 0/1 mask

  PRIMARY KEY (prediction_run_id, sequence_index, feature_code),
  FOREIGN KEY (prediction_run_id, sequence_index)
    REFERENCES prediction_input_visits (prediction_run_id, sequence_index) ON DELETE CASCADE
);

-- One row per static covariate. raw_value NULL = unknown (mask 0).
CREATE TABLE prediction_static_inputs (
  prediction_run_id  bigint  NOT NULL REFERENCES prediction_runs (id) ON DELETE CASCADE,
  feature_code       text    NOT NULL,
  raw_value          numeric,
  is_observed        boolean GENERATED ALWAYS AS (raw_value IS NOT NULL) STORED,

  PRIMARY KEY (prediction_run_id, feature_code)
);

-- -----------------------------------------------------------------------------
-- predictions — model output per horizon (raw CDR-SB scale)
-- -----------------------------------------------------------------------------
CREATE TABLE predictions (
  prediction_run_id  bigint   NOT NULL REFERENCES prediction_runs (id) ON DELETE CASCADE,
  target_feature     text     NOT NULL,      -- 'cdrsb'
  horizon_months     smallint NOT NULL,      -- delta from the last input visit = horizon_months / 12 years
  predicted_mean     numeric  NOT NULL,      -- NOT clipped by the model (may fall slightly outside 0–18)
  predicted_sigma    numeric  NOT NULL,      -- calibrated standard deviation
  interval_lower     numeric  NOT NULL,      -- max(mean - z·sigma, valid_min)
  interval_upper     numeric  NOT NULL,      -- min(mean + z·sigma, valid_max)

  PRIMARY KEY (prediction_run_id, target_feature, horizon_months),
  CONSTRAINT predictions_horizon_chk CHECK (horizon_months IN (6, 12, 24)),
  CONSTRAINT predictions_sigma_chk   CHECK (predicted_sigma > 0),
  CONSTRAINT predictions_order_chk   CHECK (interval_lower <= interval_upper)
);

COMMENT ON TABLE  predictions IS 'Model forecasts. Never mixed with observed visit scores.';
COMMENT ON COLUMN predictions.predicted_mean IS 'Raw model mean. The interval is clipped to the valid range but the mean is not; display layers should clip for presentation.';

-- =============================================================================
-- Integrity rules
-- =============================================================================

-- A model version's interface is frozen once it is verified or has been used.
CREATE FUNCTION model_interface_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version_id bigint := CASE WHEN TG_OP = 'DELETE' THEN OLD.model_version_id ELSE NEW.model_version_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM prediction_runs WHERE model_version_id = version_id)
     OR EXISTS (SELECT 1 FROM model_versions WHERE id = version_id AND validation_status <> 'unverified') THEN
    RAISE EXCEPTION 'The interface of model version % is frozen.', version_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

CREATE TRIGGER model_features_guard BEFORE INSERT OR UPDATE OR DELETE ON model_features
  FOR EACH ROW EXECUTE FUNCTION model_interface_guard();
CREATE TRIGGER model_horizon_calibrations_guard BEFORE INSERT OR UPDATE OR DELETE ON model_horizon_calibrations
  FOR EACH ROW EXECUTE FUNCTION model_interface_guard();

CREATE FUNCTION model_versions_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.weights_sha256, NEW.config_sha256, NEW.framework, NEW.framework_version, NEW.hyperparameters,
      NEW.interval_coverage, NEW.interval_z, NEW.model_name, NEW.version_label)
     IS DISTINCT FROM
     (OLD.weights_sha256, OLD.config_sha256, OLD.framework, OLD.framework_version, OLD.hyperparameters,
      OLD.interval_coverage, OLD.interval_z, OLD.model_name, OLD.version_label) THEN
    RAISE EXCEPTION 'Model artifact metadata is immutable; register a new version instead.' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.validation_status = 'verified' AND OLD.validation_status <> 'verified' THEN
    IF OLD.validation_status = 'retired' THEN
      RAISE EXCEPTION 'A retired model version cannot be re-verified.' USING ERRCODE = 'check_violation';
    END IF;
    IF (SELECT count(*) FROM model_features WHERE model_version_id = NEW.id AND is_forecast_target) <> 1
       OR NOT EXISTS (SELECT 1 FROM model_features WHERE model_version_id = NEW.id AND feature_role = 'time_varying')
       OR (SELECT count(*) FROM model_horizon_calibrations WHERE model_version_id = NEW.id) <> 3 THEN
      RAISE EXCEPTION 'Model version % needs one target feature, its channels and calibrations for 6, 12 and 24 months before verification.', NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER model_versions_guard BEFORE UPDATE ON model_versions
  FOR EACH ROW EXECUTE FUNCTION model_versions_guard();

-- Runs: requester owns the patient; a run starts pending; completed runs are frozen.
CREATE FUNCTION prediction_runs_validate() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM assert_patient_owner(NEW.patient_id, NEW.requested_by_doctor_id);
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'A prediction run must be created as pending.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM model_versions WHERE id = NEW.model_version_id AND validation_status = 'retired') THEN
      RAISE EXCEPTION 'Model version % is retired.', NEW.model_version_id USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.patient_id, NEW.model_version_id, NEW.requested_by_doctor_id, NEW.request_sha256, NEW.requested_at)
     IS DISTINCT FROM
     (OLD.patient_id, OLD.model_version_id, OLD.requested_by_doctor_id, OLD.request_sha256, OLD.requested_at) THEN
    RAISE EXCEPTION 'Prediction run inputs are immutable.' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'A completed prediction run cannot be changed.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER prediction_runs_validate BEFORE INSERT OR UPDATE ON prediction_runs
  FOR EACH ROW EXECUTE FUNCTION prediction_runs_validate();

-- Children of a run may only be written while the run is pending.
-- (If the run itself is being deleted, the lookup finds nothing and the cascade proceeds.)
CREATE FUNCTION assert_run_pending(p_run_id bigint) RETURNS void
LANGUAGE plpgsql STABLE
AS $$
DECLARE
  run_status text;
BEGIN
  SELECT status INTO run_status FROM prediction_runs WHERE id = p_run_id;
  IF run_status IS NOT NULL AND run_status <> 'pending' THEN
    RAISE EXCEPTION 'Prediction run % is %, its inputs and outputs are frozen.', p_run_id, run_status
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

CREATE FUNCTION prediction_input_visits_validate() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM assert_run_pending(OLD.prediction_run_id);
    RETURN OLD;
  END IF;
  PERFORM assert_run_pending(NEW.prediction_run_id);
  IF NOT EXISTS (
    SELECT 1 FROM prediction_runs r JOIN visits v ON v.patient_id = r.patient_id
    WHERE r.id = NEW.prediction_run_id AND v.id = NEW.visit_id AND v.visit_date = NEW.visit_date
  ) THEN
    RAISE EXCEPTION 'Input visit % must belong to the run''s patient and match its current visit date.', NEW.visit_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER prediction_input_visits_validate BEFORE INSERT OR UPDATE OR DELETE ON prediction_input_visits
  FOR EACH ROW EXECUTE FUNCTION prediction_input_visits_validate();

-- Shared check for prediction_input_values (time_varying) and prediction_static_inputs (static).
CREATE FUNCTION prediction_feature_value_validate() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  expected_role text := TG_ARGV[0];
  f model_features%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM assert_run_pending(OLD.prediction_run_id);
    RETURN OLD;
  END IF;
  PERFORM assert_run_pending(NEW.prediction_run_id);

  SELECT mf.* INTO f
  FROM prediction_runs r JOIN model_features mf ON mf.model_version_id = r.model_version_id
  WHERE r.id = NEW.prediction_run_id AND mf.feature_code = NEW.feature_code;

  IF NOT FOUND OR f.feature_role <> expected_role THEN
    RAISE EXCEPTION '% is not a % feature of this run''s model version.', NEW.feature_code, expected_role
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.raw_value IS NOT NULL
     AND ((f.valid_min IS NOT NULL AND NEW.raw_value < f.valid_min) OR (f.valid_max IS NOT NULL AND NEW.raw_value > f.valid_max)) THEN
    RAISE EXCEPTION 'Value % for % is outside the model''s valid range.', NEW.raw_value, NEW.feature_code
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER prediction_input_values_validate BEFORE INSERT OR UPDATE OR DELETE ON prediction_input_values
  FOR EACH ROW EXECUTE FUNCTION prediction_feature_value_validate('time_varying');
CREATE TRIGGER prediction_static_inputs_validate BEFORE INSERT OR UPDATE OR DELETE ON prediction_static_inputs
  FOR EACH ROW EXECUTE FUNCTION prediction_feature_value_validate('static');

-- Outputs: target and horizon must match the model; the interval must follow the model's formula.
CREATE FUNCTION predictions_validate() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  f   model_features%ROWTYPE;
  z   numeric;
  lo  numeric;
  hi  numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM assert_run_pending(OLD.prediction_run_id);
    RETURN OLD;
  END IF;
  PERFORM assert_run_pending(NEW.prediction_run_id);

  SELECT mf.* INTO f
  FROM prediction_runs r JOIN model_features mf ON mf.model_version_id = r.model_version_id
  WHERE r.id = NEW.prediction_run_id AND mf.feature_code = NEW.target_feature AND mf.is_forecast_target;
  IF NOT FOUND THEN
    RAISE EXCEPTION '% is not the forecast target of this run''s model version.', NEW.target_feature
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM prediction_runs r JOIN model_horizon_calibrations c ON c.model_version_id = r.model_version_id
    WHERE r.id = NEW.prediction_run_id AND c.horizon_months = NEW.horizon_months
  ) THEN
    RAISE EXCEPTION 'Horizon % months is not calibrated for this model version.', NEW.horizon_months
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT m.interval_z INTO z FROM prediction_runs r JOIN model_versions m ON m.id = r.model_version_id
  WHERE r.id = NEW.prediction_run_id;
  lo := greatest(NEW.predicted_mean - z * NEW.predicted_sigma, f.valid_min);
  hi := least(NEW.predicted_mean + z * NEW.predicted_sigma, f.valid_max);
  IF abs(NEW.interval_lower - lo) > 0.0001 OR abs(NEW.interval_upper - hi) > 0.0001 THEN
    RAISE EXCEPTION 'Interval [% , %] does not match mean ± z·sigma clipped to [% , %].',
      NEW.interval_lower, NEW.interval_upper, f.valid_min, f.valid_max USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER predictions_validate BEFORE INSERT OR UPDATE OR DELETE ON predictions
  FOR EACH ROW EXECUTE FUNCTION predictions_validate();

-- Completeness, checked at COMMIT when a run is marked succeeded or failed.
CREATE FUNCTION prediction_runs_check_complete() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  n_visits      integer;
  n_channels    integer;
  n_statics     integer;
  target_code   text;
BEGIN
  IF NEW.status = 'failed' THEN
    IF EXISTS (SELECT 1 FROM predictions WHERE prediction_run_id = NEW.id) THEN
      RAISE EXCEPTION 'A failed run cannot have predictions.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  SELECT count(*) INTO n_visits FROM prediction_input_visits WHERE prediction_run_id = NEW.id;
  SELECT count(*) FILTER (WHERE feature_role = 'time_varying'), count(*) FILTER (WHERE feature_role = 'static'),
         max(feature_code) FILTER (WHERE is_forecast_target)
    INTO n_channels, n_statics, target_code
  FROM model_features WHERE model_version_id = NEW.model_version_id;

  -- At least two input visits (model MIN_VISITS), numbered 0..n-1.
  IF n_visits < 2 OR (SELECT max(sequence_index) FROM prediction_input_visits WHERE prediction_run_id = NEW.id) <> n_visits - 1 THEN
    RAISE EXCEPTION 'Run %: needs at least two input visits numbered from 0.', NEW.id USING ERRCODE = 'check_violation';
  END IF;

  -- Strictly increasing clock.
  IF EXISTS (
    SELECT 1 FROM prediction_input_visits a JOIN prediction_input_visits b
      ON b.prediction_run_id = a.prediction_run_id AND b.sequence_index = a.sequence_index + 1
    WHERE a.prediction_run_id = NEW.id AND (b.t_years <= a.t_years OR b.visit_date <= a.visit_date)
  ) THEN
    RAISE EXCEPTION 'Run %: input visit times must strictly increase.', NEW.id USING ERRCODE = 'check_violation';
  END IF;

  -- A full value/mask matrix: every visit × every channel, and at least one observed channel per visit.
  IF (SELECT count(*) FROM prediction_input_values WHERE prediction_run_id = NEW.id) <> n_visits * n_channels
     OR EXISTS (
       SELECT 1 FROM prediction_input_visits v
       WHERE v.prediction_run_id = NEW.id
         AND NOT EXISTS (SELECT 1 FROM prediction_input_values x
                         WHERE x.prediction_run_id = v.prediction_run_id AND x.sequence_index = v.sequence_index AND x.is_observed)
     ) THEN
    RAISE EXCEPTION 'Run %: every input visit needs all channels and at least one observed value.', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;

  -- Website rule: at least two scored (CDR-SB) visits.
  IF (SELECT count(*) FROM prediction_input_values
      WHERE prediction_run_id = NEW.id AND feature_code = target_code AND is_observed) < 2 THEN
    RAISE EXCEPTION 'Run %: at least two observed % values are required.', NEW.id, target_code USING ERRCODE = 'check_violation';
  END IF;

  IF (SELECT count(*) FROM prediction_static_inputs WHERE prediction_run_id = NEW.id) <> n_statics THEN
    RAISE EXCEPTION 'Run %: every static covariate needs a row (NULL when unknown).', NEW.id USING ERRCODE = 'check_violation';
  END IF;

  -- One prediction per calibrated horizon.
  IF (SELECT count(*) FROM predictions WHERE prediction_run_id = NEW.id AND target_feature = target_code)
     <> (SELECT count(*) FROM model_horizon_calibrations WHERE model_version_id = NEW.model_version_id) THEN
    RAISE EXCEPTION 'Run %: a prediction is required for every calibrated horizon.', NEW.id USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END
$$;

-- No deletes at all (D22): the guard from 0002 also covers the model registry and forecasts.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['model_versions', 'model_features', 'model_horizon_calibrations', 'prediction_runs',
                           'prediction_input_visits', 'prediction_input_values', 'prediction_static_inputs',
                           'predictions'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION no_delete_guard()',
                   t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION no_delete_guard()',
                   t || '_no_truncate', t);
  END LOOP;
END
$$;

CREATE CONSTRAINT TRIGGER prediction_runs_check_complete
  AFTER UPDATE ON prediction_runs
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status <> 'pending')
  EXECUTE FUNCTION prediction_runs_check_complete();

-- =============================================================================
-- released_forecasts — what the patient page may show
-- Latest succeeded run per patient from a VERIFIED model version.
-- is_current = no newer visit with a model channel, and no input visit corrected since the run.
-- target_date = last input visit date + horizon (model clock: horizon/12 × 365.25 days).
-- The application must still filter by the signed-in doctor's patients.
-- =============================================================================
-- security_invoker: the caller's row-level security (0004) applies inside the view.
CREATE VIEW released_forecasts WITH (security_invoker = true) AS
WITH latest_run AS (
  SELECT DISTINCT ON (r.patient_id) r.*
  FROM prediction_runs r
  JOIN model_versions m ON m.id = r.model_version_id
  WHERE r.status = 'succeeded' AND m.validation_status = 'verified'
  ORDER BY r.patient_id, r.completed_at DESC, r.id DESC
),
anchor AS (
  SELECT DISTINCT ON (iv.prediction_run_id) iv.prediction_run_id, iv.visit_id, iv.visit_date
  FROM prediction_input_visits iv
  JOIN latest_run l ON l.id = iv.prediction_run_id
  ORDER BY iv.prediction_run_id, iv.sequence_index DESC
)
SELECT l.patient_id,
       l.id                    AS prediction_run_id,
       l.public_id             AS prediction_run_public_id,
       l.completed_at,
       m.model_name,
       m.version_label,
       m.interval_coverage,
       a.visit_id              AS anchor_visit_id,
       a.visit_date            AS anchor_visit_date,
       p.target_feature,
       p.horizon_months,
       a.visit_date + round(p.horizon_months / 12.0 * 365.25)::integer AS target_date,
       p.predicted_mean,
       p.predicted_sigma,
       p.interval_lower,
       p.interval_upper,
       (NOT EXISTS (SELECT 1 FROM visits v
                    WHERE v.patient_id = l.patient_id AND v.visit_date > a.visit_date
                      AND num_nonnulls(v.cdr_sb, v.mmse, v.adas_cog13, v.faq) > 0)
        AND NOT EXISTS (SELECT 1 FROM prediction_input_visits iv JOIN visits v ON v.id = iv.visit_id
                        WHERE iv.prediction_run_id = l.id AND v.updated_at > l.requested_at)) AS is_current
FROM latest_run l
JOIN model_versions m ON m.id = l.model_version_id
JOIN anchor a         ON a.prediction_run_id = l.id
JOIN predictions p    ON p.prediction_run_id = l.id;

COMMENT ON VIEW released_forecasts IS 'Verified forecasts for display. Filter by doctor ownership in the application.';

COMMIT;

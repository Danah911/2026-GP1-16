-- =============================================================================
-- REPLICA · Register a GRU-ODE-Bayes model version · TEMPLATE — BLOCKED
--
-- DO NOT RUN until a usable artifact set exists (model-integration.md, issue I1).
-- The artifacts currently in Downloads\REPLICA_Model.zip are NOT usable:
--   * model_config.json reports torch "0.0-numpy-stand-in" (trained without PyTorch)
--   * gru_ode_bayes.pt is a pickled dict of NumPy arrays, not a torch state_dict,
--     so ReplicaForecaster(...).load_state_dict(torch.load(...)) will fail.
--
-- Fill every <PLACEHOLDER> from the FINAL model_config.json produced by a real
-- PyTorch run of REPLICA.ipynb. Values shown in comments are from the unusable
-- zip and are for orientation only. Registration creates an 'unverified' version;
-- verification is a separate, reviewed UPDATE (see bottom).
-- =============================================================================
BEGIN;

INSERT INTO model_versions (model_name, version_label, framework, framework_version, hyperparameters,
                            interval_coverage, interval_z, weights_sha256, config_sha256, artifact_location,
                            training_data_summary, validated_population)
VALUES ('REPLICA GRU-ODE-Bayes', '<VERSION_LABEL e.g. 1.0.0>', 'PyTorch', '<library_versions.torch e.g. 2.11.0+cu130>',
        '<architecture block as JSON>'::jsonb,   -- zip: {"hidden_size":32,"ode_step_years":0.0833333,"max_substeps":12,"logvar_min":-6.0,"logvar_max":4.0}
        0.900,                                    -- calibration.coverage
        <calibration.z>,                          -- zip: 1.6448536269514722
        '<sha256 of gru_ode_bayes.pt>',
        '<sha256 of model_config.json>',
        '<artifact folder path / URI — no credentials>',
        '<e.g. ADNI release 2026-10-14; patient-level split 70/10/10/10; MIN_VISITS 2>',
        '<e.g. MCI diagnosis at the index visit; ADNI test patients>');

-- Interface: channel_order (time_varying) and static_order (static), in model order.
INSERT INTO model_features (model_version_id, feature_code, feature_role, input_position, source_mapping,
                            normalization_mean, normalization_std, valid_min, valid_max, is_forecast_target)
SELECT m.id, f.code, f.role, f.pos, f.mapping, f.mean, f.std, f.lo, f.hi, f.target
FROM model_versions m,
(VALUES
  -- code          role            pos  mapping                                                          mean (zip)          std (zip)          lo   hi   target
  ('cdrsb',        'time_varying', 0,   'visits.cdr_sb',                                                 <mean cdrsb>,       <std cdrsb>,       0,   18,  true),   -- 1.98462 / 2.85275
  ('mmse',         'time_varying', 1,   'visits.mmse',                                                   <mean mmse>,        <std mmse>,        0,   30,  false),  -- 26.86320 / 3.82915
  ('adas13',       'time_varying', 2,   'visits.adas_cog13',                                             <mean adas13>,      <std adas13>,      0,   85,  false),  -- 16.47902 / 11.29982
  ('faq',          'time_varying', 3,   'visits.faq',                                                    <mean faq>,         <std faq>,         0,   30,  false),  -- 4.99989 / 7.73836
  ('baseline_age', 'static',       0,   'age in years at first input visit from patients.date_of_birth', <mean baseline_age>, <std baseline_age>, 0, 120,  false),  -- 71.84980 / 7.67686
  ('female',       'static',       1,   'patients.gender: Female=1, Male=0, otherwise unknown',          NULL,               NULL,              0,   1,   false),
  ('education',    'static',       2,   'patients.education_years',                                      <mean education>,   <std education>,   0,   20,  false),  -- 16.03894 / 2.75239
  ('apoe4_count',  'static',       3,   'patients.apoe4_allele_count',                                   NULL,               NULL,              0,   2,   false)
) AS f(code, role, pos, mapping, mean, std, lo, hi, target)
WHERE m.model_name = 'REPLICA GRU-ODE-Bayes' AND m.version_label = '<VERSION_LABEL>';

-- Calibration: calibration.sigma_scale_by_horizon_months
INSERT INTO model_horizon_calibrations (model_version_id, horizon_months, sigma_scale)
SELECT m.id, c.h, c.s
FROM model_versions m,
(VALUES (6, <sigma_scale 6>),     -- zip: 0.9115235264593128
        (12, <sigma_scale 12>),   -- zip: 0.9776304571829197
        (24, <sigma_scale 24>)    -- zip: 0.9191583483218411
) AS c(h, s)
WHERE m.model_name = 'REPLICA GRU-ODE-Bayes' AND m.version_label = '<VERSION_LABEL>';

COMMIT;

-- Verification (separate, after the team reviews test MAE and 90% coverage per horizon):
-- UPDATE model_versions
--    SET validation_status = 'verified', validated_at = now(),
--        validation_summary = '<test MAE and coverage per horizon, reviewer, evidence location>'
--  WHERE model_name = 'REPLICA GRU-ODE-Bayes' AND version_label = '<VERSION_LABEL>';

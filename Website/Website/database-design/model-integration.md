# REPLICA — GRU-ODE-Bayes model integration

**Status:** revision 2. This replaces `ai-model-data-exchange.md`. Analysis only: no model was run, and no artifact was loaded or executed.

**Sources inspected:**

- **`C:\Users\SV\Downloads\REPLICA.ipynb`**, the notebook you attached. It has 65 cells and contains no saved outputs.
- **`REPLICA (1).ipynb`**, also in Downloads. It has the same model code and includes outputs from a Colab run with `torch 2.11.0+cu130`.
- **`REPLICA_Model.zip`**, also in Downloads. I read `model_config.json` and `replica_model.py` inside the zip without extracting it. I read only the *structure* of `gru_ode_bayes.pt`, using a pickle disassembler that executes nothing.

The CSV files in the zips are derived from ADNI participants, so I deliberately did not read their rows.

## 1. What the model is

`ReplicaForecaster` (notebook §10, and `replica_model.py` in the zip) wraps a **GRU-ODE-Bayes** network with these settings:

- hidden size 32;
- one ODE step per month, with at most 12 sub-steps per gap;
- log-variance clamped to [−6, 4];
- 8,712 parameters in total.

The model keeps one hidden state per patient. That state is initialised from the static covariates, evolves in continuous time between visits, and is corrected at each visit using only the channels that were actually measured. It predicts a Gaussian mean and variance for every channel. The uncertainty is then calibrated per horizon on held-out patients.

## 2. Exact interface (from the code)

### 2.1 Inputs: `forecast(times, raw_values, masks, static_raw, static_mask, future_times, channel='cdrsb')`

| Argument | Shape and meaning | REPLICA source |
|---|---|---|
| `times` | `[n_visits]`, years since the **first input visit** (days / 365.25), strictly increasing, first = 0 | `visits.visit_date` |
| `raw_values` | `[n_visits, 4]`, raw scores in **channel order `cdrsb, mmse, adas13, faq`** | `visits.cdr_sb, mmse, adas_cog13, faq` |
| `masks` | `[n_visits, 4]`, 1 = measured, 0 = missing (the value is then ignored and set to 0 after normalization) | `IS NOT NULL` of each score |
| `static_raw` | `[4]`, in **static order `baseline_age, female, education, apoe4_count`** | see §2.2 |
| `static_mask` | `[4]`, 1 = known, 0 = unknown | `IS NOT NULL` |
| `future_times` | Absolute times in the same clock. For horizons h of 6, 12 and 24 months: `times[-1] + h/12`. | computed |

Preprocessing inside `ReplicaForecaster`:

- Channels are z-scored with the training means and standard deviations in `model_config.json`.
- `baseline_age` and `education` are z-scored.
- `female` and `apoe4_count` are passed through raw (mean 0, std 1).

The training pipeline also enforces these rules:

- A visit = one patient on one date with **at least one of the 4 channels**. Visits with only NPI, or with nothing, are not inputs.
- A patient needs **≥ 2 visits** (`MIN_VISITS = 2`).
- **NPI and the six CDR boxes are not model inputs.** CDR-SB is the input, and it must equal the box sum.
- **Diagnosis is never an input.** It is used only to choose evaluation examples (MCI at the index visit) and to stratify the split.

### 2.2 Static covariates: mapping and gaps

| Model feature | Training definition | REPLICA mapping | Website collects it today? |
|---|---|---|---|
| `baseline_age` | age in years at the first visit | `(first input visit date − patients.date_of_birth) / 365.25` | Birth date is optional, so it is known only when entered |
| `female` | 1 = Female, 0 = Male | `patients.gender`: Female → 1, Male → 0, Other / Not recorded / NULL → mask 0 | Yes |
| `education` | years of education (ADNI 0–20) | **new** `patients.education_years` | **No** (issue I4) |
| `apoe4_count` | number of APOE ε4 alleles (0/1/2) | **new** `patients.apoe4_allele_count` | **No** (issue I4) |

### 2.3 Outputs (one row per future time)

| Field | Meaning | Stored as |
|---|---|---|
| `future_time` | absolute time (years since the first input visit) | derived: last input `t_years` + horizon/12 |
| `delta_years` | horizon/12 | `predictions.horizon_months` |
| `mean` | CDR-SB forecast, raw scale, **not clipped** | `predictions.predicted_mean` |
| `sigma` | raw σ × `sigma_scale[horizon]` (calibrated) | `predictions.predicted_sigma` |
| `lower_90`, `upper_90` | mean ∓ z·σ (z = 1.6449), **clipped to 0–18** | `predictions.interval_lower`, `interval_upper` |

The model predicts all four channels, but **only CDR-SB is calibrated**, so CDR-SB is the only stored target. Horizons are counted from the **last input visit**. The coverage level is **90%**.

## 3. How the database supports it (migration 0003)

| Need | Table / mechanism |
|---|---|
| Which artifact produced a forecast | `model_versions`: weights and config SHA-256, framework version, hyperparameters, coverage, z, validation status |
| Channel and static order, normalization, valid ranges, column mapping | `model_features`, one row per feature, frozen once the version is used or verified |
| Per-horizon calibration | `model_horizon_calibrations` (6 / 12 / 24 → `sigma_scale`) |
| One request | `prediction_runs`: patient, model version, requesting doctor, status, `request_sha256` (idempotency) |
| Exactly which visits were used, and their times | `prediction_input_visits`: sequence index, `visit_id`, snapshot `visit_date`, `t_years` |
| Exact value and mask matrix | `prediction_input_values`: one row per visit × channel. A NULL value means mask 0; `is_observed` is a generated column. |
| Exact static covariates | `prediction_static_inputs`, with NULL meaning mask 0 |
| Forecasts and uncertainty | `predictions`, one row per horizon |
| What clinicians may see | view `released_forecasts`: verified model only, latest run, `is_current` flag, `target_date` |

The database enforces these rules at commit:

- at least 2 input visits and at least 2 observed CDR-SB values;
- strictly increasing times, with the first visit at t = 0;
- a full value matrix, with at least one observed channel per visit;
- every static feature present;
- one prediction per calibrated horizon;
- each interval equal to `clip(mean ± z·σ)`, to within 1e-4;
- inputs within each feature's valid range;
- a requesting doctor who owns the patient;
- completed runs that can't be changed.

## 4. Trained artifacts: are they available and usable?

| Check | Result |
|---|---|
| `gru_ode_bayes.pt` and `model_config.json` in the workspace? | **No.** They exist only inside `C:\Users\SV\Downloads\REPLICA_Model.zip` (dated 19 Oct). |
| Produced by the attached notebook? | **No.** `replica_model.py` says it was "Written by REPLICA_Model_Training.ipynb". The config has keys the notebook doesn't write (`data_hashes_sha256`, `VISIT_DROPOUT`), and `DATA_DIR` is `/home/claude/REPLICA_Sequences`. |
| Real PyTorch training? | **No.** `library_versions.torch = "0.0-numpy-stand-in"`. |
| `.pt` format | A plain pickle (protocol 4) of a dict of 18 NumPy `float32` arrays. It is **not** a PyTorch checkpoint, which is a zip of tensors. SHA-256 `03fad32a…656b`, 35,889 bytes. |
| Shapes vs architecture | **Match.** All 18 keys are present, with 8,712 parameters, the same as `GRUODEBayes(4, 4, 32)`. |
| Loadable by `ReplicaForecaster`? | **Expected to fail.** On PyTorch ≥ 2.6, `torch.load` defaults to `weights_only=True` and rejects NumPy globals. Even with that turned off, `load_state_dict` requires tensors. Not tested, because PyTorch and NumPy aren't installed here. |
| Real-PyTorch outputs anywhere? | `REPLICA (1).ipynb` was run in Colab with `torch 2.11.0+cu130`, but its output folder (`REPLICA_Output.zip`) was **not found** in the folders I searched (Downloads, Desktop and Documents, four levels deep). |

**Conclusion:** the notebook does not contain usable trained weights; it contains the training code. The only artifacts available locally come from a NumPy stand-in, are not PyTorch-loadable as written, and can't be assumed equivalent to a PyTorch-trained model. **No model version should be registered** until a real run's `gru_ode_bayes.pt` and `model_config.json` are available. Those come from re-running `REPLICA.ipynb` in Colab, or from locating the Colab `REPLICA_Output.zip`.

## 5. Unresolved integration issues

| # | Issue | Effect | Proposed resolution |
|---|---|---|---|
| **I1** | No usable trained artifacts (§4) | No forecast can be produced or registered | Re-run `REPLICA.ipynb` with real PyTorch, then register with `seed/register_model_version_TEMPLATE.sql` as *unverified*, review metrics, then verify (Q21) |
| **I2** | Two notebook copies: the attached `REPLICA.ipynb`, and `REPLICA (1).ipynb`, which adds an interactive widget cell and an optional-table skip. The `REPLICA(1).ipynb` named in your request is not in the workspace. | Unclear source of truth. The model interface is identical in both. | Confirm which notebook is authoritative and copy it into the workspace (Q21) |
| **I3** | Validated scope is **ADNI, MCI at the index visit**. The website and demo also hold Alzheimer's-dementia patients. The notebook lists no validation on a Saudi population. | Forecasts for dementia patients would be outside the evaluated scope | Decide whether to show them, label them, or hide them (Q20). `model_versions.validated_population` records the scope. |
| **I4** | The website doesn't collect **education** or **APOE ε4**. Birth date is optional, and gender "Other / Not recorded" gives mask 0. | The model runs with masks but has less information | Add form fields later (website change, not done). Columns are ready. APOE is genetic data (Q19). |
| **I5** | Time origin: the model's t = 0 is the first visit with a model channel, not the website's `baseline_date`. Age is computed at that visit. | A wrong anchor would shift every prediction | The backend must build inputs from `visits`. The anchor is stored in `prediction_input_visits`. |
| **I6** | The model's mean is **not clipped**, but its interval is. A mean can fall slightly outside 0–18 or outside the interval. | Display oddity | Store the raw value (done). The display layer clips or rounds. |
| **I7** | The website is Node.js; the model needs Python and PyTorch. | Needs a separate inference service (the README already says so) | A Python service exposing `forecast()`. The Node backend writes the runs (Q15, Q16). |
| **I8** | **Resolved in revision 3.** The website's "Explore demo" (throwaway per-browser doctors, automatic cleanup) conflicts with the fixed, persistent 5 × 10 roster. | Must not be ported | Remove the demo routes, `demo-session.mjs` and `demo.mjs`. The 5 doctors sign in individually ([access-control.md](access-control.md) §4). |
| **I9** | The website still uses SQLite (`store.mjs`) and allows patient creation | Postgres and the new restrictions don't apply until the app is ported | Port to a `pg` driver connecting as `replica_app`, with per-transaction `replica.current_doctor_id`, column renames, `'' → NULL`, and the route changes in access-control.md §4 (separate task, after approval) |
| **I10** | Out-of-training-range inputs (education > 20, extreme ages) | The 0003 trigger rejects values outside `model_features` ranges | The backend clips to the training range or sends them as unknown (Q23) |
| **I11** | The notebook evaluated only index visits *with* CDR-SB. The forecaster itself would accept a last visit without it. | Forecasts anchored on a visit without CDR-SB are outside the evaluated setting | Require a CDR-SB at the last input visit (Q22). Not enforced yet. |
| **I12** | Visits with only NPI, or with no scores | They must be excluded from model input | Enforced: every input visit needs ≥ 1 observed channel |
| **I13** | The zip's `metrics_test.csv` and calibration come from the stand-in run | Performance claims are unverified | Verification happens only after a real run (the release gate in `released_forecasts`) |

## 6. Backend/API contract (proposal, for approval)

The request is de-identified: no reference code, names, dates of birth or free text, and absolute dates are replaced by relative times.

```json
{
  "model_version": "1.0.0",
  "times": [0.0, 0.4983, 1.0021],
  "raw_values": [[1.5, 27, 14.3, 3], [2.0, 26, 16.0, null], [2.5, 25, 18.3, 6]],
  "masks": [[1, 1, 1, 1], [1, 1, 1, 0], [1, 1, 1, 1]],
  "static_raw": [73.2, 1, 16, null],
  "static_mask": [1, 1, 1, 0],
  "horizons_months": [6, 12, 24]
}
```

The response is one item per horizon: `{horizon_months, mean, sigma, lower_90, upper_90}`, plus the model's `weights_sha256`, which the backend checks against `model_versions`.

The backend's flow:

1. Create a `pending` run.
2. Write the inputs.
3. Call the service.
4. Write the predictions.
5. Set the run to `succeeded` (or `failed`) in one transaction.

# REPLICA

Doctors reviewing patients with MCI or Alzheimer’s disease need to connect a current visit with earlier observations. REPLICA pairs each patient’s clinical history with the dated, observed CDR-SB trajectory. Visits, follow-up plans and report snapshots belong to the signed-in doctor’s workspace.

REPLICA Clinic runs with five individually authenticated doctors, each with ten fixed patient assignments (REP-0001 to REP-0050), stored permanently in PostgreSQL. The patient records are fictional research data; their provenance is documented in `database-design/data-provenance.md`, not in the clinical screens. No model, forecasts, imports or caregiver workflows are active. Caregiver access displays Coming Soon.

## Current clinical workflow

Sign-in leads to a welcome screen and then an aggregate doctor overview. Patient display uses identification codes. Trajectory categories are explicitly clinician-reviewed, with unclassified patients counted separately. Follow-up means a patient review flag rather than an appointment.

The six-domain assessment records CDR-SB and optional MMSE, ADAS-Cog 13, FAQ and NPI. Reports remain drafts and not sent until an external service can confirm delivery. Forecast values and model-performance claims are unavailable until model integration and verification. Every change is kept: patient edits and visit corrections keep their history, flags are marked reviewed rather than removed, and reports are permanent snapshots.

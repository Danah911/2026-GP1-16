"""Generate the REPLICA Clinic roster (replica_clinic_roster.sql), revision 5.

DATA PROVENANCE (see ../data-provenance.md): every doctor, patient, visit, flag and report
produced here is FICTIONAL research data. The doctor names, patient references and the
replica.com login identifiers look operational by project decision (revision 5), but no
real patient, clinician or ADNI record is used or imitated. The output is deterministic
(fixed random seed) so it can be reviewed and regenerated identically. It produces exactly
the data that seed/migrate_to_replica_clinic.sql produces from the revision-4 roster.

    python -I generate_replica_clinic_roster.py      # writes replica_clinic_roster.sql next to this file

replica_clinic_roster.sql is a ONE-TIME provisioning script: it creates the fixed roster
once, refuses to run on a non-empty database, and is never re-run or reset. After it,
all changes made by doctors persist permanently.

Design rules (see ../schema-specification.md §7):
  * the roster size is defined once below (DOCTORS × len(PATIENT_MIX)) and recorded in
    roster_policy; currently 5 doctors × 10 patients = 50
  * doctors have no password in this file; sign-in is activated by an administrator
  * patient references REP-0001 … REP-0050, logins <name>@replica.com, no patient names, no phone numbers
  * dates are written relative to replica_today() so the records stay current relative to the provisioning date
  * CDR boxes use the instrument's allowed values (personal care has no 0.5);
    CDR-SB always equals the box sum when boxes are recorded
  * MMSE 0–30, ADAS-Cog 13 0–85 (one decimal), FAQ 0–30, NPI 0–144, some values missing
  * first and last visit of every patient always carry a full CDR, so every patient with
    two or more visits has at least two CDR-SB observations (forecast-eligible)
  * no predictions are seeded: forecasts must come from a real, verified model run
"""
import math
import random
from pathlib import Path

SEED = 20261112
rng = random.Random(SEED)

DOCTORS = [  # position letter (A–E, drives the fixed random draws), display name, login, specialty
    ('A', 'Dr. Ahmed Alharbi',    'ahmed.alharbi@replica.com',    'Neurology · Cognitive care'),
    ('B', 'Dr. Sara Alqahtani',   'sara.alqahtani@replica.com',   'Geriatric medicine'),
    ('C', 'Dr. Khalid Alotaibi',  'khalid.alotaibi@replica.com',  'Old-age psychiatry'),
    ('D', 'Dr. Nora Alghamdi',    'nora.alghamdi@replica.com',    'Behavioural neurology'),
    ('E', 'Dr. Faisal Almutairi', 'faisal.almutairi@replica.com', 'Neuropsychiatry'),
]
CLINIC = 'REPLICA Clinic'

# Archetype: (condition, CDR-SB at baseline range, CDR-SB change per year range, visits range, trajectory label)
MCI = 'Mild cognitive impairment (MCI)'
AD = "Alzheimer's disease dementia"
ARCHETYPES = {
    'mci_stable':    (MCI, (0.5, 1.5), (0.0, 0.25), (4, 7), 'Stable'),
    'mci_slow':      (MCI, (1.0, 2.5), (0.35, 0.7), (4, 7), 'Gradual decline'),
    'mci_converter': (MCI, (1.5, 3.0), (1.2, 1.9), (4, 6), 'Rapid decline'),
    'ad_mild':       (AD,  (3.5, 5.5), (1.0, 1.6), (3, 6), 'Gradual decline'),
    'ad_moderate':   (AD,  (6.0, 9.0), (1.6, 2.4), (3, 5), 'Rapid decline'),
    'new_referral':  (MCI, (0.5, 2.0), (0.2, 0.6), (1, 2), None),
}
# Patients per doctor = len(MIX); order shuffled per doctor. This list is the ONLY place
# the per-doctor roster size is defined.
MIX = ['mci_stable', 'mci_stable', 'mci_slow', 'mci_slow', 'mci_converter',
       'ad_mild', 'ad_mild', 'ad_moderate', 'new_referral', None]  # None -> drawn at random below
EXTRA = ['mci_stable', 'mci_slow', 'mci_converter', 'ad_mild']
EXPECTED_DOCTORS, PATIENTS_PER_DOCTOR = len(DOCTORS), len(MIX)

# CDR domains in the website's order; personal care has no 0.5.
DOMAINS = ['memory', 'orientation', 'judgment', 'community', 'home', 'personal_care']
STEPS = {d: [0, 0.5, 1, 2, 3] for d in DOMAINS}
STEPS['personal_care'] = [0, 1, 2, 3]
BASE_WEIGHT = {'memory': 1.35, 'orientation': 1.0, 'judgment': 1.1, 'community': 1.0, 'home': 0.95, 'personal_care': 0.55}

MEDICATIONS = {
    MCI: ['No cognitive-enhancing medication. Amlodipine 5 mg once daily (hypertension).',
          'No cognitive-enhancing medication. Atorvastatin 20 mg at night.',
          'Metformin 500 mg twice daily (type 2 diabetes). Vitamin D 1000 IU daily.',
          'No regular medication reported.'],
    AD:  ['Donepezil 10 mg at night. Amlodipine 5 mg once daily.',
          'Rivastigmine patch 9.5 mg/24 h. Metformin 500 mg twice daily.',
          'Donepezil 10 mg at night. Memantine 10 mg twice daily.',
          'Galantamine 16 mg daily. Atorvastatin 20 mg at night.'],
}
ALLERGIES = ['No known drug allergies.', 'No known drug allergies.', 'Penicillin (rash).', 'Sulfonamides (hives).']
HISTORY = {
    MCI: 'Referred for memory concerns noticed by family over {y} year(s). Independent in basic '
         'daily activities; uses a calendar and phone reminders. {edu}',
    AD:  'Progressive memory decline over {y} years with increasing help needed for finances '
         'and medications. Lives with family who attend visits. {edu}',
}
CARE_PLAN = {
    'Stable': 'Continue annual cognitive review. Encourage physical activity and social engagement.',
    'Gradual decline': 'Six-monthly review. Reconcile medications and review daily functioning with the care partner.',
    'Rapid decline': 'Expedite review. Assess safety at home, driving and support needs; discuss care-partner resources.',
    None: 'Complete baseline work-up and repeat cognitive assessment in six months.',
}
NOTES = ['Baseline assessment. History obtained from patient and care partner.',
         'Interval history reviewed. No new medical events reported.',
         'Assessment repeated. Daily functioning discussed with care partner.',
         'Medication reconciliation completed at this visit.',
         'Care partner reports changes in managing appointments.',
         'Follow-up assessment recorded. Care plan reviewed.',
         'Review visit. Patient attended with family member.']


def q(text):
    """SQL string literal."""
    return "'" + text.replace("'", "''") + "'"


def num(value):
    return 'NULL' if value is None else (f'{value:g}' if isinstance(value, float) else str(value))


def boxes_for(target, weights):
    """Smallest set of valid box scores whose sum reaches `target` (greedy by weighted severity)."""
    values = {d: 0 for d in DOMAINS}
    while sum(values.values()) < target - 1e-9:
        # Personal care is impaired late: only after memory and home/hobbies reach 1.
        candidates = [d for d in DOMAINS if values[d] < 3
                      and (d != 'personal_care' or (values['memory'] >= 1 and values['home'] >= 1))]
        if not candidates:
            break
        d = min(candidates, key=lambda k: ((STEPS[k].index(values[k]) + 1) / weights[k], DOMAINS.index(k)))
        values[d] = STEPS[d][STEPS[d].index(values[d]) + 1]
    return values


def clip(value, lo, hi):
    return max(lo, min(hi, value))


def make_patient(letter, index, archetype):
    condition, s0_range, slope_range, visit_range, label = ARCHETYPES[archetype]
    reference = f'REP-{(ord(letter) - 65) * 10 + index:04d}'
    weights = {d: BASE_WEIGHT[d] * rng.uniform(0.85, 1.15) for d in DOMAINS}
    s0, slope = rng.uniform(*s0_range), rng.uniform(*slope_range)
    n_visits = rng.randint(*visit_range)
    if archetype == 'new_referral' and n_visits == 1 and rng.random() < 0.5:
        n_visits = 1

    # Visit days (negative = days before today). Last visit 15–150 days ago, gaps ~6 months, some ~12 months.
    days = [-rng.randint(15, 150)]
    for _ in range(n_visits - 1):
        gap = rng.choice([rng.randint(150, 215)] * 4 + [rng.randint(330, 400)])
        days.insert(0, days[0] - gap)

    age = rng.uniform(60, 82) if condition == MCI else rng.uniform(66, 87)
    dob_offset = days[0] - round(age * 365.25) - rng.randint(0, 200)
    gender = rng.choices(['Female', 'Male', 'Not recorded'], weights=[54, 44, 2])[0]
    education = rng.choices([None, 6, 9, 12, 14, 16, 18, 20], weights=[8, 8, 10, 26, 12, 22, 9, 5])[0]
    apoe4 = rng.choices([None, 0, 1, 2], weights=[30, 38, 25, 7] if condition == MCI else [30, 25, 33, 12])[0]

    visits, previous = [], None
    for k, day in enumerate(days):
        years = (day - days[0]) / 365.25
        s = s0 + slope * years + rng.gauss(0, 0.35)
        if previous is not None:
            s = max(s, previous - 0.5)             # small improvements only
        s = clip(s, 0.5 if condition == MCI else 0, 18)   # MCI implies CDR-SB of at least 0.5
        previous = s
        first_or_last = k in (0, len(days) - 1)
        kind = 'full' if first_or_last else rng.choices(['full', 'cdrsb_only', 'no_cdr'], weights=[86, 9, 5])[0]
        if kind == 'full':
            boxes = boxes_for(round(s * 2) / 2, weights)
            cdr_sb = float(sum(boxes.values()))
        elif kind == 'cdrsb_only':
            boxes, cdr_sb = None, round(s * 2) / 2
        else:
            boxes, cdr_sb = None, None
        edu_effect = 0 if education is None else 0.12 * (education - 12)
        mmse = None if rng.random() < 0.05 else int(clip(round(29.4 - 1.05 * s + edu_effect + rng.gauss(0, 1.1)), 0, 30))
        adas = None if rng.random() < 0.12 else round(clip(round((8.0 + 2.7 * s - 0.6 * edu_effect + rng.gauss(0, 2.2)) * 3) / 3, 0, 85), 1)
        faq = None if rng.random() < 0.10 else int(clip(round(1.75 * s - 1.8 + rng.gauss(0, 1.3)), 0, 30))
        npi = None if rng.random() < 0.25 else int(clip(round(1.6 * s + rng.gauss(0, 2.5)), 0, 144))
        if kind == 'no_cdr' and mmse is None:
            mmse = int(clip(round(29.4 - 1.05 * s), 0, 30))  # a visit always records something
        visits.append({'day': day, 'code': f'{reference}-V{k + 1}', 'boxes': boxes, 'cdr_sb': cdr_sb,
                       'mmse': mmse, 'adas': adas, 'faq': faq, 'npi': npi,
                       'notes': NOTES[min(k, len(NOTES) - 1)] if k < len(days) - 1 or k == 0 else NOTES[5]})

    duration = max(1, round(rng.uniform(1, 3) if condition == MCI else rng.uniform(2, 6)))
    edu_text = ('Education history not recorded.' if education is None else f'{education} years of formal education.')
    return {
        'reference': reference, 'archetype': archetype, 'condition': condition, 'label': label,
        'dob_offset': dob_offset, 'baseline_offset': days[0], 'gender': gender,
        'education': education, 'apoe4': apoe4,
        'history': HISTORY[condition].format(y=duration, edu=edu_text),
        'medications': rng.choice(MEDICATIONS[condition]), 'allergies': rng.choice(ALLERGIES),
        'care_plan': CARE_PLAN[label], 'visits': visits,
    }


def validate(doctors):
    assert len(doctors) == EXPECTED_DOCTORS
    refs = set()
    for d in doctors:
        assert len(d['patients']) == PATIENTS_PER_DOCTOR
        for p in d['patients']:
            assert p['reference'] not in refs and p['reference'].startswith('REP-') and len(p['reference']) == 8
            refs.add(p['reference'])
            assert p['dob_offset'] < p['baseline_offset'] <= 0
            days = [v['day'] for v in p['visits']]
            assert days == sorted(set(days)) and days[0] == p['baseline_offset'] and days[-1] < 0
            scored = 0
            for v in p['visits']:
                if v['boxes'] is not None:
                    for dom, val in v['boxes'].items():
                        assert val in STEPS[dom], (dom, val)
                    assert abs(sum(v['boxes'].values()) - v['cdr_sb']) < 1e-9
                if v['cdr_sb'] is not None:
                    assert 0 <= v['cdr_sb'] <= 18 and (v['cdr_sb'] * 2).is_integer()
                    scored += 1
                assert v['mmse'] is None or 0 <= v['mmse'] <= 30
                assert v['adas'] is None or (0 <= v['adas'] <= 85 and abs(v['adas'] * 10 - round(v['adas'] * 10)) < 1e-9)
                assert v['faq'] is None or 0 <= v['faq'] <= 30
                assert v['npi'] is None or 0 <= v['npi'] <= 144
                assert any(v[k] is not None for k in ('cdr_sb', 'mmse', 'adas', 'faq'))
            assert len(p['visits']) < 2 or scored >= 2
    assert len(refs) == EXPECTED_DOCTORS * PATIENTS_PER_DOCTOR


def build():
    doctors = []
    for letter, name, email, specialty in DOCTORS:
        mix = [a if a else rng.choice(EXTRA) for a in MIX]
        rng.shuffle(mix)
        patients = [make_patient(letter, i + 1, arch) for i, arch in enumerate(mix)]
        doctors.append({'letter': letter, 'name': name, 'email': email, 'specialty': specialty, 'patients': patients})
    validate(doctors)
    return doctors


def sql(doctors):
    out = ['-- =============================================================================',
           '-- REPLICA Clinic · roster provisioning · GENERATED by generate_replica_clinic_roster.py (seed %d). Do not edit by hand.' % SEED,
           '-- ONE-TIME script: run once, as the owner role, ONLY in the replica_clinic database, after 0001-0005.',
           '-- It refuses to run on a non-empty database. There is no reset: data persists permanently.',
           '-- Data provenance: all records are fictional research data (../data-provenance.md).',
           '-- No passwords and no predictions are included.',
           '-- =============================================================================', '',
           'BEGIN;', '',
           'DO $$',
           'BEGIN',
           "  IF current_database() <> 'replica_clinic' THEN",
           "    RAISE EXCEPTION 'Provisioning refused: current database is %, expected replica_clinic.', current_database();",
           '  END IF;',
           '  IF EXISTS (SELECT 1 FROM doctors) OR EXISTS (SELECT 1 FROM patients) OR EXISTS (SELECT 1 FROM roster_policy) THEN',
           "    RAISE EXCEPTION 'Provisioning refused: the roster already exists. This script runs only once.';",
           '  END IF;',
           'END', '$$;', '',
           '-- Opt in to roster changes for this transaction only (see roster_guard in 0002).',
           "SET LOCAL replica.roster_provisioning = 'on';", '',
           'INSERT INTO roster_policy (expected_doctors, patients_per_doctor, description) VALUES',
           f"  ({EXPECTED_DOCTORS}, {PATIENTS_PER_DOCTOR}, 'Fixed fictional roster for the REPLICA graduation project: "
           f"{EXPECTED_DOCTORS} doctors x {PATIENTS_PER_DOCTOR} pre-assigned patients.');", '',
           '-- Doctors. password_hash is NULL: an administrator activates each sign-in separately',
           '-- (seed/activate_doctor_login_TEMPLATE.sql); no credential is ever stored in this file.',
           'INSERT INTO doctors (account_type, display_name, email, password_hash, clinic, specialty) VALUES']
    rows = [f"  ('synthetic', {q(d['name'])}, {q(d['email'])}, NULL, {q(CLINIC)}, {q(d['specialty'])})"
            for d in doctors]
    out.append(',\n'.join(rows) + ';')
    out.append('')

    # Compact, data-identical form: one INSERT ... SELECT FROM (VALUES ...) per table.
    # Random draws happen in exactly the same order as the per-doctor version (flags, then report,
    # per doctor), and rows are inserted in the same order, so values and identity ids are unchanged.
    meds = sorted({p['medications'] for d in doctors for p in d['patients']})
    allergies = sorted({p['allergies'] for d in doctors for p in d['patients']})
    cares = sorted({p['care_plan'] for d in doctors for p in d['patients']})
    arr = lambda items: 'ARRAY[' + ', '.join(q(x) for x in items) + ']'
    flag_rows, report_rows = [], []
    reasons = ['Review increased CDR-SB and reported decline in daily functioning.',
               'Review interval history and update the care plan.']
    for d in doctors:
        rapid = [p for p in d['patients'] if p['label'] == 'Rapid decline']
        other = [p for p in d['patients'] if p['label'] == 'Gradual decline']
        for p in rapid[:2]:
            flag_rows.append((p['reference'], 1, rng.randint(2, 20), None))
        if other:
            flag_rows.append((other[0]['reference'], 2, rng.randint(120, 200), rng.randint(60, 110)))
        report_rows.append(((rapid or d['patients'])[0]['reference'], rng.randint(1, 10)))

    out.append('-- Patients: 10 per doctor (doctor resolved by login).')
    out.append('INSERT INTO patients (doctor_id, reference, recorded_condition, date_of_birth, gender, education_years,\n'
               '                      apoe4_allele_count, baseline_date, trajectory_classification, clinical_history,\n'
               '                      medications, allergies, care_plan)')
    out.append('SELECT d.id, v.ref, v.cond, replica_today() - v.dob, v.gender, v.edu::smallint, v.apoe::smallint,\n'
               '       replica_today() - v.base, v.label, v.hist,\n'
               f'       ({arr(meds)})[v.mi],\n       ({arr(allergies)})[v.ai],\n       ({arr(cares)})[v.ci]')
    rows = []
    for d in doctors:
        for p in d['patients']:
            rows.append('  (' + ', '.join([
                q(d['email']), q(p['reference']), q(p['condition']), str(-p['dob_offset']), q(p['gender']),
                num(p['education']), num(p['apoe4']), str(-p['baseline_offset']),
                q(p['label']) if p['label'] else 'NULL', q(p['history']),
                str(meds.index(p['medications']) + 1), str(allergies.index(p['allergies']) + 1),
                str(cares.index(p['care_plan']) + 1)]) + ')')
    out.append('FROM (VALUES\n' + ',\n'.join(rows) + '\n) AS v(doc, ref, cond, dob, gender, edu, apoe, base, label, hist, mi, ai, ci)')
    out.append("JOIN doctors d ON d.email = v.doc")
    out.append('ORDER BY v.ref;')
    out.append('')

    out.append('-- Visits (dates relative to replica_today(); created at 10:00 Riyadh time on the visit date).')
    out.append('INSERT INTO visits (patient_id, visit_date, visit_code, cdr_memory, cdr_orientation, cdr_judgment, cdr_community,\n'
               '                    cdr_home, cdr_personal_care, cdr_sb, mmse, adas_cog13, faq, npi_total, clinician_notes,\n'
               '                    created_by_doctor_id, created_at, updated_at)')
    out.append("SELECT p.id, replica_today() - v.day, p.reference || '-V' || v.n,\n"
               '       v.m::numeric, v.o::numeric, v.j::numeric, v.c::numeric, v.h::numeric, v.pc::numeric, v.sb::numeric,\n'
               '       v.mmse::smallint, v.adas::numeric, v.faq::smallint, v.npi::smallint,\n'
               f'       ({arr(NOTES)})[v.note],\n'
               "       p.doctor_id,\n"
               "       ((replica_today() - v.day) + time '10:00') AT TIME ZONE 'Asia/Riyadh',\n"
               "       ((replica_today() - v.day) + time '10:00') AT TIME ZONE 'Asia/Riyadh'")
    rows = []
    for d in doctors:
        for p in d['patients']:
            for k, v in enumerate(p['visits']):
                b = v['boxes']
                boxes = [num(float(b[x])) if b else 'NULL' for x in DOMAINS]
                rows.append('  (' + ', '.join([q(p['reference']), str(-v['day']), str(k + 1)] + boxes + [
                    num(v['cdr_sb']), num(v['mmse']), num(v['adas']), num(v['faq']), num(v['npi']),
                    str(NOTES.index(v['notes']) + 1)]) + ')')
    out.append('FROM (VALUES\n' + ',\n'.join(rows) + '\n) AS v(ref, day, n, m, o, j, c, h, pc, sb, mmse, adas, faq, npi, note)')
    out.append('JOIN patients p ON p.reference = v.ref')
    out.append('ORDER BY v.ref, v.n;')
    out.append('')

    out.append('-- Follow-up flags: rapid decliners are open; one earlier flag per doctor is resolved (history, D3).')
    out.append('INSERT INTO follow_up_flags (patient_id, reason, flagged_by_doctor_id, flagged_at, resolved_at, resolved_by_doctor_id)')
    out.append(f'SELECT p.id, ({arr(reasons)})[v.r], p.doctor_id, now() - make_interval(days => v.flagged),\n'
               '       now() - make_interval(days => v.resolved),\n'
               '       CASE WHEN v.resolved IS NULL THEN NULL ELSE p.doctor_id END')
    rows = [f"  ({i + 1}, {q(ref)}, {r}, {fl}, {num(res)})" for i, (ref, r, fl, res) in enumerate(flag_rows)]
    out.append('FROM (VALUES\n' + ',\n'.join(rows) + '\n) AS v(ord, ref, r, flagged, resolved)')
    out.append('JOIN patients p ON p.reference = v.ref')
    out.append('ORDER BY v.ord;')
    out.append('')

    out.append('-- One draft report per doctor: a snapshot built from the seeded rows (same layout as the website).')
    rows = [f"  ({i + 1}, {q(ref)}, {ago})" for i, (ref, ago) in enumerate(report_rows)]
    out.append("""INSERT INTO reports (patient_id, created_by_doctor_id, title, content, delivery_status, created_at)
SELECT p.id, p.doctor_id, 'Cognitive review — ' || p.reference,
       concat_ws(E'\\n',
         'REPLICA Clinic', 'Cognitive review — ' || p.reference, 'Patient ID: ' || p.reference,
         'Condition: ' || p.recorded_condition, '', 'Clinical history', coalesce(p.clinical_history, 'No history recorded.'), '',
         'Medications', coalesce(p.medications, 'Not recorded'), 'Allergies', coalesce(p.allergies, 'Not recorded'),
         'Care plan', coalesce(p.care_plan, 'Not recorded'), '', 'Recorded assessments',
         (SELECT string_agg(to_char(v.visit_date, 'YYYY-MM-DD')
                  || ' | CDR-SB: ' || coalesce(v.cdr_sb::text, 'Not recorded')
                  || ' | MMSE: ' || coalesce(v.mmse::text, 'Not recorded')
                  || ' | ADAS-Cog 13: ' || coalesce(v.adas_cog13::text, 'Not recorded')
                  || ' | FAQ: ' || coalesce(v.faq::text, 'Not recorded')
                  || ' | NPI: ' || coalesce(v.npi_total::text, 'Not recorded'), E'\\n' ORDER BY v.visit_date)
            FROM visits v WHERE v.patient_id = p.id),
         '', 'No model forecast has been generated.'),
       'draft', now() - make_interval(days => r.ago)
FROM (VALUES
""" + ',\n'.join(rows) + """
) AS r(ord, ref, ago)
JOIN patients p ON p.reference = r.ref
ORDER BY r.ord;""")
    out.append('')

    out += ['-- Post-conditions: abort (and roll back everything) unless the roster matches roster_policy.',
            'DO $$',
            'DECLARE',
            '  problems text;',
            'BEGIN',
            "  SELECT string_agg(problem, ' ') INTO problems FROM roster_violations();",
            '  IF problems IS NOT NULL THEN',
            "    RAISE EXCEPTION 'Roster does not match roster_policy: %', problems;",
            '  END IF;',
            "  IF EXISTS (SELECT 1 FROM doctors WHERE account_type <> 'synthetic' OR password_hash IS NOT NULL) THEN",
            "    RAISE EXCEPTION 'Provisioned accounts must be roster accounts without stored passwords.';",
            '  END IF;',
            '  IF EXISTS (SELECT 1 FROM prediction_runs) THEN',
            "    RAISE EXCEPTION 'The roster must not contain predictions.';",
            '  END IF;',
            'END', '$$;', '', 'COMMIT;', '']
    return '\n'.join(out)


if __name__ == '__main__':
    doctors = build()
    target = Path(__file__).with_name('replica_clinic_roster.sql')
    target.write_text(sql(doctors), encoding='utf-8')
    visits = [v for d in doctors for p in d['patients'] for v in p['visits']]
    print(f'wrote {target.name}: {len(doctors)} doctors, {sum(len(d["patients"]) for d in doctors)} patients, {len(visits)} visits')
    for d in doctors:
        arche = {}
        for p in d['patients']:
            arche[p['archetype']] = arche.get(p['archetype'], 0) + 1
        print(' ', d['letter'], d['name'], '|', len(d['patients']), 'patients |',
              sum(len(p['visits']) for p in d['patients']), 'visits |', dict(sorted(arche.items())))
    print('visits with full CDR boxes:', sum(v['boxes'] is not None for v in visits),
          '| CDR-SB only:', sum(v['boxes'] is None and v['cdr_sb'] is not None for v in visits),
          '| no CDR-SB:', sum(v['cdr_sb'] is None for v in visits))
    for k in ('mmse', 'adas', 'faq', 'npi'):
        print(f'  {k} missing: {sum(v[k] is None for v in visits)}/{len(visits)}')
    single = sum(len(p['visits']) == 1 for d in doctors for p in d['patients'])
    print('patients with a single visit (not forecast-eligible):', single)

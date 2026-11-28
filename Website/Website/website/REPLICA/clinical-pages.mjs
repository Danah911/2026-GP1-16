import { progression } from './progression.mjs';
import { interviewSections, interviewFields, unpackNotes, interviewText } from './cdr-interview.mjs';
import { domains } from './assessments.mjs';
import { icon } from './icons.mjs';
import * as V from './viz.mjs';

const { esc: e, fmt, signed, ago, longDate, present, today } = V;
const head = (title, subtitle = '', control = '', eyebrow = '') => `<header class="page-head"><div>${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}<h1>${title}</h1>${subtitle ? `<p class="lede">${subtitle}</p>` : ''}</div>${control ? `<div class="head-actions">${control}</div>` : ''}</header>`;
const btn = (href, label, cls = 'btn', ic = '') => `<a class="${cls}" href="${href}">${ic ? icon(ic, 'ic ic-s') : ''}${label}</a>`;
const empty = (title, body = '') => `<div class="empty-state">${icon('check', 'ic')}<p><strong>${title}</strong>${body ? `<span>${body}</span>` : ''}</p></div>`;
const shortCondition = c => /mci|mild cognitive/i.test(c || '') ? 'MCI' : /alzheimer/i.test(c || '') ? 'AD dementia' : /dementia/i.test(c || '') ? 'Dementia' : (c || 'Not recorded');
const trendKey = t => ({ 'No recorded change':'stable', 'Score decreased':'decreased', 'Slow decline':'slow', 'Intermediate decline':'gradual', 'Rapid decline':'rapid' }[t] || 'none');
const trendPill = (t, reason = '') => t ? `<span class="pill t-${trendKey(t)}" title="${e(reason)}">${e(t)}</span>` : '';
const rateClass = n => n === null ? 'none' : n > .05 ? 'up' : n < -.05 ? 'down' : 'flat';
const longToday = () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Riyadh' });

// ---------- shared patient row (overview ledger and directory) ----------
function ledgerRow(r, variant) {
  const g = r.gender === 'Female' ? 'F' : r.gender === 'Male' ? 'M' : '—';
  const attrs = `data-row data-ref="${e(r.reference)}" data-latest="${r.latest ?? -1}" data-change="${r.perYear ?? -99}" data-since="${r.since ?? 99999}" data-flag="${r.flag ? 1 : 0}" data-trend="${trendKey(r.trend)}"`;
  const rate = `<span class="l-rate ${rateClass(r.perYear)}" ${r.perYear === null ? 'title="Needs two scored visits at least 365 days apart"' : ''}>${r.perYear === null ? (r.change.recent ? signed(r.change.recent.delta) + '<small>last visit</small>' : '—') : (r.perYear > 0 ? '+' : '') + r.perYear.toFixed(2) + '<small>/yr</small>'}</span>`;
  const last = `<span class="l-last">${r.flag ? `<i class="flag-dot" title="Open follow-up">${icon('flag', 'ic ic-xs')}<span class="sr">Open follow-up. </span></i>` : ''}${ago(r.lastVisit)}</span>`;
  const scale = `<span class="l-scale">${V.severityScale(r.first, r.latest)}<b class="l-val">${fmt(r.latest)}</b></span>`;
  const id = variant === 'directory'
    ? `<span class="l-id"><strong>${e(r.reference)}</strong><small>${e(r.gender || 'Gender not recorded')}${r.age !== null ? ' · ' + r.age + ' y' : ''}</small></span><span class="l-cond"><span>${e(r.condition)}</span>${trendPill(r.trend, r.change.reason)}${!r.trend && r.change.recent ? `<small>Latest change ${signed(r.change.recent.delta)} · annual rate pending</small>` : ''}</span>`
    : `<span class="l-id"><strong>${e(r.reference)}</strong><small>${g} · ${r.age ?? '—'} · ${e(shortCondition(r.condition))}</small></span>`;
  return `<li ${attrs}><a class="ledger-row" href="/patient?patient=${r.id}">${id}${scale}${variant === 'directory' ? '' : rate}${last}${icon('chevron', 'ic ic-s l-go')}</a></li>`;
}
const scaleKey = () => `<footer class="scale-key"><span class="key-title">CDR-SB bands</span>${V.BANDS.slice(1).map((b, i) => `<span><i class="band b${i + 1}"></i>${b.label} <small>${b.range}</small></span>`).join('')}<span class="key-marks"><i class="ring"></i>First visit <i class="dot"></i>Latest</span></footer>`;

function ledger(rows, variant) {
  const count = f => rows.filter(f).length;
  const filters = variant === 'directory'
    ? [['all', 'All', rows.length], ['stable', 'No change', count(r => trendKey(r.trend) === 'stable')], ['slow','Slow',count(r => trendKey(r.trend) === 'slow')], ['gradual', 'Intermediate', count(r => trendKey(r.trend) === 'gradual')], ['rapid', 'Rapid', count(r => trendKey(r.trend) === 'rapid')]]
    : [['all', 'All', rows.length], ['flag', 'Follow-up', count(r => r.flag)], ['rapid', 'Rapid decline', count(r => trendKey(r.trend) === 'rapid')]];
  const sorted = [...rows].sort(variant === 'directory' ? (a, b) => a.reference.localeCompare(b.reference) : (a, b) => (b.latest ?? -1) - (a.latest ?? -1));
  const cols = variant === 'directory' ? ['Patient', 'Condition', 'CDR-SB · 0–18', 'Last visit'] : ['Patient', 'CDR-SB · 0–18', 'Change', 'Last visit'];
  return `<section class="panel ledger ledger-${variant}" id="ledger" data-ledger aria-labelledby="ledger-title">
    <header class="panel-head"><div><h2 id="ledger-title" class="panel-title">${variant === 'directory' ? 'Assigned patients' : 'Patients at a glance'}</h2></div>
    <div class="ledger-tools">${variant === 'directory' ? `<label class="search">${icon('search', 'ic ic-s')}<span class="sr">Search patients</span><input type="search" data-ledger-search placeholder="Search ID, condition, gender"></label>` : ''}
      <div class="seg" role="group" aria-label="Filter patients">${filters.map(([k, l, n], i) => `<button type="button" data-filter="${k}" aria-pressed="${i === 0}">${l}<b>${n}</b></button>`).join('')}</div>
</div></header>
    <div class="ledger-cols" aria-hidden="true">${cols.map(c => `<span>${c}</span>`).join('')}</div>
    <ol class="ledger-rows">${sorted.map(r => ledgerRow(r, variant)).join('')}</ol>
    ${rows.length ? '' : '<p class="muted pad">No patients are assigned to your account yet.</p>'}
    <p class="ledger-empty muted pad" data-ledger-empty hidden>No patients match this view.</p>
    <p class="sr" role="status" data-ledger-status></p>
    ${scaleKey()}</section>`;
}

// ---------- overview ----------
function overview(data) {
  const patients = data.patients || [];
  const visits = data.cohortVisits || [];
  const rows = V.cohortRows(patients, visits, data.flags);
  const recent = visits.filter(v => V.daysBetween(v.date) <= 90).length;
  const mci = patients.filter(p => /mci|mild cognitive impairment/i.test(p.condition)).length;
  const dementia = patients.filter(p => /dementia|alzheimer/i.test(p.condition)).length;
  const rising = rows.filter(r => r.perYear !== null && r.perYear > .05).sort((a, b) => b.perYear - a.perYear).slice(0, 3);
  const drafts = (data.reports || []).filter(r => !r.delivery_status || r.delivery_status === 'draft');
  const oldestFlag = data.flags.length ? Math.max(...data.flags.map(f => V.daysBetween(f.created))) : null;

  const pulse = `<section class="pulse" aria-label="Summary">
    <a class="pulse-item" href="/patients"><span class="pulse-label">Patients</span><strong>${patients.length}</strong><span class="pulse-sub">${mci} MCI · ${dementia} dementia</span></a>
    <a class="pulse-item ${data.flags.length ? 'alert' : ''}" href="/follow-up"><span class="pulse-label">Open follow-ups</span><strong>${data.flags.length}</strong><span class="pulse-sub">${oldestFlag !== null ? 'Oldest open ' + oldestFlag + ' days' : 'Nothing waiting'}</span></a>
    <a class="pulse-item" href="/visits"><span class="pulse-label">Visits · last 90 days</span><strong>${recent}</strong></a>
<a class="pulse-item" href="/reports"><span class="pulse-label">Draft reports</span><strong>${drafts.length}</strong></a>
  </section>`;

  const attention = `<aside class="attention" aria-labelledby="att-title"><h2 id="att-title">Largest CDR-SB increase</h2>${rising.length ? `<ul>${rising.map(r => `<li><a class="att-rise" href="/patient?patient=${r.id}"><strong>${e(r.reference)}</strong><b>${r.perYear > 0 ? '+' : ''}${r.perYear.toFixed(2)}/yr</b></a></li>`).join('')}</ul>` : (rows.some(r => r.change.recent?.delta > 0 && r.perYear === null) ? '<p>Recent increases recorded. Annual comparison needs 365 days of history.</p>' : '<p>No annual increases recorded.</p>')}</aside>`;

  const groups = [['No recorded change','t-stable'],['Score decreased','t-decreased'],['Slow decline','t-slow'],['Intermediate decline','t-gradual'],['Rapid decline','t-rapid']].map(([t,c]) => [t,rows.filter(r => r.trend === t).length,c]);
  const lower = `<div class="ov-lower">
    <section class="panel"><h2 class="panel-title">Cohort composition</h2>
      <div class="comp"><h3>Recorded CDR-SB change</h3>${V.stacked(groups, 'Trajectory classification')}${rows.some(r=>!r.trend)?`<p class="panel-sub">${rows.filter(r=>r.trend).length} of ${rows.length} patients have sufficient history.</p>`:''}</div>
      <div class="comp"><h3>Recorded condition</h3>${V.stacked([['MCI', mci, 'c-mci'], ['Dementia', dementia, 'c-dem'], ['Other', patients.length - mci - dementia, 'c-other']], 'Recorded condition')}</div></section>
    <section class="panel"><header class="panel-head tight"><div><h2 class="panel-title">Draft reports</h2><p class="panel-sub">Snapshots not yet sent</p></div>${btn('/reports', 'All reports', 'link-btn')}</header>
      ${drafts.length ? `<ul class="doc-list">${drafts.slice(0, 4).map(r => `<li><a href="/reports/view/${r.id}">${icon('reports', 'ic')}<span><strong>${e(r.title)}</strong><small>${e(r.name)} · ${longDate(r.created)}</small></span></a></li>`).join('')}</ul>` : empty('No drafts', 'Create a report from the Reports page.')}</section>
  </div>`;

  return head('Your workspace') +
    pulse + `<div class="ov-grid">${ledger(rows, 'overview')}${attention}</div>` + lower;
}

// ---------- patient record ----------
function changeSummary(change) {
  const recent = change.recent;
  const lastChange = recent ? `Latest CDR-SB change: ${signed(recent.delta)} since ${longDate(recent.from)}.` : 'Record two CDR-SB scores to compare visits.';
  const annual = change.rate === null ? change.reason : `Annual change: ${signed(change.rate)} points/year · ${longDate(change.first)} – ${longDate(change.last)}.`;
  return `<p class="panel-sub change-summary" role="status">${e(lastChange)} <span>${e(annual)}</span></p>`;
}

function instrument(m, visits) {
  const vals = visits.filter(v => present(v[m.key]));
  const last = vals.at(-1), prev = vals.at(-2), first = vals[0];
  if (!last) return `<div class="inst"><header><h2>${m.label}</h2><span class="inst-range">0–${m.max}</span></header><p class="inst-value"><strong class="none">—</strong></p><p class="inst-foot">Not recorded yet</p></div>`;
  const d = prev ? last[m.key] - prev[m.key] : null;
  const worse = d !== null && d !== 0 && (m.worseUp ? d > 0 : d < 0);
  const tone = d === null || d === 0 ? 'same' : worse ? 'worse' : 'better';
  return `<div class="inst" title="${e(m.name)}"><header><h2>${m.label}</h2><span class="inst-range">0–${m.max} · ${m.worseUp ? 'higher is more impaired' : 'higher is better'}</span></header>
    <p class="inst-value"><strong>${fmt(last[m.key])}</strong>${d !== null ? `<span class="delta ${tone}">${d === 0 ? 'No change' : (d > 0 ? '▲ ' : '▼ ') + fmt(Math.abs(d))}<small>vs ${longDate(prev.date)}</small></span>` : '<span class="delta same">First recording</span>'}</p>
    <p class="inst-foot">${longDate(last.date)}</p></div>`;
}

function forecastPanel(data, scoredCount) {
  const result = data.forecast;
  const base = `/patient?patient=${data.patient.id}&forecast=1`;
  if (!result) {
    const ready = scoredCount >= 2;
    return `<section class="panel forecast" aria-labelledby="fc-title"><header class="panel-head tight"><h2 class="panel-title" id="fc-title">${icon('forecast', 'ic')}CDR-SB forecast</h2></header>
      ${data.forecastError ? `<p class="callout warn" role="alert">${icon('info', 'ic ic-s')}${e(data.forecastError)}</p>` : ''}
      <p class="forecast-intro">Estimates at 6, 12 and 24 months from the recorded visits, each with a 90% interval.</p>
      <ol class="forecast-steps ghost" aria-hidden="true"><li>+6 mo</li><li>+12 mo</li><li>+24 mo</li></ol>
      ${ready ? `<a class="btn wide" href="${base}" data-forecast-link>View forecast</a>` : `<p class="muted small">Needs at least two visits with a CDR-SB score.</p>`}
      <p class="fine">${icon('shield', 'ic ic-xs')}A model estimate to support clinical judgment. It is not a diagnosis and is not saved to the record.</p></section>`;
  }
  const preds = result.predictions;
  const lo = Math.max(0, Math.floor(Math.min(...preds.map(p => p.lower_90), data.visits.filter(v => present(v.score)).at(-1)?.score ?? 18) - 1));
  const hi = Math.min(18, Math.ceil(Math.max(...preds.map(p => p.upper_90)) + 1));
  return `<section class="panel forecast has-result" aria-labelledby="fc-title"><header class="panel-head tight"><h2 class="panel-title" id="fc-title">${icon('forecast', 'ic')}CDR-SB forecast</h2><span class="pill soft">From ${longDate(result.lastVisit)}</span></header>
    ${preds.some(p => p.mean < 0 || p.mean > 18) ? `<p class="callout warn" role="alert">${icon('info', 'ic ic-s')}An estimate falls outside the 0–18 scale. Review the model before using it.</p>` : ''}
    <ul class="forecast-rows">${preds.map(p => `<li><span class="h">+${p.months} mo</span>${V.forecastRange(p, lo, hi)}<span class="v"><strong>${p.mean.toFixed(1)}</strong><small>${p.lower_90.toFixed(1)}–${p.upper_90.toFixed(1)}</small></span></li>`).join('')}</ul>
    <p class="frange-axis-labels" aria-hidden="true"><span></span><span><span>${lo}</span><span>CDR-SB</span><span>${hi}</span></span><span></span></p>
    <p class="forecast-key" aria-hidden="true"><span><i class="fk-dot"></i>Estimate</span><span><i class="fk-band"></i>90% prediction interval</span></p>
    <details class="values"><summary>Exact values</summary><table class="data"><thead><tr><th>Horizon</th><th class="num">Estimate</th><th class="num">90% prediction interval</th></tr></thead><tbody>${preds.map(p => `<tr><td>+${p.months} months</td><td class="num">${p.mean.toFixed(2)}</td><td class="num">${p.lower_90.toFixed(2)}–${p.upper_90.toFixed(2)}</td></tr>`).join('')}</tbody></table></details>
    ${result.missingStatic.length ? `<p class="muted small">Missing inputs handled by the model: ${e(result.missingStatic.join(', '))}.</p>` : ''}
    ${result.educationOutOfRange ? '<p class="muted small">Education is above the model’s range and was treated as missing.</p>' : ''}
    <a class="btn ghost wide" href="${base}" data-forecast-link>Update forecast</a>
    <p class="fine">${icon('shield', 'ic ic-xs')}A model estimate, not a diagnosis. Trained on ADNI data for MCI; interpret outside that group with care. Not saved to the record.</p></section>`;
}

function patientPage(data) {
  const p = data.patient, v = data.visits.slice().sort((a,b)=>a.date.localeCompare(b.date)), scored = v.filter(x => present(x.score));
  const change = progression(v);
  const flag = (data.flags || []).find(f => f.patient === p.id);
  const a = V.age(p.dob);
  const series = v.map(x => ({ date: x.date, score: x.score, mmse: x.mmse, adas13: x.adas13, faq: x.faq }));
  const fc = data.forecast ? { lastVisit: data.forecast.lastVisit, predictions: data.forecast.predictions.map(q => ({ months: q.months, mean: q.mean, lower: q.lower_90, upper: q.upper_90, years: q.delta_years })) } : null;
  const facts = [p.gender, a !== null ? a + ' years' : null, p.condition, p.baseline ? 'Baseline ' + longDate(p.baseline) : null, v.length + (v.length === 1 ? ' visit' : ' visits')].filter(Boolean);
  const detail = [['Clinical history', p.history], ['Medications', p.medications], ['Allergies', p.allergies], ['Care plan', p.care_plan]];
  const side = [['Education', present(p.education_years) ? p.education_years + ' years' : null], ['APOE4 alleles', p.apoe4_allele_count], ['Baseline', p.baseline ? longDate(p.baseline) : null], ['Contact', p.phone]];
  const history = data.history || [];

  return `<a class="back-link" href="/patients">${icon('back', 'ic ic-s')}Patients</a>
  <header class="patient-hero">
    <div><h1>${e(p.reference)}</h1>
      <p class="facts">${facts.map(f => `<span>${e(f)}</span>`).join('')}</p>
      <p class="chips">${trendPill(change.label, change.reason)}${flag ? `<a class="pill flagged" href="/follow-up">${icon('flag', 'ic ic-xs')}Follow-up open</a>` : ''}</p></div>
    <div class="head-actions">${btn('/patients/edit?patient=' + p.id, 'Edit', 'btn ghost', 'edit')}</div>
  </header>
  ${changeSummary(change)}
  ${data.recorded ? `<p class="toast" role="status">${icon('check', 'ic ic-s')}Assessment recorded. <a href="#tab-visits">See the visit</a></p>` : ''}
  ${flag ? `<p class="callout flag">${icon('flag', 'ic ic-s')}<span><strong>Marked for follow-up ${V.daysBetween(flag.created)} days ago.</strong> ${e(flag.reason)}</span></p>` : ''}
  <section class="instruments" aria-label="Latest scores">${V.MEASURES.map(m => instrument(m, v)).join('')}</section>
  <div class="pt-grid">
    <section class="panel chart-panel" aria-labelledby="chart-title"><header class="panel-head tight"><div><h2 class="panel-title" id="chart-title">CDR-SB trajectory</h2><p class="panel-sub" data-chart-caption>Recorded scores by visit date</p></div>
      </header>
      ${v.length ? `<div class="pchart" id="patient-chart" tabindex="0" role="img" aria-label="Recorded ${e(p.reference)} scores over time. Use the arrow keys to step through visits; exact values are in the visits table." data-visits="${e(JSON.stringify(series))}" data-forecast="${e(JSON.stringify(fc))}"><p class="muted pad">Loading chart…</p></div>
      <div class="chart-legend" aria-hidden="true"><span><i class="lg-line"></i>Recorded</span>${fc ? '<span><i class="lg-dash"></i>Forecast</span><span><i class="lg-band"></i>90% interval</span>' : ''}<span class="lg-bands"><i class="band b1"></i><i class="band b2"></i><i class="band b3"></i><i class="band b4"></i>CDR-SB bands</span></div>`
      : `<div class="chart-empty"><p><strong>No assessments yet</strong><span>Scores will appear here after the first visit.</span></p></div>`}
    </section>
    ${forecastPanel(data, scored.length)}
  </div>
  <div class="pt-lower">
    <section class="panel context" aria-labelledby="ctx-title"><header class="panel-head tight"><h2 class="panel-title" id="ctx-title">Clinical background</h2></header>
      <dl><div><dt>Clinical history</dt><dd>${e(p.history || 'Not recorded')}</dd></div><div><dt>Allergies</dt><dd class="${p.allergies && !/^no known|^none/i.test(p.allergies) ? 'alert' : ''}">${e(p.allergies || 'Not recorded')}</dd></div><div><dt>Medications</dt><dd>${e(p.medications || 'Not recorded')}</dd></div><div><dt>Care plan</dt><dd>${e(p.care_plan || 'Not recorded')}</dd></div></dl>
      </section></div>
  <section class="panel tabs" data-tabs>
    <div class="tablist" role="tablist" aria-label="Record sections">
      <button type="button" role="tab" id="tab-visits" aria-controls="panel-visits" aria-selected="true">Visits <b>${v.length}</b></button>
      <button type="button" role="tab" id="tab-record" aria-controls="panel-record" aria-selected="false">Clinical record</button>
      <button type="button" role="tab" id="tab-history" aria-controls="panel-history" aria-selected="false">Record history <b>${history.length}</b></button>
    </div>
    <div role="tabpanel" id="panel-visits" aria-labelledby="tab-visits" class="tabpanel">
      ${v.length ? `<div class="table-scroll"><table class="data"><thead><tr><th>Date</th><th class="num">CDR-SB</th><th class="num">MMSE</th><th class="num">ADAS-Cog 13</th><th class="num">FAQ</th><th class="num">NPI</th><th>Notes</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${[...v].reverse().map(x => `<tr><td class="nowrap">${longDate(x.date)}</td>${['score', 'mmse', 'adas13', 'faq', 'npi_total'].map(k => `<td class="num">${x[k] ?? '—'}</td>`).join('')}<td class="note">${renderVisitNotes(x.notes)}</td><td><a class="row-action" href="/visits/edit?id=${x.id}" aria-label="Correct the ${e(x.date)} assessment">${icon('edit', 'ic ic-s')}<span>Correct</span></a></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted pad">No visits recorded.</p>'}
    </div>
    <div role="tabpanel" id="panel-record" aria-labelledby="tab-record" class="tabpanel">
      <div class="record-grid">
      <dl class="record-side">${side.map(([k, val]) => `<div><dt>${k}</dt><dd>${present(val) ? e(val) : 'Not recorded'}</dd></div>`).join('')}<div><dt>Recorded CDR-SB change</dt><dd>${e(change.label || change.reason)}</dd></div></dl></div>
    </div>
    <div role="tabpanel" id="panel-history" aria-labelledby="tab-history" class="tabpanel">
      ${history.length ? `<ol class="timeline">${history.map(h => `<li><time>${e(h.changed_at)}</time><p><strong>${e((h.changed_fields || []).join(', ').replaceAll('_', ' ') || 'Record updated')}</strong> · ${e(h.changed_by)}</p>${h.change_note ? `<p class="muted">${e(h.change_note)}</p>` : ''}</li>`).join('')}</ol>` : '<p class="muted pad">No changes since the record was created.</p>'}
    </div>
  </section>`;
}

// ---------- visits ----------
function visitsPage(data) {
  const rows = data.rows || [];
  const prior = new Map();
  [...rows].reverse().forEach(r => { r.prev = prior.get(r.patient) ?? null; if (present(r.score)) prior.set(r.patient, r.score); });
  const months = new Map();
  for (const r of rows) { const k = r.date.slice(0, 7); if (!months.has(k)) months.set(k, []); months.get(k).push(r); }
  const monthName = k => new Date(Date.UTC(+k.slice(0, 4), +k.slice(5) - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const quickAdd = data.patients.length ? `<details class="drawer" ${rows.length ? '' : 'open'}><summary class="btn ghost">${icon('plus', 'ic ic-s')}Quick visit entry</summary>
    <form class="drawer-body form-grid" method="post" action="/visits"><p class="muted small span-all">For scores recorded elsewhere. Use Assessments in the sidebar for the full CDR interview.</p>
    <label class="field"><span>Patient</span><select name="patient" required>${data.patients.map(p => `<option value="${p.id}">${e(p.reference)}</option>`).join('')}</select></label>
    <label class="field"><span>Visit date</span><input name="date" type="date" max="${today()}" required></label>
    <label class="field"><span>CDR-SB score</span><input name="score" type="number" min="0" max="18" step="0.5"><small>Optional · 0–18 in half points</small></label>
    <label class="field span-all"><span>Notes</span><textarea name="notes" maxlength="8000" rows="3"></textarea></label>
    <div class="form-actions span-all"><button class="btn" type="submit">Add visit</button></div></form></details>` : '';
  return head('Visits', rows.length + ' recorded across your patients', '') +
    `<div class="toolbar" data-filter-scope="visits"><label class="search">${icon('search', 'ic ic-s')}<span class="sr">Search visits</span><input type="search" data-filter-input placeholder="Search by patient, date or note"></label>${quickAdd}</div>
    <section class="panel log ${months.size > 6 ? 'collapsed' : ''}" data-filter-list="visits" data-log>${rows.length ? [...months].map(([k, list], index) => `<section class="log-month ${index >= 6 ? 'older' : ''}" data-filter-group><h2 class="log-head">${monthName(k)}<span>${list.length} visit${list.length === 1 ? '' : 's'}</span></h2><ol>${list.map(r => {
      const d = present(r.score) && present(r.prev) ? r.score - r.prev : null;
      const day = new Date(Date.parse(r.date));
      return `<li class="log-row" data-filter-row><time datetime="${r.date}"><b>${day.getUTCDate()}</b><small>${day.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })}</small></time>
        <a class="log-patient" href="/patient?patient=${r.patient}">${e(r.name)}</a>
        <span class="log-score"><span class="lbl">CDR-SB</span><strong>${fmt(r.score)}</strong>${d !== null ? `<span class="delta ${d > 0 ? 'worse' : d < 0 ? 'better' : 'same'}">${d === 0 ? '±0' : signed(d)}</span>` : ''}</span>
        <span class="log-score"><span class="lbl">MMSE</span><strong>${fmt(r.mmse)}</strong></span>
        <span class="log-note">${e(unpackNotes(r.notes).notes)}</span>
        <a class="row-action" href="/visits/edit?id=${r.id}">${icon('edit', 'ic ic-s')}<span>Correct</span></a></li>`;
    }).join('')}</ol></section>`).join('') : empty('No visits recorded', 'Record an assessment to start a patient’s trajectory.')}
    <p class="muted pad" data-filter-empty hidden>No visits match your search.</p>
    ${months.size > 6 ? `<div class="log-more"><button type="button" class="btn ghost" data-log-more>Show ${rows.filter(r => ![...months.keys()].slice(0, 6).includes(r.date.slice(0, 7))).length} earlier visits</button></div>` : ''}</section>`;
}

// ---------- follow-up ----------
function followUp(data) {
  const rows = V.cohortRows(data.patients || [], data.cohortVisits || [], []);
  const byId = new Map(rows.map(r => [r.id, r]));
  const open = data.flags || [], done = data.resolvedFlags || [];
  const selectPatients = `<label class="field"><span>Patient</span><select name="patient" required><option value="">Choose a patient</option>${(data.patients || []).map(p => `<option value="${p.id}">${e(p.reference)}</option>`).join('')}</select></label>`;
  return head('Follow-up', open.length ? `${open.length} patient${open.length === 1 ? '' : 's'} waiting for review` : 'Nothing waiting for review', '<a class="btn" href="#mark-patient" data-open-drawer="mark-patient">' + icon('flag', 'ic ic-s') + 'Mark a patient</a>') +
    `<details class="drawer block" id="mark-patient"><summary class="drawer-sum">Mark a patient for follow-up</summary><form class="drawer-body form-grid" action="/flags" method="post">${selectPatients}<label class="field span-all"><span>Reason</span><textarea name="reason" required maxlength="2000" rows="3" placeholder="What should be reviewed, and why?"></textarea><small>If the patient already has an open flag, its reason is updated.</small></label><div class="form-actions span-all"><button class="btn" type="submit">Save follow-up flag</button></div></form></details>
    <section class="queue" aria-label="Open follow-ups">${open.length ? open.map(f => {
      const r = byId.get(f.patient), days = V.daysBetween(f.created);
      return `<article class="queue-item ${days > 30 ? 'aged' : ''}"><div class="q-who"><a href="/patient?patient=${f.patient}"><strong>${e(f.reference)}</strong></a><span class="q-age">${icon('clock', 'ic ic-xs')}${days} days open</span><small>Marked ${longDate(f.created)}</small></div>
        <p class="q-reason">${e(f.reason)}</p>
        <div class="q-trend">${r ? V.sparkline(r.series, { label: f.reference + ' CDR-SB over time' }) : ''}<span><small>Latest CDR-SB</small><strong>${fmt(r?.latest)}</strong></span></div>
        <form method="post" action="/flags/resolve"><input type="hidden" name="id" value="${f.id}"><button class="btn ghost" type="submit">${icon('check', 'ic ic-s')}Mark reviewed</button></form></article>`;
    }).join('') : `<div class="panel">${empty('All caught up', 'No patients are marked for follow-up.')}</div>`}</section>
    <details class="panel reviewed" ${open.length ? '' : 'open'}><summary><h2 class="panel-title">Reviewed flags</h2><span class="count">${done.length}</span></summary>
      ${done.length ? `<div class="table-scroll"><table class="data"><thead><tr><th>Patient</th><th>Marked</th><th>Reviewed</th><th>Reason</th></tr></thead><tbody>${done.map(f => `<tr><td><a href="/patient?patient=${f.patient}">${e(f.reference)}</a></td><td class="nowrap">${e(f.created)}</td><td class="nowrap">${e(f.resolved)}</td><td>${e(f.reason)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted pad">No reviewed flags yet.</p>'}</details>`;
}

// ---------- reports ----------
function reportsPage(data) {
  const rows = data.rows || [];
  const sent = rows.filter(r => r.delivery_status === 'sent').length;
  return head('Reports', rows.length ? `${rows.length} snapshot${rows.length === 1 ? '' : 's'} · ${rows.length - sent} draft, ${sent} sent` : 'Snapshots of a patient record at a point in time', btn('/reports/new', 'Create report', 'btn', 'plus')) +
    `<section class="panel"><div class="toolbar inset" data-filter-scope="reports"><label class="search">${icon('search', 'ic ic-s')}<span class="sr">Search reports</span><input type="search" data-filter-input placeholder="Search by title or patient"></label></div>
    ${rows.length ? `<ul class="report-list" data-filter-list="reports">${rows.map(r => `<li data-filter-row><span class="doc-icon">${icon('reports', 'ic')}</span>
      <span class="r-main"><a href="/reports/view/${r.id}"><strong>${e(r.title)}</strong></a><small>R-${r.id} · <a href="/patient?patient=${r.patient}">${e(r.name)}</a> · ${longDate(r.created)}</small></span>
      <span class="pill ${r.delivery_status === 'sent' ? 'sent' : 'draft'}">${r.delivery_status === 'sent' ? 'Sent' : 'Draft · Not sent'}</span>
      <span class="r-actions"><a class="icon-btn" href="/reports/view/${r.id}" aria-label="View report R-${r.id}" title="View and print">${icon('view', 'ic ic-s')}</a><a class="icon-btn" href="/reports/download/${r.id}" aria-label="Download report R-${r.id}" title="Download">${icon('download', 'ic ic-s')}</a></span></li>`).join('')}</ul>
      <p class="muted pad" data-filter-empty="reports" role="status" hidden>No reports match your search.</p>` : empty('No reports created', 'Open a patient and choose Report to save a snapshot.')}</section>`;
}

// ---------- assessment ----------
const ratingName = { 0: 'None', .5: 'Questionable', 1: 'Mild', 2: 'Moderate', 3: 'Severe' };
function assessmentPage(patients) {
  const selectPatients = `<label class="field"><span>Patient</span><select name="patient" required><option value="">Choose a patient</option>${patients.map(p => `<option value="${p.id}" data-baseline="${e(p.baseline)}">${e(p.reference)}</option>`).join('')}</select></label>`;
  return head('New assessment') +
    `<form id="assessment-form" method="post" action="/assessments"><div class="assess-layout"><div class="assess-main">
    ${renderInterview()}
    <h2 class="panel-title">Clinician domain ratings</h2><p class="muted">Rate cognitive decline using the interview. Interview answers are not added to CDR-SB.</p>
    ${domains.map((d, n) => `<fieldset class="domain" data-domain><legend><span class="dn">${n + 1}</span>${e(d.label)}</legend>
      <div class="opts">${d.options.map(o => `<label class="opt"><input type="radio" name="cdr_${d.key}" value="${o.value}" data-desc="${e(o.label)}"><span class="opt-v">${o.value}</span><span class="opt-t">${ratingName[o.value]}</span><span class="sr">: ${e(o.label)}</span></label>`).join('')}</div>
      <p class="domain-desc" data-domain-desc aria-hidden="true">Choose a rating to see its description.</p></fieldset>`).join('')}
    <section class="panel extra"><h2 class="panel-title">Other assessment scores</h2><div class="field-grid four">${[['mmse', 'MMSE', 30, 1], ['adas13', 'ADAS-Cog 13', 85, .1], ['faq', 'FAQ', 30, 1], ['npi_total', 'NPI total', 144, 1]].map(([k, l, max, step]) => `<label class="field"><span>${l}</span><input name="${k}" type="number" min="0" max="${max}" step="${step}" inputmode="decimal"><small>0–${max}</small></label>`).join('')}</div>
    <label class="field"><span>Clinician notes</span><textarea name="notes" maxlength="8000" rows="3"></textarea></label></section></div>
    <aside class="assess-summary panel" aria-label="Assessment score and saving"><div aria-live="polite" id="score-summary"><p>CDR-SB</p><strong class="total" data-total>—</strong>
      <div class="sum-scale" aria-hidden="true">${V.BANDS.map((b, i) => `<span class="seg-b b${i}"></span>`).join('')}<i class="sum-marker" data-marker hidden></i></div>
      <p class="sum-scale-labels" aria-hidden="true"><span>0</span><span>18</span></p>
      <p class="stage" data-stage></p>
      <ol class="pips" aria-hidden="true">${domains.map(d => `<li data-pip="${d.key}" title="${e(d.label)}"></li>`).join('')}</ol><p class="progress" data-progress>0 of 6 domains rated</p></div>
      <div class="sum-actions"><button type="button" class="btn wide" id="record-assessment" disabled>Record as a visit</button><button type="reset" class="btn ghost wide">Clear</button></div>
      <p role="alert" id="assessment-error" class="error-text"></p>
      <div id="record-fields" hidden>${selectPatients}<label class="field"><span>Visit date</span><input type="date" name="date" value="${today()}" max="${today()}" required></label><label class="field"><span>Visit code</span><input name="visit_code" maxlength="40"><small>Optional</small></label><input type="hidden" name="cdr_sb"><button type="submit" class="btn wide">Confirm and save visit</button></div>
      <p class="fine">${icon('info', 'ic ic-xs')}Staging bands follow O’Bryant et al. (2008) and support, not replace, clinical judgment. Global CDR is not calculated here.</p></aside></div></form>`;
}

// ---------- assessment correction ----------
function correctVisit(data) {
  const v = data.editVisit;
  const savedInterview = unpackNotes(v.notes);
  const ref = (data.patients || []).find(p => p.id === v.patient)?.reference || '';
  return `<a class="back-link" href="/patient?patient=${v.patient}">${icon('back', 'ic ic-s')}Back to ${e(ref)}</a>` + head('Correct assessment', 'Previous values are kept in the correction history. Existing reports keep their original snapshot.', '', e(ref) + ' · ' + longDate(v.date)) +
    `<form class="sheet" method="post" action="/visits/edit"><input type="hidden" name="patient" value="${v.patient}"><input type="hidden" name="id" value="${v.id}">${savedInterview.answers ? `<input type="hidden" name="interview_json" value="${e(JSON.stringify(savedInterview.answers))}">` : ''}
    <section class="sheet-section"><div class="sheet-intro"><h2>Visit</h2></div><div class="field-grid"><label class="field"><span>Visit date</span><input type="date" name="date" value="${e(v.date)}" max="${today()}" required></label><label class="field"><span>Visit code</span><input name="visit_code" maxlength="40" value="${e(v.visit_code)}"></label></div></section>
    <section class="sheet-section"><div class="sheet-intro"><h2>Scores</h2><p>If all six domains are rated, the CDR-SB total must equal their sum.</p></div><div class="field-grid four"><label class="field"><span>CDR-SB total</span><input name="score" type="number" min="0" max="18" step=".5" value="${v.score ?? ''}"></label>
      ${[['mmse', 'MMSE', 30, 1], ['adas13', 'ADAS-Cog 13', 85, .1], ['faq', 'FAQ', 30, 1], ['npi_total', 'NPI total', 144, 1]].map(([k, l, max, step]) => `<label class="field"><span>${l}</span><input type="number" name="${k}" min="0" max="${max}" step="${step}" value="${v[k] ?? ''}"></label>`).join('')}</div></section>
    <section class="sheet-section"><div class="sheet-intro"><h2>CDR domains</h2></div><div class="field-grid three">${domains.map(d => `<label class="field"><span>${e(d.label)}</span><select name="cdr_${d.key}"><option value="">Not recorded</option>${d.options.map(o => `<option value="${o.value}" ${v['cdr_' + d.key] === o.value ? 'selected' : ''}>${o.value} · ${ratingName[o.value]}</option>`).join('')}</select></label>`).join('')}</div></section>
    <section class="sheet-section"><div class="sheet-intro"><h2>Notes</h2></div><div class="field-stack"><label class="field"><span>Clinician notes</span><textarea name="notes" maxlength="8000" rows="3">${e(savedInterview.notes)}</textarea></label></div></section>
    <footer class="sheet-foot emphasis"><label class="field"><span>Reason for correction</span><input name="correction_reason" required maxlength="2000"><small>Required. Kept with the previous values.</small></label><div class="sheet-actions"><a class="btn ghost" href="/patient?patient=${v.patient}">Cancel</a><button class="btn" type="submit">Save correction</button></div></footer></form>
    <section class="panel"><h2 class="panel-title">Correction history</h2>${(data.corrections || []).length ? `<div class="table-scroll"><table class="data"><thead><tr><th>Corrected</th><th>By</th><th>Fields</th><th>Reason</th><th>Previous date / CDR-SB</th></tr></thead><tbody>${data.corrections.map(c => `<tr><td>${e(c.corrected_at)}</td><td>${e(c.corrected_by)}</td><td>${e((c.changed_fields || []).join(', '))}</td><td>${e(c.correction_reason)}</td><td>${e(c.previous_date)} / ${c.previous_score ?? '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">This assessment has not been corrected.</p>'}</section>`;
}

export function clinicalPage(path, data) {
  const patients = data.patients || [];
  if (path === '/workspace') return overview(data);
  if (path === '/patients') return head('Patients', `${patients.length} patients assigned to you`, '') + ledger(V.cohortRows(patients, data.cohortVisits, data.flags), 'directory');
  if (path === '/patient') return patientPage(data);
  if (path === '/visits') return visitsPage(data);
  if (path === '/reports') return reportsPage(data);
  if (path === '/follow-up') return followUp(data);
  if (path === '/assessments') return assessmentPage(patients);
  if (path === '/visits/edit') return correctVisit(data);
  return null;
}

function renderInterview() {
  return `<section class="interview"><header><h2>CDR interview</h2><p>Ask the patient and informant. Record responses, then rate the six domains below.</p></header>
    ${interviewSections.map((section,i)=>`<details class="interview-section" ${i===0?'open':''}><summary>${e(section.title)}<span>Page ${section.page}</span></summary><div class="interview-body">${section.instruction?`<p class="interview-instruction">${e(section.instruction)}</p>`:''}
    ${section.questions.map(q=>`<div class="interview-item">${q.multiple?`<fieldset><legend>${e(q.label)}</legend>${q.hint?`<p>${e(q.hint)}</p>`:''}<div class="recall-options">${q.options.map(o=>`<label><input type="checkbox" name="interview_${q.id}" value="${e(o)}">${e(o)}</label>`).join('')}</div></fieldset>`:`<label class="field"><span>${e(q.label)}</span>${q.hint?`<small>${e(q.hint)}</small>`:''}${q.options?`<select name="interview_${q.id}"><option value="">Select response</option>${q.options.map(o=>`<option>${e(o)}</option>`).join('')}</select>`:`<textarea name="interview_${q.id}" maxlength="500" rows="2"></textarea>`}</label>`}</div>`).join('')}
    </div></details>`).join('')}
    <p class="source-credit">CDR® · United States/English · © 2001 Washington University in St. Louis.</p></section>`;
}
function renderVisitNotes(raw) {
  const {notes,answers}=unpackNotes(raw);
  return `${e(notes)}${answers?`<details class="interview-record"><summary>CDR interview</summary><pre>${e(interviewText(raw))}</pre></details>`:''}`;
}

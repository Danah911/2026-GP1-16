import { progression } from './progression.mjs';
// Server-rendered visual building blocks for the clinical workspace.
// Everything here is arithmetic on recorded values (no clinical inference), and every chart is plain SVG
// with presentation attributes, so it works under the strict Content-Security-Policy and without JavaScript.

export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const DAY = 86400000;
const stamp = date => Date.parse(date + 'T00:00:00Z');
export const daysBetween = (from, to = today()) => Math.round((stamp(to) - stamp(from)) / DAY);
export const present = v => v !== null && v !== undefined && v !== '';

export const fmt = n => present(n) ? String(Math.round(Number(n) * 10) / 10) : '—';
export const signed = n => {
  if (!present(n)) return '—';
  const r = Math.round(n * 10) / 10;
  return r > 0 ? '+' + r : r < 0 ? '−' + Math.abs(r) : '0';
};
export function ago(date) {
  if (!date) return 'No visits';
  const d = daysBetween(date);
  if (d <= 0) return 'Today';
  if (d === 1) return 'Yesterday';
  if (d < 14) return d + ' days ago';
  if (d < 60) return Math.round(d / 7) + ' weeks ago';
  if (d < 730) return Math.round(d / 30.4) + ' months ago';
  return (d / 365.25).toFixed(1) + ' years ago';
}
export const longDate = date => new Date(stamp(date)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const age = dob => {
  if (!dob) return null;
  const now = today();
  return Number(now.slice(0, 4)) - Number(dob.slice(0, 4)) - (now.slice(5) < dob.slice(5) ? 1 : 0);
};
export const drName = name => /^dr\.?\s/i.test(name || '') ? name : 'Dr. ' + name;
export const initials = name => (name || '').replace(/^dr\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '·';

// CDR-SB staging bands (O'Bryant et al., 2008). Used only to shade scales, never as a diagnosis.
export const BANDS = [
  { from: 0, to: .25, label: 'None', range: '0' },
  { from: .25, to: 4.25, label: 'Very mild', range: '0.5–4' },
  { from: 4.25, to: 9.25, label: 'Mild', range: '4.5–9' },
  { from: 9.25, to: 15.75, label: 'Moderate', range: '9.5–15.5' },
  { from: 15.75, to: 18, label: 'Severe', range: '16–18' }
];
export const BAND_FILL = ['#f4f0f8', '#e9e0f3', '#d8c8ec', '#c3abe0', '#a988d1'];
export const stageOf = score => {
  if (!present(score)) return null;
  const i = score === 0 ? 0 : score <= 4 ? 1 : score <= 9 ? 2 : score <= 15.5 ? 3 : 4;
  return { i, ...BANDS[i] };
};

export const MEASURES = [
  { key: 'score', label: 'CDR-SB', name: 'Clinical Dementia Rating – Sum of Boxes', max: 18, worseUp: true },
  { key: 'mmse', label: 'MMSE', name: 'Mini-Mental State Examination', max: 30, worseUp: false },
  { key: 'adas13', label: 'ADAS-Cog 13', name: 'Alzheimer’s Disease Assessment Scale – Cognitive 13', max: 85, worseUp: true },
  { key: 'faq', label: 'FAQ', name: 'Functional Activities Questionnaire', max: 30, worseUp: true }
];

// ---------- cohort arithmetic ----------
export function cohortRows(patients, visits = [], flags = []) {
  const byPatient = new Map(patients.map(p => [p.id, []]));
  for (const v of visits) byPatient.get(v.patient)?.push(v);
  return patients.map(p => {
    const all = (byPatient.get(p.id) || []).slice().sort((a,b) => a.date.localeCompare(b.date));
    const change = progression(all);
    const scored = all.filter(v => present(v.score));
    const first = scored[0], last = scored.at(-1);
    const years = first && last ? (stamp(last.date) - stamp(first.date)) / (365.25 * DAY) : 0;
    const delta = scored.length > 1 ? last.score - first.score : null;
    const flag = flags.find(f => f.patient === p.id) || null;
    const lastVisit = all.at(-1)?.date || null;
    return {
      ...p, trend: change.label, change, visits: all, series: scored.map(v => [v.date, v.score]),
      first: first?.score ?? null, latest: last?.score ?? null, delta,
      perYear: change.rate,
      lastVisit, since: lastVisit ? daysBetween(lastVisit) : null, flag, stage: stageOf(last?.score), age: age(p.dob)
    };
  });
}

export function monthly(visits, months = 24) {
  const now = today();
  let y = Number(now.slice(0, 4)), m = Number(now.slice(5, 7));
  const keys = [];
  for (let i = 0; i < months; i++) { keys.unshift(y + '-' + String(m).padStart(2, '0')); if (--m === 0) { m = 12; y--; } }
  const counts = new Map(keys.map(k => [k, 0]));
  for (const v of visits) { const k = v.date.slice(0, 7); if (counts.has(k)) counts.set(k, counts.get(k) + 1); }
  return keys.map(k => [k, counts.get(k)]);
}
const monthLabel = key => new Date(Date.UTC(+key.slice(0, 4), +key.slice(5) - 1, 1)).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

// ---------- SVG primitives ----------
const r1 = n => Math.round(n * 10) / 10;

export function sparkline(series, { w = 120, h = 32, label = 'CDR-SB over time', tone = 'violet' } = {}) {
  if (!series.length) return `<span class="spark-empty">No scores</span>`;
  const pad = 4;
  const xs = series.map(([d]) => stamp(d));
  const vs = series.map(([, v]) => v);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const span = Math.max(hi - lo, 3), mid = (hi + lo) / 2;
  const y = v => r1(h - pad - ((v - (mid - span / 2)) / span) * (h - pad * 2));
  const x0 = xs[0], x1 = xs.at(-1);
  const x = t => r1(x0 === x1 ? w / 2 : pad + ((t - x0) / (x1 - x0)) * (w - pad * 2 - 4));
  const pts = series.map(([d, v]) => [x(stamp(d)), y(v)]);
  const line = pts.map(([px, py], i) => (i ? 'L' : 'M') + px + ' ' + py).join('');
  const area = pts.length > 1 ? `<path class="spark-area" d="${line}L${pts.at(-1)[0]} ${h}L${pts[0][0]} ${h}Z"/>` : '';
  const [lx, ly] = pts.at(-1);
  return `<svg class="spark spark-${tone}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)}: ${vs.map(fmt).join(', ')}">${area}<path class="spark-line" pathLength="1" d="${line}"/><circle cx="${lx}" cy="${ly}" r="3"/></svg>`;
}

// Position on the 0–18 CDR-SB scale: shaded staging bands, first recorded score (ring) and latest (dot).
export function severityScale(first, latest, { w = 200, h = 26 } = {}) {
  if (!present(latest)) return `<span class="spark-empty">No CDR-SB recorded</span>`;
  const pad = 6, x = v => r1(pad + (v / 18) * (w - pad * 2)), mid = h / 2;
  const bands = BANDS.map((b, i) => `<rect x="${x(b.from)}" y="${mid - 3}" width="${r1(Math.max(0, x(b.to) - x(b.from) - 1.5))}" height="6" rx="1.5" fill="${BAND_FILL[i]}"/>`).join('');
  const moved = present(first) && first !== latest;
  const rising = moved && latest > first;
  return `<svg class="scale" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="CDR-SB ${fmt(latest)} on a 0 to 18 scale${moved ? ', first recorded ' + fmt(first) : ''}">
    <g class="scale-bands">${bands}</g>
    ${moved ? `<line class="scale-path ${rising ? 'up' : 'down'}" x1="${x(first)}" x2="${x(latest)}" y1="${mid}" y2="${mid}"/><circle class="scale-first" cx="${x(first)}" cy="${mid}" r="3.5"/>` : ''}
    <circle class="scale-now" cx="${x(latest)}" cy="${mid}" r="5.5"/></svg>`;
}

// Generic instrument gauge (0..max): ghost marker for the first value, dot for the latest.
export function gauge(latest, first, max, worseUp, { w = 180, h = 18 } = {}) {
  if (!present(latest)) return '';
  const pad = 5, x = v => r1(pad + Math.min(1, Math.max(0, v / max)) * (w - pad * 2)), mid = h / 2;
  const moved = present(first) && first !== latest;
  const worse = moved && (worseUp ? latest > first : latest < first);
  return `<svg class="gauge" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
    <rect class="gauge-track" x="${pad}" y="${mid - 2}" width="${w - pad * 2}" height="4" rx="2"/>
    ${moved ? `<line class="gauge-path ${worse ? 'worse' : 'better'}" x1="${x(first)}" x2="${x(latest)}" y1="${mid}" y2="${mid}"/><circle class="gauge-first" cx="${x(first)}" cy="${mid}" r="3"/>` : ''}
    <circle class="gauge-now" cx="${x(latest)}" cy="${mid}" r="5"/></svg>`;
}

// Visits per month: column chart with a native tooltip per column.
export function columns(series, { w = 560, h = 120, label = 'Visits per month', axis = true } = {}) {
  const max = Math.max(1, ...series.map(([, n]) => n));
  const gap = axis ? 3 : 2, bw = (w - gap * (series.length - 1)) / series.length, base = axis ? h - 18 : h - 1;
  const bars = series.map(([k, n], i) => {
    const bh = n ? Math.max(3, (n / max) * (base - 14)) : 0;
    const bx = r1(i * (bw + gap));
    return `<g class="col${n ? '' : ' zero'}"><title>${monthLabel(k)}: ${n} visit${n === 1 ? '' : 's'}</title><rect class="col-hit" x="${bx}" y="0" width="${r1(bw)}" height="${base}"/>
      <rect class="col-bar" x="${bx}" y="${r1(base - bh)}" width="${r1(bw)}" height="${r1(bh) || 1.5}" rx="2"/>${axis && n && n === max ? `<text x="${r1(bx + bw / 2)}" y="${r1(base - bh - 5)}" text-anchor="middle">${n}</text>` : ''}</g>`;
  }).join('');
  const ticks = !axis ? '' : [0, Math.floor(series.length / 2), series.length - 1].map(i =>
    `<text class="axis" x="${r1(i * (bw + gap) + bw / 2)}" y="${h - 3}" text-anchor="${i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'}">${monthLabel(series[i][0])}</text>`).join('');
  return `<svg class="columns" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)}: ${series.reduce((a, [, n]) => a + n, 0)} visits over ${series.length} months">${bars}<line class="baseline" x1="0" x2="${w}" y1="${base}" y2="${base}"/>${ticks}</svg>`;
}

// One horizontal stacked bar with an HTML legend. entries: [label, count, className]
export function stacked(entries, label) {
  const total = entries.reduce((a, [, n]) => a + n, 0) || 1;
  const w = 300, h = 12;
  let x = 0;
  const segs = entries.filter(([, n]) => n).map(([l, n, cls]) => {
    const sw = (n / total) * w, seg = `<rect class="${cls}" x="${r1(x)}" y="0" width="${r1(Math.max(sw - 2, 1))}" height="${h}" rx="3"><title>${esc(l)}: ${n}</title></rect>`;
    x += sw;
    return seg;
  }).join('');
  return `<div class="stack"><svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${segs}</svg>
    <ul class="stack-legend">${entries.map(([l, n, cls]) => `<li><i class="${cls}"></i>${esc(l)}<b>${n}</b></li>`).join('')}</ul></div>`;
}

// Forecast horizons on one shared axis: interval bar + estimate dot.
export function forecastRange(p, lo, hi, { w = 200, h = 22 } = {}) {
  const pad = 6, x = v => r1(pad + ((v - lo) / (hi - lo || 1)) * (w - pad * 2)), mid = h / 2;
  return `<svg class="frange" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><line class="frange-axis" x1="${pad}" x2="${w - pad}" y1="${mid}" y2="${mid}"/>
    <rect class="frange-band" x="${x(p.lower_90)}" y="${mid - 5}" width="${Math.max(2, r1(x(p.upper_90) - x(p.lower_90)))}" height="10" rx="5"/>
    <circle class="frange-mean" cx="${x(Math.min(18, Math.max(0, p.mean)))}" cy="${mid}" r="4.5"/></svg>`;
}

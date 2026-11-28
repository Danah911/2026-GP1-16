// REPLICA clinical workspace: progressive enhancement for the server-rendered pages.
// Every page is complete without this file; it adds filtering, sorting, tabs and the interactive chart.
document.documentElement.classList.add('js');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Jump to a patient from the top bar.
$$('[data-jump]').forEach(select => select.addEventListener('change', () => { if (select.value) select.form.submit(); }));

// ---------- patient ledger: filter, search, sort ----------
for (const ledger of $$('[data-ledger]')) {
  const list = $('.ledger-rows', ledger);
  const rows = [...list.children];
  const search = $('[data-ledger-search]', ledger);
  const sort = $('[data-ledger-sort]', ledger);
  const emptyNote = $('[data-ledger-empty]', ledger);
  const status = $('[data-ledger-status]', ledger);
  let filter = 'all';
  const matches = d => filter === 'all' || (filter === 'flag' ? d.flag === '1' : filter === 'due' ? d.due === '1' : d.trend === filter);
  function apply() {
    const q = (search?.value || '').trim().toLowerCase();
    let shown = 0;
    for (const row of rows) {
      const ok = matches(row.dataset) && (!q || row.textContent.toLowerCase().includes(q));
      row.hidden = !ok;
      if (ok) shown++;
    }
    emptyNote.hidden = shown > 0 || !rows.length;
    status.textContent = shown + ' of ' + rows.length + ' patients shown';
  }
  function order() {
    const key = sort.value;
    const num = (row, k) => Number(row.dataset[k]);
    const sorted = [...rows].sort((a, b) => key === 'ref' ? a.dataset.ref.localeCompare(b.dataset.ref)
      : key === 'since' ? num(b, 'since') - num(a, 'since')
      : key === 'change' ? num(b, 'change') - num(a, 'change') || num(b, 'latest') - num(a, 'latest')
      : num(b, 'latest') - num(a, 'latest') || a.dataset.ref.localeCompare(b.dataset.ref));
    list.append(...sorted);
    if (!reduced.matches) { list.classList.remove('reflow'); void list.offsetWidth; list.classList.add('reflow'); }
  }
  ledger.addEventListener('click', event => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    filter = button.dataset.filter;
    $$('[data-filter]', ledger).forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    apply();
  });
  search?.addEventListener('input', apply);
  sort?.addEventListener('change', order);
}
$$('[data-ledger-set]').forEach(link => link.addEventListener('click', () => $(`[data-ledger] [data-filter="${link.dataset.ledgerSet}"]`)?.click()));

// ---------- simple search lists (visits, reports) ----------
for (const scope of $$('[data-filter-scope]')) {
  const input = $('[data-filter-input]', scope);
  const list = $(`[data-filter-list="${scope.dataset.filterScope}"]`);
  if (!input || !list) continue;
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    if (q) list.classList.remove('collapsed');
    let shown = 0;
    for (const row of $$('[data-filter-row]', list)) { row.hidden = q && !row.textContent.toLowerCase().includes(q); if (!row.hidden) shown++; }
    for (const group of $$('[data-filter-group]', list)) group.hidden = !$$('[data-filter-row]', group).some(r => !r.hidden);
    const note = $('[data-filter-empty]', list) || $(`[data-filter-empty="${scope.dataset.filterScope}"]`);
    if (note) note.hidden = shown > 0;
  });
}

$$('[data-log-more]').forEach(button => button.addEventListener('click', () => button.closest('[data-log]').classList.remove('collapsed')));
$$('[data-show-tab]').forEach(link => link.addEventListener('click', event => {
  const tab = document.getElementById(link.dataset.showTab);
  if (!tab) return;
  event.preventDefault();
  tab.click();
  tab.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'center' });
  tab.focus({ preventScroll: true });
}));

// ---------- drawers opened from a header button ----------
$$('[data-open-drawer]').forEach(link => link.addEventListener('click', event => {
  const drawer = document.getElementById(link.dataset.openDrawer);
  if (!drawer) return;
  event.preventDefault();
  drawer.open = true;
  drawer.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'start' });
  $('select, input, textarea', drawer)?.focus({ preventScroll: true });
}));

// Pop-over drawers close on Escape or a click outside them.
document.addEventListener('click', event => {
  for (const drawer of $$('details.drawer[open]:not(.block)')) if (!drawer.contains(event.target)) drawer.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  for (const drawer of $$('details.drawer[open]:not(.block)')) { drawer.open = false; $('summary', drawer).focus(); }
});

// ---------- tabs ----------
for (const box of $$('[data-tabs]')) {
  const tabs = $$('[role="tab"]', box);
  const select = (tab, focus) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    }
    if (focus) tab.focus();
  };
  box.classList.add('tabs-ready');
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', event => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (step) { event.preventDefault(); select(tabs[(i + step + tabs.length) % tabs.length], true); }
    });
  });
  select(tabs.find(t => '#' + t.id === location.hash) || tabs[0]);
}

// ---------- patient trajectory chart ----------
const chartEl = $('#patient-chart');
if (chartEl) {
  const visits = JSON.parse(chartEl.dataset.visits || '[]');
  const forecast = JSON.parse(chartEl.dataset.forecast || 'null');
  const DAY = 86400000, YEAR = 365.25 * DAY;
  const parse = d => Date.parse(d + 'T00:00:00Z');
  const BANDS = [[0, .25, 'None', .02], [.25, 4.25, 'Very mild', .04], [4.25, 9.25, 'Mild', .07], [9.25, 15.75, 'Moderate', .1], [15.75, 18, 'Severe', .14]];
  const METRICS = {
    score: { label: 'CDR-SB', max: 18, ticks: [0, 3, 6, 9, 12, 15, 18], worseUp: true, note: '0–18 · higher means more impairment' },
    mmse: { label: 'MMSE', max: 30, ticks: [0, 10, 20, 30], worseUp: false, note: '0–30 · higher is better' },
    adas13: { label: 'ADAS-Cog 13', max: 85, worseUp: true, note: '0–85 · higher means more impairment' },
    faq: { label: 'FAQ', max: 30, ticks: [0, 10, 20, 30], worseUp: true, note: '0–30 · higher means more dependence' }
  };
  const caption = $('[data-chart-caption]');
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  let metric = 'score', points = [], active = -1, geometry = null, animate = true;
  const fmt = n => n === null || n === undefined ? '—' : String(Math.round(n * 10) / 10);
  const longDate = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

  function draw() {
    const m = METRICS[metric];
    const recorded = visits.filter(v => v[metric] !== null && v[metric] !== undefined);
    const W = Math.max(280, chartEl.clientWidth), H = Math.round(Math.min(340, Math.max(240, W * .42)));
    const L = 34, R = metric === 'score' && W > 520 ? 72 : 14, T = 14, B = 30;
    caption.textContent = m.label + ' · ' + m.note;
    if (!recorded.length) {
      chartEl.innerHTML = `<div class="chart-empty inline"><p><strong>No ${esc(m.label)} scores recorded</strong><span>Add them at the next assessment.</span></p></div>`;
      points = []; geometry = null; return;
    }
    let top = m.max, ticks = m.ticks;
    if (metric === 'adas13') {
      const hi = Math.max(...recorded.map(v => v.adas13));
      top = Math.min(85, Math.max(30, Math.ceil(hi * 1.3 / 10) * 10));
      const step = top > 50 ? 20 : 10;
      ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
    }
    const fc = metric === 'score' && forecast ? forecast.predictions.map(p => ({ t: parse(forecast.lastVisit) + p.years * YEAR, ...p })) : [];
    const times = recorded.map(v => parse(v.date));
    let t0 = Math.min(...times), t1 = Math.max(...times, ...fc.map(p => p.t));
    if (t0 === t1) { t0 -= 90 * DAY; t1 += 90 * DAY; }
    const span = t1 - t0; t0 -= span * .03; t1 += span * .03;
    const x = t => L + (t - t0) / (t1 - t0) * (W - L - R);
    const y = v => T + (1 - Math.max(0, Math.min(top, v)) / top) * (H - T - B);
    const r = n => Math.round(n * 10) / 10;
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><defs><linearGradient id="pc-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7851A9" stop-opacity=".16"/><stop offset="1" stop-color="#7851A9" stop-opacity="0"/></linearGradient></defs>`;
    if (metric === 'score') {
      svg += BANDS.map(([a, b, label, fill]) => {
        const yt = y(b), yb = y(a);
        return `<rect x="${L}" y="${r(yt)}" width="${r(W - L - R)}" height="${r(yb - yt)}" fill="#7851A9" fill-opacity="${fill}"/>` + (R > 20 && yb - yt > 16 ? `<text class="band-label" x="${W - R + 8}" y="${r((yt + yb) / 2 + 4)}">${label}</text>` : '');
      }).join('');
    }
    svg += ticks.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${r(y(v))}" y2="${r(y(v))}"/><text class="axis" x="${L - 8}" y="${r(y(v) + 4)}" text-anchor="end">${v}</text>`).join('');
    // Month ticks: at most ~6 labels.
    const months = Math.max(1, Math.round((t1 - t0) / (30.44 * DAY)));
    const every = [1, 2, 3, 6, 12, 24].find(n => months / n <= (W < 500 ? 4 : 8)) || 24;
    const start = new Date(t0); let d = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
    while (d <= t1) {
      const dt = new Date(d);
      if (dt.getUTCMonth() % every === 0 || every === 1) svg += `<line class="xtick" x1="${r(x(d))}" x2="${r(x(d))}" y1="${H - B}" y2="${H - B + 4}"/><text class="axis" x="${r(x(d))}" y="${H - 10}" text-anchor="middle">${dt.toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' })}</text>`;
      d = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1);
    }
    svg += `<line class="base" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
    const pts = recorded.map(v => [x(parse(v.date)), y(v[metric])]);
    const line = pts.map(([px, py], i) => (i ? 'L' : 'M') + r(px) + ' ' + r(py)).join('');
    if (pts.length > 1) svg += `<path class="pc-area" d="${line}L${r(pts.at(-1)[0])} ${H - B}L${r(pts[0][0])} ${H - B}Z" fill="url(#pc-area)"/>`;
    if (fc.length) {
      const last = pts.at(-1);
      svg += `<path class="pc-band" d="${fc.map((p, i) => (i ? 'L' : 'M') + r(x(p.t)) + ' ' + r(y(p.upper))).join('')}${[...fc].reverse().map(p => 'L' + r(x(p.t)) + ' ' + r(y(p.lower))).join('')}Z"/>`;
      svg += `<path class="pc-fline" d="M${r(last[0])} ${r(last[1])}${fc.map(p => 'L' + r(x(p.t)) + ' ' + r(y(p.mean))).join('')}"/>`;
      svg += fc.map(p => `<text class="axis f" x="${r(x(p.t))}" y="${r(y(p.upper) - 8)}" text-anchor="middle">+${p.months}m</text>`).join('');
    }
    svg += `<path class="pc-line" d="${line}"/>`;
    svg += pts.map(([px, py], i) => `<circle class="pc-pt" data-i="${i}" cx="${r(px)}" cy="${r(py)}" r="4.5"/>`).join('');
    svg += fc.map((p, i) => `<circle class="pc-fpt" data-f="${i}" cx="${r(x(p.t))}" cy="${r(y(p.mean))}" r="4.5"/>`).join('');
    const lastPt = pts.at(-1);
    svg += `<text class="pc-last" x="${r(lastPt[0])}" y="${r(lastPt[1] - 12)}" text-anchor="middle">${fmt(recorded.at(-1)[metric])}</text>`;
    svg += `<line class="guide" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="halo" r="9" cx="0" cy="0" visibility="hidden"/></svg>`;
    chartEl.innerHTML = svg;
    chartEl.append(tip);
    points = [...recorded.map((v, i) => ({ kind: 'visit', v, i, x: pts[i][0], y: pts[i][1] })), ...fc.map(p => ({ kind: 'forecast', p, x: x(p.t), y: y(p.mean) }))];
    geometry = { W, H };
    const path = $('.pc-line', chartEl);
    if (animate && !reduced.matches && path.getTotalLength) {
      const len = path.getTotalLength();
      path.style.strokeDasharray = len; path.style.strokeDashoffset = len;
      chartEl.classList.remove('drawn'); void path.getBoundingClientRect();
      chartEl.classList.add('drawn');
      path.style.transition = 'stroke-dashoffset .9s cubic-bezier(.3,.7,.2,1)'; path.style.strokeDashoffset = 0;
    }
    animate = false;
    if (active >= points.length) active = -1;
    if (active >= 0) show(active);
  }

  function show(i) {
    active = i;
    const pt = points[i];
    if (!pt) return;
    const svg = $('svg', chartEl), guide = $('.guide', svg), halo = $('.halo', svg);
    guide.setAttribute('x1', pt.x); guide.setAttribute('x2', pt.x); guide.setAttribute('visibility', 'visible');
    halo.setAttribute('cx', pt.x); halo.setAttribute('cy', pt.y); halo.setAttribute('visibility', 'visible');
    halo.classList.toggle('f', pt.kind === 'forecast');
    const m = METRICS[metric];
    if (pt.kind === 'visit') {
      const prev = visits.slice(0, visits.indexOf(pt.v)).reverse().find(v => v[metric] !== null && v[metric] !== undefined);
      const delta = prev ? pt.v[metric] - prev[metric] : null;
      const worse = delta && (m.worseUp ? delta > 0 : delta < 0);
      tip.innerHTML = `<p class="tip-date">${longDate(parse(pt.v.date))}</p><ul>${Object.entries(METRICS).map(([k, mm]) => `<li class="${k === metric ? 'on' : ''}"><span>${mm.label}</span><b>${fmt(pt.v[k])}</b></li>`).join('')}</ul>` +
        (delta !== null ? `<p class="tip-delta ${delta === 0 ? '' : worse ? 'worse' : 'better'}">${delta === 0 ? 'No change' : (delta > 0 ? '▲ ' : '▼ ') + fmt(Math.abs(delta))} ${esc(m.label)} since previous visit</p>` : '<p class="tip-delta">First recorded ' + esc(m.label) + '</p>');
    } else {
      tip.innerHTML = `<p class="tip-date">Forecast · +${pt.p.months} months</p><ul><li class="on"><span>CDR-SB estimate</span><b>${fmt(pt.p.mean)}</b></li><li><span>90% interval</span><b>${fmt(pt.p.lower)}–${fmt(pt.p.upper)}</b></li></ul><p class="tip-delta">Model estimate, not a diagnosis</p>`;
    }
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const left = pt.x + 14 + tw > geometry.W ? pt.x - tw - 14 : pt.x + 14;
    tip.style.left = Math.max(4, left) + 'px';
    tip.style.top = Math.max(4, Math.min(geometry.H - th - 4, pt.y - th / 2)) + 'px';
  }
  function hide() {
    active = -1; tip.hidden = true;
    const svg = $('svg', chartEl);
    if (!svg) return;
    $('.guide', svg)?.setAttribute('visibility', 'hidden');
    $('.halo', svg)?.setAttribute('visibility', 'hidden');
  }
  chartEl.addEventListener('pointermove', event => {
    if (!points.length) return;
    const box = chartEl.getBoundingClientRect();
    const px = event.clientX - box.left;
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(p.x - px) < Math.abs(points[best].x - px)) best = i; });
    if (best !== active) show(best);
  });
  chartEl.addEventListener('pointerleave', hide);
  chartEl.addEventListener('blur', hide);
  chartEl.addEventListener('keydown', event => {
    if (!points.length) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }[event.key];
    if (step === undefined) { if (event.key === 'Escape') hide(); return; }
    event.preventDefault();
    const next = step === -Infinity ? 0 : step === Infinity ? points.length - 1 : active < 0 ? (step > 0 ? 0 : points.length - 1) : Math.max(0, Math.min(points.length - 1, active + step));
    show(next);
  });
  $$('[data-metric]').forEach(button => button.addEventListener('click', () => {
    metric = button.dataset.metric;
    $$('[data-metric]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    hide(); animate = true; draw();
    $('.chart-legend')?.classList.toggle('cdr-only-off', metric !== 'score');
  }));
  new ResizeObserver(() => draw()).observe(chartEl);
}

// ---------- assessment: rating descriptions, live gauge and progress pips ----------
const assessForm = $('#assessment-form');
if (assessForm) {
  for (const fieldset of $$('[data-domain]', assessForm)) {
    const desc = $('[data-domain-desc]', fieldset);
    const checked = () => $('input:checked', fieldset);
    const say = input => { desc.textContent = input ? input.dataset.desc : 'Choose a rating to see its description.'; desc.classList.toggle('preview', !!input && input !== checked()); };
    $$('.opt', fieldset).forEach(opt => {
      const input = $('input', opt);
      opt.addEventListener('pointerenter', () => say(input));
      opt.addEventListener('pointerleave', () => say(checked()));
      input.addEventListener('focus', () => say(input));
      input.addEventListener('change', () => say(input));
    });
  }
  const marker = $('[data-marker]');
  const update = () => {
    let total = 0, rated = 0;
    for (const fieldset of $$('[data-domain]', assessForm)) {
      const input = $('input:checked', fieldset);
      const key = $('input', fieldset).name.slice(4);
      $(`[data-pip="${key}"]`)?.classList.toggle('done', !!input);
      fieldset.classList.toggle('rated', !!input);
      if (input) { total += Number(input.value); rated++; }
    }
    marker.hidden = !rated;
    marker.style.left = (total / 18 * 100) + '%';
    marker.classList.toggle('partial', rated < 6);
  };
  assessForm.addEventListener('change', update);
  assessForm.addEventListener('reset', () => setTimeout(() => { update(); $$('[data-domain-desc]').forEach(d => { d.textContent = 'Choose a rating to see its description.'; }); }, 0));
  update();
}

// Back/forward cache can restore old cohort counts after saving a visit.
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});

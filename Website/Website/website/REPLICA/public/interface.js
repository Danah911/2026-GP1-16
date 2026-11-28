function fit(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  return { ctx, width, height };
}

const art = document.querySelector('#contours');
if (art) mountFilm(art);

function mountFilm(canvas) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const stage = canvas.closest('.film-stage');
  const scenes = [...document.querySelectorAll('[data-scene]')];
  const chapterLinks = [...stage.querySelectorAll('nav a')];
  const anchors = ['#how', '#trajectory-scene', '#follow-up-scene'];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const blend = (a, b, weight) => a + (b - a) * weight;
  const firstFrame = performance.now();
  let surface;
  let chapter = 0;
  let position;
  let frame = 0;

  // Use document position as the playhead, so the same gesture can reverse every scene.
  function playhead() {
    const line = innerHeight * .53;
    const centers = scenes.map(node => {
      const box = node.getBoundingClientRect();
      return box.top + box.height / 2;
    });
    const next = centers.findIndex(center => center > line);
    if (next === 0) return 0;
    if (next === -1) return 3;
    return next - 1 + clamp((line - centers[next - 1]) / (centers[next] - centers[next - 1]), 0, 1);
  }

  function render({ ctx, width, height }, time, state) {
    const scale = Math.min(width * .39, height * .37);
    const x0 = width * .5;
    const y0 = height * .47;
    const assemble = motion.matches ? 1 : 1 - Math.pow(1 - clamp(time / 1250, 0, 1), 4);
    const spread = clamp(state - .38, 0, 1);
    const timeline = clamp(state - 1.05, 0, 1);
    const carry = clamp(state - 2.05, 0, 1);

    ctx.clearRect(0, 0, width, height);
    const atmosphere = ctx.createRadialGradient(x0, y0, 0, x0, y0, scale * 1.55);
    atmosphere.addColorStop(0, 'rgba(171,137,210,.22)');
    atmosphere.addColorStop(.55, 'rgba(120,81,169,.12)');
    atmosphere.addColorStop(1, 'rgba(120,81,169,0)');
    ctx.fillStyle = atmosphere;
    ctx.fillRect(0, 0, width, height);
    const lineColor = ctx.createLinearGradient(width * .10, height * .22, width * .89, height * .76);
    lineColor.addColorStop(0, '#8e6eb6');
    lineColor.addColorStop(.37, '#f0dcb5');
    lineColor.addColorStop(.62, '#c8b6dd');
    lineColor.addColorStop(1, '#ab8ece');
    const count = 48;
    for (let index = 0; index < count; index++) {
      const depth = index / (count - 1);
      const level = depth * 2 - 1;
      const slice = Math.min(4, Math.floor(depth * 5));
      const sliceOffset = (slice - 2) / 2;
      const local = (depth * 5 - slice) * 2 - 1;
      const r = Math.sqrt(Math.max(.014, 1 - level * level));
      const drift = motion.matches ? 0 : Math.min(time, 5200) * .00038;
      ctx.beginPath();
      for (let n = 0; n <= 112; n++) {
        const angle = n / 112 * Math.PI * 2;
        const folds = 1 + .14 * Math.cos(angle * 3 + depth * 8 + drift) + .065 * Math.sin(angle * 8 - depth * 11);
        const singleX = Math.cos(angle) * r * folds * .81 + level * .36;
        const singleY = Math.sin(angle) * r * folds * .75 - level * .23;
        const groupX = Math.cos(angle) * folds * (.37 - timeline * .14) + sliceOffset * (.62 + timeline * .25) + local * .06;
        const groupY = Math.sin(angle) * folds * (.56 - timeline * .30) + sliceOffset * (-.14 - timeline * .25) + local * .09;
        const x = x0 + scale * blend(singleX, groupX, spread) * (.85 + assemble * .15);
        const y = y0 + scale * blend(singleY, groupY + Math.sin(slice) * carry * .14, spread) * assemble;
        if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.strokeStyle = lineColor;
      ctx.globalAlpha = (.22 + r * .50) * (.35 + .65 * assemble);
      ctx.lineWidth = index % 8 === 0 ? 1.5 : .82;
      ctx.stroke();
    }
    ctx.globalAlpha = timeline;
    const milestones = Array.from({ length: 5 }, (_, i) => {
      const offset = (i - 2) / 2;
      return [x0 + offset * scale * .87, y0 + scale * (offset * -.39 + Math.sin(i) * carry * .14)];
    });
    ctx.strokeStyle = '#e9d9b9';
    ctx.beginPath();
    milestones.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();
    ctx.fillStyle = '#f5e7cd';
    for (const [x, y] of milestones) {
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function draw(now) {
    frame = 0;
    surface ??= fit(canvas);
    chapter = playhead();
    position ??= chapter;
    position = motion.matches ? 0 : blend(position, chapter, .19);
    const active = Math.round(chapter);
    chapterLinks.forEach((link, i) => {
      if (active === i + 1) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    render(surface, now - firstFrame, position);
    if (!motion.matches && (now - firstFrame < 5200 || Math.abs(chapter - position) > .003)) requestDraw();
  }

  function requestDraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  new ResizeObserver(() => { surface = null; requestDraw(); }).observe(canvas);
  window.addEventListener('scroll', requestDraw, { passive: true });
  motion.addEventListener('change', requestDraw);
  chapterLinks.forEach((link, i) => link.setAttribute('aria-label', link.textContent.trim() + ' — ' + document.querySelector(anchors[i]).querySelector('h2').textContent));
}
const chart = document.querySelector('#trajectory');
if (chart) {
  const visits = JSON.parse(chart.dataset.visits);
  const stamps = visits.map(([date]) => Date.parse(date));
  const predictions = JSON.parse(chart.dataset.forecast || '[]');
  const first = stamps[0];
  const last = predictions.length ? predictions.at(-1)[0] : stamps.at(-1);
  new ResizeObserver(() => {
    const { ctx, width, height } = fit(chart);
    const left = 38, top = 18, right = width - 22, bottom = height - 38;
    const y = value => bottom - value / 18 * (bottom - top);
    const x = stamp => first === last ? (left + right) / 2 : left + (stamp - first) / (last - first) * (right - left);
    ctx.font = '12px system-ui';
    ctx.fillStyle = '#5d4c72';
    ctx.strokeStyle = '#ddd6c8';
    for (const value of [0, 6, 12, 18]) {
      ctx.textAlign = 'right';
      ctx.fillText(value, left - 10, y(value) + 4);
      ctx.beginPath(); ctx.moveTo(left, y(value)); ctx.lineTo(right, y(value)); ctx.stroke();
    }
    if (predictions.length) {
      ctx.save();
      ctx.beginPath(); ctx.rect(left, top, right-left, bottom-top); ctx.clip();
      // Only forecast horizons have uncertainty bounds; do not invent a band at the observed visit.
      ctx.fillStyle = 'rgba(120,81,169,.18)';
      ctx.beginPath();
      predictions.forEach(([t,,lo,hi],i)=>i?ctx.lineTo(x(t),y(hi)):ctx.moveTo(x(t),y(hi)));
      [...predictions].reverse().forEach(([t,,lo])=>ctx.lineTo(x(t),y(lo)));
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle='#684790'; ctx.lineWidth=2; ctx.setLineDash([6,5]);
      ctx.beginPath();ctx.moveTo(x(stamps.at(-1)),y(visits.at(-1)[1]));
      predictions.forEach(([t,mean])=>ctx.lineTo(x(t),y(mean)));
      ctx.stroke();ctx.setLineDash([]);
      predictions.forEach(([t,mean])=>{
        if(mean<0 || mean>18)return;
        ctx.beginPath();ctx.arc(x(t),y(mean),4,0,Math.PI*2);
        ctx.fillStyle='#ffffff';ctx.fill();ctx.stroke();
      });
      ctx.restore();
      ctx.fillStyle='#4e386a';ctx.font='11px system-ui';
      predictions.forEach(([t,,,,months])=>{
        ctx.textAlign=months===24?'right':'center';ctx.fillText('+'+months+'m',x(t),bottom+23);
      });
    }
    ctx.strokeStyle = '#7851A9';
    ctx.lineWidth = 2;
    ctx.beginPath();
    visits.forEach(([, score], i) => i ? ctx.lineTo(x(stamps[i]), y(score)) : ctx.moveTo(x(stamps[i]), y(score)));
    ctx.stroke();
    visits.forEach(([, score], i) => {
      ctx.fillStyle = '#7851A9';
      ctx.beginPath(); ctx.arc(x(stamps[i]), y(score), 4, 0, 2 * Math.PI); ctx.fill();
    });
    ctx.fillStyle = '#5d4c72';
    ctx.textAlign = first === last ? 'center' : 'left';
    ctx.fillText(visits[0][0], x(first), bottom + 23);
    if (first !== last && !predictions.length) {
      ctx.textAlign = 'right';
      ctx.fillText(visits.at(-1)[0], right, bottom + 23);
    }
  }).observe(chart);
}

const search = document.querySelector('[data-search]');
if (search) {
  const status = document.querySelector('[data-status-filter]');
  const rows = [...document.querySelectorAll('[data-search-row]')];
  function filterRows() {
    const query = search.value.trim().toLocaleLowerCase();
    const selected = status?.value || '';
    let visible = 0;
    for (const row of rows) {
      const matchesStatus = !selected || (selected === 'overdue' ? row.dataset.overdue === 'true' : row.dataset.status === selected);
      row.hidden = !matchesStatus || !row.textContent.toLocaleLowerCase().includes(query);
      if (!row.hidden) visible++;
    }
    document.querySelector('[data-search-status]').textContent = visible + ' of ' + rows.length + ' entries';
    document.querySelector('[data-search-empty]').hidden = visible > 0 || !rows.length;
  }
  search.addEventListener('input', filterRows);
  status?.addEventListener('change', filterRows);
  filterRows();
}
document.querySelector('[data-print]')?.addEventListener('click', () => window.print());

// Give immediate feedback while the server waits for the prediction service.
document.querySelectorAll('[data-forecast-link]').forEach(link => {
  link.addEventListener('click', event => {
    if (link.dataset.pending) { event.preventDefault(); return; }
    link.dataset.pending = 'true';
    link.textContent = 'Calculating…';
    link.setAttribute('aria-busy','true');
  });
});

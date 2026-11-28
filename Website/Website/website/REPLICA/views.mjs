import { clinicalPage } from './clinical-pages.mjs';
import { workspacePage } from './workspace-pages.mjs';
import { icon } from './icons.mjs';
import { drName, initials } from './viz.mjs';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const link = (url, label, style = 'button') => `<a class="${style}" href="${url}">${label}</a>`;
const logo = `<a class="brand" href="/" aria-label="REPLICA home"><img src="/replica-beige.svg" alt="REPLICA" width="152" height="43"></a>`;
const action = label => `<button class="button" type="submit">${label}</button>`;
const input = (name, label, opts = 'required') => `<label>${label}<input name="${name}" ${opts}></label>`;
const area = (name, label, value) => `<label class="field"><span>${label}</span><textarea name="${name}" maxlength="8000" rows="4">${escape(value)}</textarea></label>`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
const form = (path, contents, label) => `<form method="post" action="${path}">${contents}${action(label)}</form>`;
const empty = (title, body) => `<div class="empty"><strong>${title}</strong><p>${body}</p></div>`;
const description = text => `<p class="lede">${text}</p>`;
const publicNav = doctor => `<header class="public-nav">${logo}<nav aria-label="Primary"><a href="/#how">How it works</a><a href="/caregiver">Caregivers</a>${link(doctor ? '/workspace' : '/sign-in', doctor ? 'Open workspace' : 'Sign in')}</nav></header>`;
export const page = (title, contents, bodyClass = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="REPLICA is a clinical workspace for tracking cognitive change over time."><title>${title} · REPLICA</title><link rel="stylesheet" href="/style.css">${/clinical|welcome-screen/.test(bodyClass) ? '<link rel="stylesheet" href="/workspace.css">' : ''}<script src="/interface.js" defer></script><script src="/assessment.js" defer></script><script src="/forms.js" defer></script>${/clinical|welcome-screen/.test(bodyClass) ? '<script src="/workspace.js" defer></script>' : ''}</head><body class="${bodyClass}"><a href="#content" class="skip">Skip to content</a>${contents}<dialog id="error-dialog" aria-labelledby="error-title" aria-describedby="error-message"><h2 id="error-title">Unable to continue</h2><p id="error-message"></p><form method="dialog"><button class="button" autofocus>Try again</button></form></dialog></body></html>`;

function landing(doctor) {
  return page('A clearer view of cognitive change', `<header class="landing-access">${logo}<div class="landing-entry-actions"><a class="button" href="/sign-in">Sign in</a></div></header>
  <main id="content">
    <div class="film">
      <section class="film-hero" data-scene="0">
        <h1>Every visit<br>changes the<br>picture.</h1>
        
        <div class="film-actions"><a class="scroll-cue" href="#how" aria-label="Explore REPLICA">${icon('arrow')}</a></div>
      </section>
      <figure class="film-stage">
        <canvas id="contours" aria-hidden="true"></canvas>
        <figcaption><nav aria-label="Timeline chapters">
          <a href="#how">01</a><a href="#trajectory-scene">02</a><a href="#follow-up-scene">03</a>
        </nav></figcaption>
      </figure>
      <div class="film-chapters">
        <section id="how" data-scene="1"><span class="chapter-number" aria-hidden="true">01</span><h2>Begin with one visit.</h2><p>Start with a patient’s clinical history and a dated assessment. Each visit adds its own context to the record.</p></section>
        <section id="trajectory-scene" data-scene="2"><span class="chapter-number" aria-hidden="true">02</span><h2>See change take shape.</h2><p>Plot recorded CDR-SB scores on a single timeline.</p></section>
        <section id="follow-up-scene" data-scene="3"><span class="chapter-number" aria-hidden="true">03</span><h2>Carry the story forward.</h2><p>Schedule follow-ups and download a report of the patient’s recorded history for the next review.</p></section>
      </div>
    </div>
    <section class="approach" aria-labelledby="approach-title">
      <div><h2 id="approach-title">Our approach</h2><p>Build a longitudinal view of cognition from the observations clinicians already collect.</p></div>
      <dl>
        <div><dt>Keep the context</dt><dd>A score sits alongside the visit date, assessment notes, and clinical history that give it meaning.</dd></div>
        <div><dt>Make change visible</dt><dd>The trajectory plots recorded CDR-SB scores so a doctor can review changes across visits.</dd></div>
        <div><dt>Prepare for the next review</dt><dd>Use follow-ups to plan the next visit and download a report that captures the record at a point in time.</dd></div>
      </dl>
    </section>
    <section class="approach"><div><h2>Questions before you begin</h2></div><div class="faq">
    <details><summary>What data do I need to enter?</summary><p>The visit date and the scores of four assessments: CDR-SB, MMSE, ADAS-Cog 13, and the Functional Activities Questionnaire (FAQ). Forecasting requires at least two eligible recorded visits with CDR-SB scores.</p></details>
    <details><summary>How accurate is the forecast, and can I rely on it for my decisions?</summary><p>The model estimates CDR-SB at 6, 12 and 24 months with a 90% prediction interval. Evaluated on ADNI MCI data, it supports clinical review and is not a diagnosis.</p></details>
    <details><summary>Who can see my patients’ data?</summary><p>Only you within the clinician workspace. Each doctor sees the patients assigned to them and no one else’s, and patients are displayed by an identification code instead of their name. The caregiver portal is not yet active, so caregivers currently have no access to any data.</p></details>
    </div></section>
  </main>`, 'public');
}

const nav = [
  ['Clinic', [['/workspace', 'overview', 'Your workspace'], ['/patients', 'patients', 'Patients'], ['/visits', 'visits', 'Visits'], ['/assessments', 'assess', 'Assessments'], ['/follow-up', 'flag', 'Follow-up'], ['/reports', 'reports', 'Reports']]],
  ['Workspace', [['/guide', 'guide', 'Guide'], ['/account', 'account', 'Account']]]
];
const parent = { '/patient': '/patients', '/patients/edit': '/patients', '/visits/edit': '/visits', '/reports/new': '/reports', '/assessments': '/assessments' };
const sectionName = { '/workspace': 'Your workspace', '/patients': 'Patients', '/visits': 'Visits', '/follow-up': 'Follow-up', '/reports': 'Reports', '/guide': 'Guide', '/account': 'Account', '/assessments': 'Assessments' };
function shell(path, data, title, contents) {
  const current = parent[path] || path;
  const openFlags = data.flags?.length || 0;
  const d = data.doctor;
  const dateLabel = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Riyadh' });
  const links = nav.map(([group, items]) => `<p class="side-label">${group}</p>` + items.map(([url, ic, label]) =>
    `<a href="${url}" ${current === url ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${url === '/follow-up' && openFlags ? `<b class="badge" title="${openFlags} open">${openFlags}<span class="sr"> open</span></b>` : ''}</a>`).join('')).join('');
  return page(title, `<div class="ws">
    <aside class="side" aria-label="Clinic navigation">
      <a class="side-brand" href="/workspace" aria-label="REPLICA overview"><img src="/replica-beige.svg" alt="REPLICA" width="132" height="37"></a>      <nav class="side-nav" aria-label="Doctor workspace">${links}</nav>
      <div class="side-foot">
        <a class="side-me" href="/account"><i aria-hidden="true">${escape(initials(d.name))}</i><span><strong>${escape(drName(d.name))}</strong><small>${escape(d.specialty || d.clinic || 'Clinician')}</small></span></a>
        <div class="side-links"><form method="post" action="/sign-out"><button type="submit">${icon('signout', 'ic ic-s')}Sign out</button></form></div>
      </div>
    </aside>
    <div class="ws-main">
      <header class="topbar">
        <p class="crumbs"><span>${escape(d.clinic || 'REPLICA')}</span>${icon('chevron', 'ic ic-s')}<strong>${sectionName[current] || title}</strong></p>
        ${data.patients?.length ? `<form class="jump" method="get" action="/patient" role="search">${icon('search', 'ic ic-s')}<label class="sr" for="jump">Open a patient record</label><select id="jump" name="patient" data-jump required><option value="">Open a patient…</option>${data.patients.map(p => `<option value="${p.id}">${escape(p.reference)}</option>`).join('')}</select><button type="submit" class="jump-go">Open</button></form>` : ''}
        <time datetime="${today()}">${dateLabel}</time>
      </header>
      <main id="content" class="page">${contents}</main>
    </div></div>`, 'clinical');
}
export const head = (title, subtitle = '', control = '', eyebrow = '') => `<header class="page-head"><div>${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}<h1>${title}</h1>${subtitle ? `<p class="lede">${subtitle}</p>` : ''}</div>${control ? `<div class="head-actions">${control}</div>` : ''}</header>`;
const field = (label, control, hint = '') => `<label class="field"><span>${label}</span>${control}${hint ? `<small>${hint}</small>` : ''}</label>`;
function patientForm(data) {
  const p = data.patient;
  const sel = (name, values, current, blank) => `<select name="${name}">` + values.map(v => `<option value="${v}" ${String(current ?? '') === String(v) ? 'selected' : ''}>${v === '' ? blank : v}</option>`).join('') + '</select>';
  return `<a class="back-link" href="/patient?patient=${p.id}">${icon('back', 'ic ic-s')}Back to ${escape(p.reference)}</a>` +
    head('Edit record', 'Every change is kept in the record history.', '', escape(p.reference)) +
    `<form class="sheet" method="post" action="/patients/edit">${hidden('patient', p.id)}
    <section class="sheet-section"><div class="sheet-intro"><h2>Profile</h2><p>Details used for context and for the forecast inputs.</p></div><div class="field-grid">
      ${field('Recorded condition', `<input name="condition" required maxlength="150" value="${escape(p.condition)}">`)}
      ${field('Date of birth', `<input name="dob" type="date" max="${today()}" value="${escape(p.dob)}">`, 'Optional')}
      ${field('Gender', sel('gender', ['', 'Female', 'Male', 'Other', 'Not recorded'], p.gender, 'Choose gender'))}
      ${field('Years of education', `<input name="education_years" type="number" min="0" max="30" step="1" value="${escape(p.education_years)}">`, 'Optional. Values above 20 are kept but not used by the forecast.')}
      ${field('APOE4 allele count', sel('apoe4_allele_count', ['', 0, 1, 2], p.apoe4_allele_count, 'Unknown / not tested'))}
      ${field('Baseline date', `<input name="baseline" type="date" max="${today()}" value="${escape(p.baseline)}">`)}
      ${field('Contact phone', `<input name="phone" type="tel" maxlength="80" value="${escape(p.phone)}">`, 'Optional')}
    </div></section>
    <section class="sheet-section"><div class="sheet-intro"><h2>Clinical notes</h2><p>Leave unknown values blank.</p></div><div class="field-stack">
      ${area('history', 'Clinical history', p.history)}${area('medications', 'Medications', p.medications)}
      ${area('allergies', 'Allergies', p.allergies)}${area('care_plan', 'Care plan and goals', p.care_plan)}
    </div></section>
    <footer class="sheet-foot">${field('Change note', '<input name="change_note" maxlength="2000">', 'Optional. Saved with this revision.')}<div class="sheet-actions"><a class="btn ghost" href="/patient?patient=${p.id}">Cancel</a><button class="btn" type="submit">Save changes</button></div></footer></form>`;
}
const options = data => `<label class="field"><span>Patient</span><select name="patient" required>${data.patients.map(p => `<option value="${p.id}" ${p.id === data.patient?.id ? 'selected' : ''}>${escape(p.reference)}</option>`).join('')}</select></label>`;
function welcome(data) {
  const name = drName(data.doctor.name);
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' });
  const cx = 720, cy = 450;
  // Concentric, gently irregular rings centred behind the greeting.
  const rings = Array.from({ length: 13 }, (_, k) => {
    const base = 190 + k * 34;
    const pts = Array.from({ length: 97 }, (_, n) => {
      const a = (n / 96) * Math.PI * 2;
      const r = base * (1 + .05 * Math.cos(a * 3 + k * .5) + .025 * Math.sin(a * 5 - k * .7));
      return (n ? 'L' : 'M') + Math.round(cx + Math.cos(a) * r * 1.25) + ' ' + Math.round(cy + Math.sin(a) * r * .9);
    }).join('') + 'Z';
    return `<path pathLength="1" d="${pts}" class="ring" stroke-opacity="${(k % 3 === 0 ? .32 : .16).toFixed(2)}"/>`;
  }).join('');
  const orbit = (r, cls) => `<g class="orbit ${cls}"><circle cx="${cx + r}" cy="${cy}" r="4"/></g>`;
  return page('Welcome', `<main id="content" class="welcome-stage">
    <svg class="welcome-field" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <g class="rings" fill="none" stroke="#7851A9">${rings}</g>
      ${orbit(330, 'o1')}${orbit(470, 'o2')}${orbit(600, 'o3')}
    </svg>
    <section class="welcome-core" aria-labelledby="welcome-title">
      <img class="welcome-logo" src="/replica-color.png" alt="REPLICA" width="608" height="172">
      <p class="welcome-date">${date}</p>
      <h1 id="welcome-title">Welcome back,<br><span>${escape(name)}.</span></h1>
      <p class="welcome-note">A clearer view. A more informed next step.</p>
      <a class="welcome-go" href="/workspace">Enter workspace ${icon('arrow')}</a>
    </section></main>`, 'welcome-screen');
}
function account(data) {
  const d = data.doctor;
  return head('Account', 'Your profile and sign-in security.') + `${data.saved ? `<p class="toast" role="status">${icon('check', 'ic ic-s')}Changes saved.</p>` : ''}
  <div class="account-grid">
    <section class="panel profile-card"><div class="avatar-xl" aria-hidden="true">${escape(initials(d.name))}</div><h2>${escape(drName(d.name))}</h2><p>${escape(d.specialty || 'Specialty not set')}</p><dl class="mini-dl"><div><dt>Clinic</dt><dd>${escape(d.clinic || '—')}</dd></div><div><dt>Sign-in email</dt><dd>${escape(d.email)}</dd></div></dl></section>
    <div class="account-forms">
      <section class="panel"><h2 class="panel-title">Profile</h2><form class="form-grid" method="post" action="/account">
        ${field('Display name', `<input name="name" required maxlength="150" value="${escape(d.name)}">`)}
        ${field('Clinic or organization', `<input name="clinic" maxlength="150" value="${escape(d.clinic)}">`)}
        ${field('Specialty', `<input name="specialty" maxlength="150" value="${escape(d.specialty)}">`)}
        <div class="form-actions"><button class="btn" type="submit">Save profile</button></div></form></section>
      <section class="panel"><h2 class="panel-title">Password</h2><form class="form-grid" method="post" action="/account/password">
        ${field('Current password', '<input name="current" type="password" autocomplete="current-password" required maxlength="128">')}
        ${field('New password', '<input name="next" type="password" autocomplete="new-password" required minlength="8" maxlength="128">', 'At least 8 characters.')}
        <div class="form-actions"><button class="btn" type="submit">Update password</button></div></form></section>
    </div></div>`;
}
export function render(path, data) {
  if (path === '/welcome') return welcome(data);
  const titles = { '/patient': 'Patient ' + (data.patient?.reference || ''), '/visits/edit': 'Correct assessment', '/reports/new': 'Create report', '/patients/edit': 'Edit record' };
  const title = titles[path] || sectionName[path] || 'Workspace';
  const clinical = clinicalPage(path, data);
  if (clinical !== null) return shell(path, data, title, clinical);
  if (path === '/reports/new') return shell(path, data, title, `<a class="back-link" href="/reports">${icon('back', 'ic ic-s')}Reports</a>` + head('Create report', 'Saves a permanent snapshot of the record, including every recorded assessment.') +
    `<form class="sheet narrow" method="post" action="/reports"><section class="sheet-section single"><div class="field-stack">${options(data)}${field('Report title', '<input name="title" required maxlength="150" placeholder="Quarterly cognitive review">')}${area('notes', 'Report notes')}</div></section>
    <footer class="sheet-foot"><p class="hint">${icon('info', 'ic ic-s')}Reports cannot be edited after they are created.</p><div class="sheet-actions"><a class="btn ghost" href="/reports">Cancel</a><button class="btn" type="submit">Create report</button></div></footer></form>`);
  const extra = workspacePage(path, data, { escape, head, icon });
  if (extra !== null) return shell(path, data, title, extra);
  if (path === '/report-view') return page(data.report.title, `<main id="content" class="report-page">${logo}<div class="report-actions"><a href="/reports">Back to reports</a><button type="button" class="button" data-print>Print / save PDF</button></div><h1>${escape(data.report.title)}</h1><p>Created ${escape(data.report.created)}</p><pre>${escape(data.report.content)}</pre></main>`);
  if (path === '/') return landing(data.doctor);
  if (path === '/sign-in') return page('Sign in', `<main id="content" class="login-world">
    <div class="login-orbits" aria-hidden="true"><i></i><i></i><i></i></div>
    <a class="login-home" href="/">← Back to REPLICA</a>
    <section class="login-glass">${logo}<h1>Welcome back</h1>
    <div class="role-switch" role="group" aria-label="Sign-in role"><button type="button" data-role="doctor" aria-pressed="true">Doctor</button><button type="button" data-role="caregiver" aria-pressed="false">Caregiver</button></div>
    <div id="doctor-login">${data.error ? `<p class="error" role="alert">${escape(data.error)}</p>` : ''}
    ${form('/sign-in',input('email','Email','id="login-email" type="email" autocomplete="username" required maxlength="254" aria-describedby="email-error"') + '<p id="email-error" class="field-error" aria-live="polite"></p>' + input('password','Password','type="password" autocomplete="current-password" required minlength="8" maxlength="128"'),'Sign in')}</div>
    <div id="caregiver-login" hidden role="status"><h2>Coming soon</h2><p>The caregiver portal will be added soon.</p></div>
    </section></main>`, 'public');
  if (path === '/caregiver') return page('Caregiver portal', `${publicNav(data.doctor)}<main id="content" class="standalone"><h1>Caregiver portal</h1><p>Coming Soon</p></main>`, 'public');
  if (path === '/patients/edit') return shell(path, data, title, patientForm(data));
  if (path === '/change-password') return page('Change your password', `<main id="content" class="login-world">
    <div class="login-orbits" aria-hidden="true"><i></i><i></i><i></i></div>
    <section class="login-glass">${logo}<h1>Choose a new password</h1><p>Signed in as <strong>${escape(data.doctor.email)}</strong>. Replace the temporary password from your administrator before you open the workspace.</p>
    ${form('/account/password', input('current','Temporary password','type="password" autocomplete="current-password" required maxlength="128"') +
      input('next','New password (8–128 characters)','type="password" autocomplete="new-password" required minlength="8" maxlength="128"'),'Save new password')}
    ${form('/sign-out','','Sign out')}</section></main>`, 'public');
  if (path === '/account') return shell(path, data, title, account(data));
  return shell(path, data, 'Page unavailable', '<p>This page is unavailable.</p>');
}

export function errorPage(message, title = 'Unable to complete this action') {
  return page(title, `<main id="content" class="error-screen"><section><h1>${escape(title)}</h1><p role="alert">${escape(message)}</p><div><button type="button" class="button" data-go-back>Go back</button><a class="button ghost" href="/workspace">Your workspace</a></div></section></main>`);
}

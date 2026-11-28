import { progressionSource } from './progression.mjs';
export function workspacePage(path, data, {head,icon}) {
  if(path !== '/guide') return null;
  const steps = [
    ['patients','Review your patients','Open a patient record to review clinical background and recorded scores.'],
    ['assess','Record an assessment','Open Assessments from the sidebar, complete the interview and save the visit.'],
    ['activity','Read the trajectory','Review recorded CDR-SB scores and their change over time.'],
    ['forecast','Check the forecast','View 6, 12 and 24-month estimates with a 90% prediction interval.'],
    ['flag','Plan follow-up','Flag a patient with a review reason, then mark the review complete.'],
    ['reports','Create a report','Open Reports from the sidebar to create, download or print a snapshot.']
  ];
  return head('Guide') + `<ol class="guide-path">${steps.map(([ic,title,text],i)=>`<li><span class="g-num">${String(i+1).padStart(2,'0')}</span><span class="g-ic">${icon(ic,'ic')}</span><h2>${title}</h2><p>${text}</p></li>`).join('')}</ol>
  <section class="panel method-reference" aria-labelledby="classification-title"><h2 id="classification-title">How CDR-SB change is classified</h2>
  <table class="data"><thead><tr><th>Annual CDR-SB increase</th><th>Category</th></tr></thead><tbody><tr><td>Below 0</td><td>Score decreased</td></tr><tr><td>0</td><td>No recorded change</td></tr><tr><td>Above 0 to below 1 point</td><td>Slow</td></tr><tr><td>1 to below 2 points</td><td>Intermediate</td></tr><tr><td>2 points or more</td><td>Rapid</td></tr></tbody></table>
  <p>Latest CDR-SB compared with the closest earlier score at least 365 days apart. This comparison window is a REPLICA rule.</p><p>Research-based categories · <a href="${progressionSource}" target="_blank" rel="noopener noreferrer">Kersten et al., 2026</a></p></section>`;
}

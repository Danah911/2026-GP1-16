for (const button of document.querySelectorAll('[data-role]')) {
  button.addEventListener('click', () => {
    const doctor = button.dataset.role === 'doctor';
    document.querySelector('#doctor-login').hidden = !doctor;
    document.querySelector('#caregiver-login').hidden = doctor;
    for (const sibling of document.querySelectorAll('[data-role]')) sibling.setAttribute('aria-pressed', String(sibling === button));
  });
}
const assessment = document.querySelector('#assessment-form');
if (assessment) {
  const keys = ['memory','orientation','judgment','community','home','care'];
  const record = document.querySelector('#record-assessment');
  const fields = document.querySelector('#record-fields');
  const error = document.querySelector('#assessment-error');
  const patient = assessment.elements.patient;
  const date = assessment.elements.date;
  const patientQuery = new URLSearchParams(location.search).get('patient');
  if ([...patient.options].some(o=>o.value===patientQuery)) patient.value=patientQuery;
  function stage(total) {
    if(total===0) return 'Normal';
    if(total<=4) return 'Questionable cognitive impairment / very mild';
    if(total<=9) return 'Mild dementia';
    if(total<=15.5) return 'Moderate dementia';
    return 'Severe dementia';
  }
  function update() {
    const chosen = keys.map(k=>assessment.querySelector('[name="cdr_'+k+'"]:checked')).filter(Boolean);
    const total = chosen.reduce((sum,input)=>sum+Number(input.value),0);
    const complete=chosen.length===6;
    document.querySelector('[data-total]').textContent=chosen.length?String(total):'—';
    document.querySelector('[data-progress]').textContent=chosen.length+' of 6 domains rated'+(complete?'':' · incomplete');
    document.querySelector('[data-stage]').textContent='';
    assessment.elements.cdr_sb.value=complete?String(total):'';
    record.disabled=!complete;
    if(!complete) fields.hidden=true;
  }
  function baseline() { date.min=patient.selectedOptions[0]?.dataset.baseline || ''; }
  patient.addEventListener('change',baseline);
  assessment.addEventListener('change',update);
  assessment.addEventListener('reset',()=>setTimeout(()=>{fields.hidden=true;error.textContent='';baseline();update();},0));
  record.addEventListener('click',()=>{fields.hidden=false;baseline();patient.focus();});
  assessment.addEventListener('submit',async event=>{
    event.preventDefault();
    update();
    if(record.disabled || fields.hidden || !assessment.reportValidity()) return;
    error.textContent='';
    const confirm=fields.querySelector('[type="submit"]');
    confirm.disabled=true;
    try {
      const response=await fetch('/assessments',{method:'POST',headers:{Accept:'application/json'},body:new URLSearchParams(new FormData(assessment))});
      const result=await response.json();
      if(!response.ok) throw Error(result.error || 'Could not record assessment.');
      location.assign(result.redirect);
    } catch(cause) { error.textContent=cause.message || 'Connection failed. Your entries are still here. Try again.'; window.replicaError?.(error.textContent, confirm); }
    finally { confirm.disabled=false; }
  });
  baseline();update();
}

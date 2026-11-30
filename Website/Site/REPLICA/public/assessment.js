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
  const content = document.querySelector('#assessment-content');
  const patientQuery = new URLSearchParams(location.search).get('patient');
  if ([...patient.options].some(o=>o.value===patientQuery)) patient.value=patientQuery;
  function update() {
    const chosen = keys.map(k=>assessment.querySelector('[name="cdr_'+k+'"]:checked')).filter(Boolean);
    const total = chosen.reduce((sum,input)=>sum+Number(input.value),0);
    const complete=chosen.length===6;
    document.querySelector('[data-total]').textContent=chosen.length?String(total):'—';
    document.querySelector('[data-progress]').textContent=chosen.length+' of 6 domains rated'+(complete?'':' · incomplete');
    document.querySelector('[data-stage]').textContent='';
    assessment.elements.cdr_sb.value=complete?String(total):'';
    record.disabled=!complete || !patient.value;

  }
  function selectPatient() {
    content.disabled = !patient.value;
    content.hidden = !patient.value;
  }
  patient.addEventListener('change', () => {
    // A different patient starts a fresh assessment, never inherited answers.
    for (const input of content.querySelectorAll('input, textarea, select')) {
      if (input.type === 'radio' || input.type === 'checkbox') input.checked = false;
      else input.value = '';
      if (input.tagName === 'SELECT') input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    error.textContent = '';
    selectPatient();
  });
  assessment.addEventListener('change',update);
  assessment.addEventListener('reset',()=>setTimeout(()=>{error.textContent='';selectPatient();update();},0));
  assessment.addEventListener('submit',async event=>{
    event.preventDefault();
    update();
    if(record.disabled || !assessment.reportValidity()) return;
    error.textContent='';
    const confirm=record;
    confirm.disabled=true;
    try {
      const response=await fetch('/assessments',{method:'POST',headers:{Accept:'application/json'},body:new URLSearchParams(new FormData(assessment))});
      const result=await response.json();
      if(!response.ok) throw Error(result.error || 'Could not record assessment.');
      location.assign(result.redirect);
    } catch(cause) { error.textContent=cause.message || 'Connection failed. Your entries are still here. Try again.'; window.replicaError?.(error.textContent, confirm); }
    finally { confirm.disabled=false; }
  });
  selectPatient();update();
}

// Keep entered data on server/network errors; use one accessible recovery dialog.
const errorDialog = document.querySelector('#error-dialog');
let restoreFocus = null;
window.replicaError = (message, target) => {
  restoreFocus = target || document.activeElement;
  let title = 'Unable to continue';
  if (/email or password is incorrect/i.test(message)) {
    title = 'Sign-in failed'; message = 'Incorrect email or password.';
  } else if (/current password is incorrect/i.test(message)) {
    title = 'Invalid password'; message = 'Your current password is incorrect.';
  } else if (/email/i.test(message)) { title = 'Invalid email'; }
  else if (/connection|unavailable|timed out/i.test(message)) { title = 'Connection unavailable'; }
  document.querySelector('#error-title').textContent = title;
  document.querySelector('#error-message').textContent = message;
  if (!errorDialog.open) errorDialog.showModal();
};
errorDialog?.addEventListener('close', () => restoreFocus?.focus());
document.addEventListener('invalid', event => {
  const input=event.target;
  if(input.id==='login-email') return;
  event.preventDefault();
  const details=input.closest('details'); if(details) details.open=true;
  const label=input.labels?.[0]?.querySelector('span')?.textContent || input.labels?.[0]?.childNodes[0]?.textContent?.trim() || 'This field';
  const message = `${label}: ${input.validationMessage}`;
  if(!errorDialog.open) window.replicaError(message,input);
}, true);
document.querySelectorAll('[data-go-back]').forEach(button => button.addEventListener('click', () => {
  if (history.length > 1) history.back(); else location.assign('/workspace');
}));

const email = document.querySelector('#login-email');
if (email) {
  const hint = document.querySelector('#email-error');
  const password = email.form.elements.password;
  let checked = false;
  const checkEmail = () => {
    email.value = email.value.trim();
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value);
    const message = valid ? '' : 'Enter a valid email, such as name@example.com.';
    email.setCustomValidity(message);
    email.setAttribute('aria-invalid', String(!valid));
    hint.textContent = message;
    return valid;
  };
  email.addEventListener('blur', () => { checked = true; checkEmail(); });
  email.addEventListener('input', () => { if (checked) checkEmail(); });
  password.addEventListener('focus', () => {
    checked = true;
    if (!checkEmail()) { email.reportValidity(); email.focus(); }
  });
}

for (const form of document.querySelectorAll('form[method="post"]')) {
  if (form.id === 'assessment-form') continue;
  let saving = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !form.reportValidity()) return;
    const button = event.submitter || form.querySelector('[type="submit"]');
    const original = button?.textContent;
    saving = true;
    if (button) { button.disabled = true; button.textContent = 'Please wait…'; }
    form.setAttribute('aria-busy','true');
    try {
      const response = await fetch(form.action, {method:'POST', headers:{Accept:'application/json'}, body:new URLSearchParams(new FormData(form))});
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.redirect) throw new Error(result?.error || 'The server could not complete this action. Your entries are still here. Try again.');
      const target = new URL(result.redirect,location.origin);
      if(target.origin !== location.origin) throw new Error('Unexpected response. Refresh and try again.');
      location.assign(target.href);
    } catch (error) {
      window.replicaError(error instanceof TypeError ? 'Connection lost. Check that the website is running, then try again. Your entries are still here.' : error.message, button);
    } finally {
      saving = false;
      form.removeAttribute('aria-busy');
      if(button) {button.disabled=false;button.textContent=original;}
    }
  });
}
const serverError = document.querySelector('#doctor-login .error, .forecast [role="alert"]');
if(serverError) window.replicaError(serverError.textContent.trim());

const confirmation = document.querySelector('[data-save-confirmation]');
if (confirmation) {
  const dismiss = confirmation.querySelector('[data-dismiss-confirmation]');
  dismiss.hidden = false;
  dismiss.addEventListener('click', () => confirmation.remove());
  const current = new URL(location.href);
  for (const key of ['notice', 'saved', 'recorded']) current.searchParams.delete(key);
  history.replaceState(history.state, '', current);
}

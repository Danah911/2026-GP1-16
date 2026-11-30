// Progressive enhancement: keep native selects as the submitted source of truth.
// Each dropdown gets a keyboard-accessible search, including large patient lists.
document.querySelectorAll('select:not([multiple])').forEach((select, index) => {
  const label = select.labels?.[0]?.querySelector('span')?.textContent?.trim()
    || select.getAttribute('aria-label') || select.labels?.[0]?.textContent?.trim().split('\n')[0] || 'Options';
  const wrap = document.createElement('div');
  wrap.className = 'search-select';
  select.before(wrap);
  wrap.append(select);
  select.classList.add('native-search-select');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'search-select-trigger';
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const popup = document.createElement('div');
  popup.className = 'search-select-popup';
  popup.hidden = true;
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search…';
  search.setAttribute('aria-label', 'Search ' + label);
  search.autocomplete = 'off';
  const list = document.createElement('div');
  list.id = 'select-results-' + index;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  trigger.setAttribute('aria-controls', list.id);
  const status = document.createElement('p');
  status.className = 'select-no-results';
  status.setAttribute('role', 'status');
  popup.append(search, list, status);
  wrap.append(trigger, popup);
  const close = () => { popup.hidden = true; trigger.setAttribute('aria-expanded', 'false'); };
  const sync = () => {
    trigger.textContent = select.selectedOptions[0]?.textContent || 'Choose an option';
    trigger.disabled = select.disabled;
  };
  const render = () => {
    list.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase();
    const options = [...select.options].filter(o => !o.disabled && !o.hidden && o.textContent.toLocaleLowerCase().includes(query));
    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(option.selected));
      button.textContent = option.textContent;
      button.addEventListener('click', event => {
        event.preventDefault();
        const changed = select.value !== option.value;
        select.value = option.value;
        sync(); close(); trigger.focus();
        if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      list.append(button);
    }
    status.textContent = options.length ? '' : 'No matches';
  };
  const open = () => {
    if (select.matches(':disabled')) return;
    search.value = ''; render(); popup.hidden = false;
    trigger.setAttribute('aria-expanded', 'true'); search.focus();
  };
  trigger.addEventListener('click', () => popup.hidden ? open() : close());
  trigger.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); open(); }
  });
  search.addEventListener('input', render);
  popup.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); trigger.focus(); }
    const buttons = [...list.querySelectorAll('button')];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const current = buttons.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? Math.min(current + 1, buttons.length - 1) : Math.max(current - 1, 0);
      buttons[next]?.focus();
    }
    if (event.key === 'Enter' && event.target === search) { event.preventDefault(); buttons[0]?.click(); }
  });
  wrap.addEventListener('focusout', () => setTimeout(() => { if (!wrap.contains(document.activeElement)) close(); }, 0));
  document.addEventListener('click', event => { if (!wrap.contains(event.target)) close(); });
  select.addEventListener('change', sync);
  select.addEventListener('focus', open);
  select.addEventListener('invalid', open);
  select.form?.addEventListener('reset', () => setTimeout(() => { sync(); close(); }, 0));
  sync();
});

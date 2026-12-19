// Each editor keeps its draft separate until Save, including restoring the default.
for (const section of document.querySelectorAll('#prompts details')) {
  const kind = section.dataset.kind, key = kind + 'Prompt';
  const header = section.querySelector('summary');
  section.append(document.querySelector('#prompt-editor').content.cloneNode(true));
  const field = section.querySelector('textarea'), badge = header.querySelector('span');
  field.setAttribute('aria-label', header.textContent + ' prompt');
  const save = section.querySelector('.save-button'), restore = section.querySelector('.restore');
  const cancel = section.querySelector('.discard'), status = section.querySelector('[role=status]');
  let original, saved;
  function render() {
    const text = field.value.trim(), dirty = text !== saved;
    badge.textContent = dirty ? 'Unsaved' : saved === original ? 'Default' : 'Custom';
    restore.disabled = text === original;
    cancel.hidden = !dirty;
    save.disabled = !text || !dirty;
    status.textContent = !text ? 'Enter a prompt or restore the default.' :
      field.value.length >= 5500 ? field.value.length + ' / 6,000' : '';
  }
  function show(text) {
    field.value = text;
    field.scrollTop = 0;
    render();
  }
  restore.disabled = true;
  Promise.all([fetch('scripts/youtube-' + kind + '.txt').then(response => {
    if (!response.ok) throw Error();
    return response.text();
  }), chrome.storage.local.get(key)]).then(([text, prefs]) => {
    original = text.trim();
    saved = typeof prefs[key] === 'string' && prefs[key].trim() || original;
    field.disabled = false;
    show(saved);
  }).catch(() => { status.textContent = 'Couldn’t load this prompt. Reload Settings to retry.'; });
  field.oninput = render;
  restore.onclick = () => show(original);
  cancel.onclick = () => show(saved);
  field.onkeydown = event => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      save.click();
    }
  };
  save.onclick = async () => {
    const text = field.value.trim();
    save.disabled = restore.disabled = cancel.disabled = field.readOnly = true;
    try {
      if (text === original) await chrome.storage.local.remove(key);
      else await chrome.storage.local.set({[key]:text});
      saved = text;
      show(saved);
      status.textContent = 'Saved';
    } catch {
      render();
      status.textContent = 'Couldn’t save. Try again.';
    } finally {
      cancel.disabled = field.readOnly = false;
    }
  };
}

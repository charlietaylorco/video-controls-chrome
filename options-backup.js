(() => {
  const get = name => document.getElementById('backup-' + name);
  const dialog = get('dialog'), form = get('form'), fields = get('fields');
  const password = get('password'), repeat = get('repeat'), file = get('file');
  const submit = get('submit'), cancel = get('cancel'), message = get('message');
  let step, busy = false, confirmed;

  const errors = {
    password:'Choose a password with at least 12 characters.',
    mismatch:'The passwords don’t match. Enter them again.',
    unlock:'Couldn’t unlock this backup. Check the password or try another copy of the file.',
    invalid_backup:'Choose a complete .mvsbackup file exported from Settings.',
    version:'This backup format is newer than this extension supports. Update the extension and try again.',
    schema:'The installed database has an unexpected format. Update the extension before backing up.',
    open_views:'Close other extension tabs and side panels to finish saving their changes. Then try again.',
    busy:'The extension is still saving changes. Wait for that to finish, then try again.',
    quota:'The saved settings exceed this browser’s storage limits. Nothing was replaced.',
    reverted:'Restore failed. Your previous data was restored and verified. Check free space and try again.',
    rollback:'Restore failed and the previous data could not be verified. Keep your backup and retry in a fresh profile.',
    storage:'Couldn’t access the saved data. Check free space and try again.',
    worker:'Lost contact with the extension. Reopen Settings and check your data before trying again.'
  };

  // A MessagePort keeps the file between trusted pages and their registered
  // worker. The worker authenticates the calling page before accessing data.
  async function request(action, values) {
    const channel = new MessageChannel();
    let timeout;
    try {
      const response = new Promise((resolve, reject) => {
        const fail = () => reject({code:'worker'});
        channel.port1.onmessage = event => event.data?.ok ? resolve(event.data) : reject(event.data);
        channel.port1.onmessageerror = fail;
        timeout = setTimeout(fail, 5 * 60 * 1000);
        navigator.serviceWorker.ready.then(registration => {
          registration.active.postMessage({type:'profile-backup', action, ...values}, [channel.port2]);
        }).catch(fail);
      });
      return await response;
    } finally {
      clearTimeout(timeout);
      channel.port1.close();
    }
  }

  function show(text, error = false) {
    message.toggleAttribute('data-error', error);
    message.textContent = text;
  }
  function lock(value) {
    busy = value;
    fields.disabled = value || fields.hidden;
    cancel.disabled = submit.disabled = value;
  }
  function open(exporting) {
    form.reset();
    confirmed = null;
    step = exporting ? 'export' : 'preview';
    get('title').textContent = exporting ? 'Export backup' : 'Restore backup';
    fields.hidden = false;
    get('preview').hidden = true;
    get('pairing').hidden = true;
    get('source').hidden = exporting;
    get('create').hidden = !exporting;
    get('warning').hidden = cancel.hidden = false;
    file.required = !exporting;
    repeat.required = exporting;
    password.autocomplete = exporting ? 'new-password' : 'off';
    get('help').textContent = exporting
      ? 'Use at least 12 characters. Save this password separately. It can’t be recovered.'
      : 'Only open backups you trust. You can review the file before making changes.';
    submit.textContent = exporting ? 'Download backup' : 'Check backup';
    submit.removeAttribute('data-replace');
    get('status').textContent = '';
    show('');
    lock(false);
    dialog.showModal();
    (exporting ? password : file).focus();
  }
  function preview(info) {
    confirmed = info;
    step = 'restore';
    fields.hidden = true;
    get('preview').hidden = false;
    get('title').textContent = 'Review backup';
    get('date').textContent = new Date(info.createdAt).toLocaleString() + ' · Version ' + info.version;
    const counts = get('counts');
    counts.replaceChildren();
    for (const [label, value] of [
      ['Library videos',info.videos], ['Saved transcripts',info.transcripts], ['Scratchpads',info.notes], ['Chats',info.chats],
      ['History records',info.visits], ['Reader records',info.saves],
      ['Connection tokens',info.withTokens ? (info.connections ? 'Included' : 'None saved') : 'Excluded']
    ]) {
      const term = document.createElement('dt'), detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value.toLocaleString();
      counts.append(term, detail);
    }
    const notes = [];
    if (info.webConnections) notes.push('Web-only provider keys stay in the backup file and won’t be added to this extension.');
    if (!info.withTokens) notes.push('Restoring this copy removes current connection tokens. Reconnect your services afterward.');
    if (info.pendingChanges) notes.push('Pending Reader moves or deletions may resume (' + info.pendingChanges + ').');
    if (info.queued) notes.push('Queued summaries may use OpenAI credits (' + info.queued + ').');
    get('notice').textContent = notes.join(' ');
    submit.textContent = 'Restore and replace';
    submit.setAttribute('data-replace','');
    show('');
  }

  // Clear the password and the selected file synchronously. The dialog's
  // native close event can arrive after Settings has regained focus.
  function closeDialog() {
    form.reset();
    confirmed = null;
    dialog.close();
    if (step === 'done') location.reload();
  }
  get('export').onclick = () => open(true);
  get('restore').onclick = () => open(false);
  cancel.onclick = closeDialog;
  dialog.oncancel = event => {
    event.preventDefault();
    if (!busy) closeDialog();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    if (step === 'done') { closeDialog(); return; }
    lock(true);
    try {
      if (step === 'export') {
        if (password.value.trim().length < 12) throw {code:'password'};
        if (password.value !== repeat.value) throw {code:'mismatch'};
        show('Reading and encrypting your data…');
        const result = await request(step, {password:password.value, withTokens:get('tokens').checked});
        const url = URL.createObjectURL(result.file);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'video-controls-' + new Date(result.info.createdAt).toISOString().slice(0,10) + '.mvsbackup';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        get('status').textContent = 'Backup prepared. Check your downloads for ' + link.download + '.';
        closeDialog();
      } else {
        show(step === 'preview' ? 'Unlocking and checking the backup…' : 'Restoring and verifying your data. Keep Settings open…');
        const {info, restart} = await request(step, {file:file.files[0], password:password.value, confirmed});
        if (step === 'preview') {
          preview(info);
        } else {
          step = 'done';
          form.reset();
          cancel.hidden = get('warning').hidden = true;
          get('title').textContent = 'Backup restored';
          get('notice').textContent = '';
          get('pairing').hidden = !info.paired;
          submit.removeAttribute('data-replace');
          submit.textContent = 'Done';
          show('All saved records and settings matched the backup. ' + (restart
            ? 'Restart your browser to resume background tasks.'
            : 'Reload open video pages to pick up the changes.'));
        }
      }
    } catch (error) {
      show(errors[error?.code] || errors.worker, true);
    } finally {
      lock(false);
      if (dialog.open) {
        if (step === 'restore') cancel.focus();
        else if (step === 'done') submit.focus();
        else if (step === 'preview' || step === 'export') password.focus();
      }
    }
  };
})();

// Extension-only transport. Hosted pages load the same export UI against
// their open account database, with no extension permissions.
(() => {
  // An unpacked update can leave a previous worker running. Read from the
  // extension origin here so content never needs a worker reply or a second
  // in-memory copy of every transcript. Use the same schema owners as backup.
  async function capture() {
    if (window !== window.top) throw Error('Top-level extension page required');
    let luna, reader;
    try {
      await Promise.all([import('./backup.js'), import('./luna-service.js'), import('./reader-watch-store.js')]);
      luna = await MVSLuna.storage(indexedDB).open();
      reader = await MVSReaderWatchStore.create().open();
      return await MVSBackup.captureContent({storage:chrome.storage, luna, reader});
    } finally {
      luna?.close();
      reader?.close();
    }
  }

  function toast(text) {
    const message = document.createElement('div');
    message.setAttribute('role','status');
    message.className = 'wl-toast';
    message.textContent = text;
    document.body.append(message);
    setTimeout(() => message.remove(), 4200);
  }
  async function exportContent(id) {
    try {
      const module = await import(chrome.runtime.getURL('apps/web/exports.mjs'));
      const backup = document.createElement('a');
      backup.className = 'wl-link';
      backup.textContent = 'Export backup';
      backup.href = chrome.runtime.getURL('options.html#backup');
      backup.target = '_blank';
      backup.rel = 'noopener';
      const button = document.getElementById('backup-export');
      if (button) backup.onclick = event => {
        event.preventDefault();
        backup.closest('dialog').close();
        button.click();
      };
      await module.exportContent({actions:{capture},toast,backupLink:backup}, id);
    } catch {
      toast('Couldn’t open the exporter. Reload this tab and try again.');
    }
  }
  globalThis.MVSProfile = {exportContent};
  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('export-content').onclick = event => {
      event.currentTarget.closest(':popover-open')?.hidePopover();
      void exportContent();
    };
  }, {once:true});
})();

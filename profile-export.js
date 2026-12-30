// Extension-only transport. Hosted pages load the same export UI against
// their open account database, with no extension permissions.
(() => {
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
      const capture = async () => (await request('content')).content;
      await module.exportContent({actions:{capture},toast}, id);
    } catch {
      toast('Couldn’t open the exporter. Reload this tab and try again.');
    }
  }
  globalThis.MVSProfile = {request,exportContent};
  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('export-content').onclick = event => {
      event.currentTarget.closest(':popover-open')?.hidePopover();
      void exportContent();
    };
  }, {once:true});
})();

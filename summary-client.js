// Shared UI and messaging for the local library and Chromium side panel.
(() => {
  const errors = {
    invalid: 'Enter a YouTube video link.',
    no_captions: 'Captions unavailable.',
    translation: 'Couldn’t translate to English.',
    too_long: 'This transcript is too long to summarise.',
    interrupted: 'Retrieval was interrupted. Leave the temporary tab in the background and retry.',
    helper: 'The local helper is unavailable. Run npm run setup:luna on this Mac.',
    missing_key: 'Check the OpenAI key in .env.local.',
    limit: 'OpenAI usage or rate limit reached. Check billing or retry later.',
    access: 'The selected API project cannot use Luna.',
    api: 'Luna didn’t return a summary. Check your connection and retry.',
    storage: 'Couldn’t access the local library. Reload and try again.',
    forbidden: 'Open Summaries in a regular browser window.',
    changed: 'The video has changed. Check the latest entry.'
  };
  const progress = { queued: 'Waiting for earlier videos…', captions: 'Reading YouTube captions…', translating: 'Translating captions to English…', generating: 'Summarising and categorising…' };
  const send = async (type, fields) => {
    try { return await chrome.runtime.sendMessage({ type: 'luna-' + type, ...fields }) || { error:'storage' }; }
    catch { return { error:'storage' }; }
  };
  function destinations(announce) {
    return MVSWatchCardActions.create({
      summaries: true, announce,
      async send(message) {
        const unavailable = { ok: false, code: 'runtime_error' };
        let timer;
        try {
          const timeout = new Promise(resolve => {
            timer = setTimeout(() => resolve({ ok: false, code: 'request_uncertain' }), 40000);
          });
          return await Promise.race([chrome.runtime.sendMessage(message), timeout]) || unavailable;
        } catch { return unavailable; }
        finally { clearTimeout(timer); }
      }
    });
  }
  const system = matchMedia('(prefers-color-scheme: dark)');
  const defaults = {readerPanelTheme:'system', summariesAppearance:'auto', summariesPalette:'graphite'};
  function applyTheme() {
    chrome.storage.local.get(defaults, prefs => {
      if (chrome.runtime.lastError) return;
      const root = document.documentElement;
      const palette = ['ocean','iris','ember','olive'].includes(prefs.summariesPalette) ? prefs.summariesPalette : 'graphite';
      const appearance = ['light','dark'].includes(prefs.summariesAppearance) ? prefs.summariesAppearance : 'auto';
      const mode = appearance === 'auto' ? prefs.readerPanelTheme : appearance;
      root.dataset.theme = ['dark','light'].includes(mode) ? mode : system.matches ? 'dark' : 'light';
      root.dataset.palette = palette;
      for (const input of document.querySelectorAll('#themes input[type=radio]'))
        input.checked = input.value === (input.name === 'summariesPalette' ? palette : appearance);
    });
  }
  system.onchange = applyTheme;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(defaults).some(key => changes[key])) applyTheme();
  });
  applyTheme();
  function archiveControl(button,row,change) {
    const label = row.archived ? 'Restore from Archive' : 'Archive';
    button.title = button.ariaLabel = label;
    button.classList.toggle('restore',!!row.archived);
    button.onclick = () => change('archive',row,{value:!row.archived});
    return row.archived ? 'Restore' : label;
  }
  const quickDelete = event => event.isTrusted && event.button === 0 && event.metaKey;
  globalThis.MVSSummaryClient = {errors, progress, send, destinations, archiveControl, quickDelete, applyTheme};
})();

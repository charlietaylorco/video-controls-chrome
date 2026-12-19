// A chrome-extension: page supplies no HTTP referrer. Identify this app to
// YouTube for just the requested player navigation using its installed ID.
(() => {
  function playerRule(api, tabId, src) {
    const name = api.runtime.getManifest().name.toLowerCase().replace(/\s+/g, '-');
    const client = 'https://' + name + '.' + api.runtime.id + '/';
    return {
      // Concurrent tabs and quickly replaced players must not remove each other's rules.
      id: 1000000 + crypto.getRandomValues(new Uint32Array(1))[0] % 1000000000,
      action: {type:'modifyHeaders', requestHeaders:[{header:'referer', operation:'set', value:client}]},
      condition: {
        initiatorDomains:[api.runtime.id], tabIds:[tabId], resourceTypes:['sub_frame'],
        urlFilter:'|' + src + '|', isUrlFilterCaseSensitive:true
      }
    };
  }

  function attach(parent, row) {
    const url = MVSReaderCore.canonical(row.videoUrl);
    if (!url || url !== row.videoUrl) return;
    const id = new URL(url).searchParams.get('v');
    const media = parent.querySelector('.video-media'), thumb = media.querySelector('a');
    const badge = media.querySelector('.duration-badge');
    const actions = parent.querySelector('.review-player-actions'), close = actions.querySelector('button');
    const external = actions.querySelector('a'), error = parent.querySelector('.review-player-error');
    let current;

    function stop() {
      current?.frame?.remove();
      current?.release?.();
      current = null;
      actions.hidden = error.hidden = true;
      thumb.hidden = false;
      badge.hidden = !badge.textContent;
      media.removeAttribute('aria-busy');
    }
    close.onclick = () => { stop(); thumb.focus({preventScroll:true}); };
    async function openPlayer(href, seconds) {
      stop();
      const attempt = {};
      current = attempt;
      external.href = href;
      actions.hidden = false;
      media.setAttribute('aria-busy', 'true');
      // Starting via YouTube's own Play button lets the viewer control watch history.
      const src = 'https://www.youtube.com/embed/' + id + '?playsinline=1&rel=0' +
        (seconds ? '&start=' + seconds : '');
      try {
        const tab = await chrome.tabs.getCurrent();
        if (current !== attempt) return;
        const rule = playerRule(chrome, tab.id, src);
        const update = changes => chrome.declarativeNetRequest.updateSessionRules(changes);
        await update({addRules:[rule]});
        const release = () => {
          if (!attempt.release) return;
          attempt.release = null;
          void update({removeRuleIds:[rule.id]}).catch(() => {});
        };
        attempt.release = release;
        if (current !== attempt) { release(); return; }
        const frame = document.createElement('iframe');
        attempt.frame = frame;
        frame.title = 'YouTube player · ' + row.title;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.allow = 'encrypted-media; fullscreen; picture-in-picture';
        frame.allowFullscreen = true;
        frame.onload = () => {
          release();
          if (current === attempt) media.removeAttribute('aria-busy');
        };
        frame.src = src;
        thumb.hidden = badge.hidden = true;
        media.append(frame);
        media.scrollIntoView({block:'nearest'});
        close.focus({preventScroll:true});
      } catch {
        attempt.release?.();
        if (current !== attempt) return;
        media.removeAttribute('aria-busy');
        error.hidden = false;
      }
    }

    thumb.tabIndex = 0;
    thumb.setAttribute('aria-label', 'Load player · ' + row.title);
    const playLabel = document.createElement('span');
    playLabel.textContent = '▶  Watch here';
    thumb.append(playLabel);
    for (const anchor of [thumb, ...parent.querySelectorAll('.moment, .verdict a')]) {
      const seconds = Number(anchor.href.match(/&t=(\d+)s$/)?.[1] || 0);
      anchor.title = (seconds ? 'Load player at ' + MVSLunaPoints.timestamp(seconds) : 'Load YouTube player') + ' · ⌘-click to open on YouTube';
      anchor.addEventListener('click', event => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
            media.clientWidth < 200 || parent.clientHeight < 200) return;
        event.preventDefault();
        void openPlayer(anchor.href, seconds);
      });
    }
    return {stop};
  }
  globalThis.MVSSummaryPlayer = {attach};
})();

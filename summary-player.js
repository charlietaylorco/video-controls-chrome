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

  function attach(parent, row, beforeOpen) {
    const url = MVSReaderCore.canonical(row.videoUrl);
    if (!url || url !== row.videoUrl) return;
    const id = new URL(url).searchParams.get('v');
    const media = parent.querySelector('.video-media'), thumb = media.querySelector('a');
    const badge = media.querySelector('.duration-badge');
    const controls = document.getElementById('player-controls').content.cloneNode(true);
    const close = controls.querySelector('.player-close'), error = controls.querySelector('.player-error');
    let current;

    function syncHeading() {
      const heading = parent.querySelector('.player-heading');
      heading.querySelector('a').href = current?.href || url;
      if (current) heading.append(close);
      else close.remove();
    }

    function stop() {
      if (!current) return;
      current.frame?.remove();
      current.release?.();
      current = null;
      syncHeading();
      error.remove();
      thumb.hidden = false;
      badge.hidden = !badge.textContent;
      media.removeAttribute('aria-busy');
    }
    close.onclick = () => { stop(); thumb.focus({preventScroll:true}); };
    async function openPlayer(anchor, seconds) {
      beforeOpen?.();
      stop();
      const attempt = {href:anchor.href};
      current = attempt;
      syncHeading();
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
        if (anchor !== thumb) media.scrollIntoView({block:'nearest'});
        close.focus({preventScroll:true});
      } catch {
        attempt.release?.();
        if (current !== attempt) return;
        media.removeAttribute('aria-busy');
        thumb.hidden = badge.hidden = true;
        media.append(error);
        close.focus({preventScroll:true});
      }
    }

    thumb.tabIndex = 0;
    const playLabel = document.createElement('span');
    playLabel.textContent = '▶  Watch here';
    thumb.append(playLabel);
    // The summary can arrive while the user watches. Wire the fresh links
    // without replacing the thumbnail, controls or running iframe.
    function update(item) {
      row = item;
      syncHeading();
      thumb.setAttribute('aria-label', 'Watch here · ' + row.title);
      if (current?.frame) current.frame.title = 'YouTube player · ' + row.title;
      for (const anchor of [thumb, ...parent.querySelectorAll('.moment, .verdict a')]) {
        const seconds = Number(anchor.href.match(/&t=(\d+)s$/)?.[1] || 0);
        anchor.title = (seconds ? 'Load player at ' + MVSLunaPoints.timestamp(seconds) : 'Load YouTube player') + ' · ⌘-click to open on YouTube';
        anchor.onclick = event => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
              media.clientWidth < 200 || parent.clientHeight < 200) return;
          event.preventDefault();
          void openPlayer(anchor, seconds);
        };
      }
    }
    update(row);
    function watch() {
      if (current && !error.isConnected) close.focus({preventScroll:true});
      else void openPlayer(thumb,0);
    }
    return {stop,update,watch};
  }
  globalThis.MVSSummaryPlayer = {attach};
})();

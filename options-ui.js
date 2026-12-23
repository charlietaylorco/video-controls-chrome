(() => {
  document.getElementById('extension-version').textContent = chrome.runtime.getManifest().version;
  const library = document.querySelector('.library-link');
  library.addEventListener('click', async event => {
    if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const result = await chrome.runtime.sendMessage({type: 'open-summaries'}).catch(() => null);
    if (!result?.ok && result?.code !== 'private_context') location.assign(library.href);
  });

  // Follow the extension’s default appearance, including live changes.
  const media = matchMedia('(prefers-color-scheme: dark)');
  let theme = 'system';
  const normalizeTheme = value => ['light', 'dark'].includes(value) ? value : 'system';
  const applyTheme = () => {
    document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
  };
  chrome.storage.local.get({ readerPanelTheme: 'system' }, values => {
    theme = normalizeTheme(values.readerPanelTheme);
    applyTheme();
  });
  media.addEventListener('change', applyTheme);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.readerPanelTheme) return;
    theme = normalizeTheme(changes.readerPanelTheme.newValue);
    document.getElementById('reader-panel-theme').value = theme;
    applyTheme();
  });

  const navLinks = [...document.querySelectorAll('.section-nav a')];
  const sections = navLinks.map(link => document.querySelector(link.getAttribute('href')));
  let frame;
  const updateNavigation = () => {
    frame = null;
    const threshold = Math.min(180, innerHeight * .25);
    let index = 0;
    sections.forEach((section, current) => {
      if (section.getBoundingClientRect().top <= threshold) index = current;
    });
    // The final section may be too short to reach the activation threshold.
    if (scrollY + innerHeight >= document.documentElement.scrollHeight - 2) index = sections.length - 1;
    navLinks.forEach((link, current) => {
      if (current === index) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  };
  const scheduleNavigation = () => { if (!frame) frame = requestAnimationFrame(updateNavigation); };
  window.addEventListener('scroll', scheduleNavigation, { passive: true });
  window.addEventListener('resize', scheduleNavigation);
  window.addEventListener('load', scheduleNavigation);
  updateNavigation();

  const track = document.querySelector('.hover-layout');
  const sample = document.getElementById('hover-sample');
  let layout;
  let position = 50;
  function showSample(active) {
    if (!layout) return;
    const rate = MVSPlayback.rateAt(layout, position / 100);
    const label = rate ? rate + '×' : 'Saved speed';
    track.setAttribute('aria-valuenow', position);
    track.setAttribute('aria-valuetext', position + '%, ' + label);
    track.style.setProperty('--sample', position + '%');
    track.toggleAttribute('data-sampling', active);
    sample.textContent = active ? label + ' · ' + position + '%' : 'Move here to try';
  }
  function point(event) {
    const rect = track.getBoundingClientRect();
    position = Math.max(0, Math.min(100, Math.round((event.clientX - rect.left) / rect.width * 100)));
    showSample(true);
  }
  track.addEventListener('pointermove', point);
  track.addEventListener('pointerdown', point);
  track.addEventListener('pointerleave', () => showSample(track.matches(':focus-visible')));
  track.addEventListener('focus', () => showSample(true));
  track.addEventListener('blur', () => showSample(false));
  track.addEventListener('keydown', event => {
    const next = { ArrowLeft: position - 1, ArrowDown: position - 1, ArrowRight: position + 1,
      ArrowUp: position + 1, Home: 0, End: 100 }[event.key];
    if (!Number.isFinite(next)) return;
    event.preventDefault();
    position = Math.min(100, Math.max(0, next));
    showSample(true);
  });

  window.MVSOptionsUI = {
    updateHoverPreview(bands) {
      layout = bands;
      showSample(track.hasAttribute('data-sampling'));
      const outsideWidth = Math.max(0, (100 - bands.center.width) / 2 - bands.middle.width - bands.outer.width);
      document.querySelectorAll('[data-band]').forEach(node => {
        const band = bands[node.dataset.band] || { width: outsideWidth, speed: 0 };
        node.hidden = band.width <= 0;
        node.style.flexBasis = `${band.width}%`;
        node.dataset.enabled = String(band.speed > 0);
        node.firstElementChild.textContent = band.speed > 0 ? `${band.speed}×` : 'Saved';
      });
    }
  };
})();

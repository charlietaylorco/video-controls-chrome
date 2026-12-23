(() => {
  const bar = document.getElementById('icon-order');
  const tip = document.getElementById('order-tip');
  const descriptions = {
    pip: 'Play in picture-in-picture',
    'download-x': 'Download a video from X',
    downie: 'Open the video in Downie',
    luna: 'Summarise a YouTube video',
    reader: 'Save to Readwise Reader',
    raindrop: 'Save to Raindrop.io'
  };
  const { order, label, svg } = MVSOverlayIcons;
  const switches = { showDownie: 'downie', showLuna: 'luna', showReader: 'reader', showRaindrop: 'raindrop' };
  let drag, tipOwner;
  function description(button) {
    return descriptions[button.dataset.action] + (button.classList.contains('is-off') ? ' · Off' : '');
  }
  function showTip(button) {
    if (drag) return;
    tipOwner = button;
    tip.textContent = description(button);
    tip.hidden = false;
    const center = button.offsetLeft + button.offsetWidth / 2;
    const left = Math.max(0, Math.min(center - tip.offsetWidth / 2, tip.offsetParent.clientWidth - tip.offsetWidth));
    tip.style.left = left + 'px';
    tip.style.setProperty('--tip-point', center - left + 'px');
  }
  function hideTip() { tip.hidden = true; tipOwner = null; }
  const buttons = new Map(order().map(action => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action;
    button.setAttribute('aria-label', label(action));
    button.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
    button.addEventListener('pointerenter', () => showTip(button));
    button.addEventListener('pointerleave', hideTip);
    button.addEventListener('focus', () => showTip(button));
    button.addEventListener('blur', hideTip);
    button.innerHTML = svg(action);
    return [action, button];
  }));

  function describe(button, index) {
    button.setAttribute('aria-description', `${description(button)}. Position ${index + 1} of ${buttons.size}`);
  }
  function setVisibility(action, visible) {
    const button = buttons.get(action);
    document.getElementById('show-' + action).checked = visible;
    button.classList.toggle('is-off', !visible);
    if (button.parentElement) describe(button, [...bar.children].indexOf(button));
    if (tipOwner === button) showTip(button);
  }
  for (const [key, action] of Object.entries(switches)) {
    const input = document.getElementById('show-' + action);
    input.addEventListener('change', () => {
      const visible = input.checked;
      setVisibility(action, visible);
      chrome.storage.local.set({ [key]: visible }, () => {
        if (chrome.runtime.lastError && input.checked === visible) setVisibility(action, !visible);
        showStatus(label(action) + (visible ? ' button shown' : ' button hidden'));
      });
    });
  }

  function render(value) {
    const focused = bar.contains(document.activeElement) && document.activeElement;
    const actions = order(value);
    actions.forEach((action, i) => {
      const button = buttons.get(action);
      describe(button, i);
      if (bar.children[i] !== button) bar.insertBefore(button, bar.children[i] || null);
    });
    if (focused) {
      focused.focus({preventScroll:true});
      if (focused.matches(':focus-visible')) showTip(focused);
    }
  }
  function load() {
    chrome.storage.local.get(['iconOrder', ...Object.keys(switches)], values => {
      if (chrome.runtime.lastError || !values) {
        showStatus('Could not load overlay settings. Reload this page to try again.');
        return;
      }
      const playback = MVSPlayback.settings(values);
      for (const [key, action] of Object.entries(switches)) setVisibility(action, playback[key]);
      render(values.iconOrder);
    });
  }
  function move(from, to) {
    if (from === to || to < 0 || to >= bar.children.length) return;
    const iconOrder = Array.from(bar.children, button => button.dataset.action);
    const [action] = iconOrder.splice(from, 1);
    iconOrder.splice(to, 0, action);
    render(iconOrder);
    chrome.storage.local.set({iconOrder}, () => {
      showStatus(`${label(action)} moved to position ${to + 1} of ${iconOrder.length}`);
      if (chrome.runtime.lastError) load();
    });
  }

  // Leave the DOM in its saved order until drop, so cancellation is silent.
  bar.addEventListener('pointerdown', event => {
    const button = event.target.closest('button');
    if (!button || drag || !event.isPrimary || event.button !== 0) return;
    hideTip();
    const items = [...bar.children];
    const from = items.indexOf(button);
    const step = items[1].offsetLeft - items[0].offsetLeft;
    drag = {button, items, from, to:from, step, start:event.clientX, id:event.pointerId};
    button.setPointerCapture(event.pointerId);
    button.classList.add('moving');
  });
  bar.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const {from, items, step, start} = drag;
    const dx = Math.max(-from * step, Math.min((items.length - 1 - from) * step, event.clientX - start));
    const to = from + Math.round(dx / step);
    drag.button.style.translate = dx + 'px';
    if (to === drag.to) return;
    drag.to = to;
    items.forEach((item, i) => {
      if (i === from) return;
      const shift = i > from && i <= to ? -step : i < from && i >= to ? step : 0;
      item.style.translate = shift + 'px';
    });
  });
  function finish(save) {
    if (!drag) return;
    const {button, items, from, to, id} = drag;
    drag = null;
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    for (const item of items) item.style.translate = '';
    button.classList.remove('moving');
    if (save) move(from, to);
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    bar.addEventListener(type, event => {
      if (event.pointerId === drag?.id) finish(type === 'pointerup');
    });
  }
  window.addEventListener('resize', hideTip);
  window.addEventListener('blur', () => { hideTip(); finish(false); });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') { hideTip(); finish(false); }
  });
  bar.addEventListener('keydown', event => {
    if (drag || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const from = [...bar.children].indexOf(event.target);
    move(from, from + (event.key === 'ArrowLeft' ? -1 : 1));
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const [key, action] of Object.entries(switches)) {
      if (changes[key]) setVisibility(action, changes[key].newValue !== false);
    }
    if (!changes.iconOrder) return;
    finish(false);
    render(changes.iconOrder.newValue);
  });
  load();
})();

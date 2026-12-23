(() => {
  const bar = document.getElementById('icon-order');
  const { order, label, svg } = MVSOverlayIcons;
  let drag;
  const buttons = new Map(order().map(action => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action;
    button.title = label(action);
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
    button.innerHTML = svg(action);
    return [action, button];
  }));

  function render(value) {
    const focused = bar.contains(document.activeElement) && document.activeElement;
    const actions = order(value);
    actions.forEach((action, i) => {
      const button = buttons.get(action);
      button.setAttribute('aria-description', `Position ${i + 1} of ${actions.length}`);
      if (bar.children[i] !== button) bar.insertBefore(button, bar.children[i] || null);
    });
    if (focused) focused.focus({preventScroll:true});
  }
  function load() {
    chrome.storage.local.get('iconOrder', ({iconOrder}) => render(iconOrder));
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
  window.addEventListener('blur', () => finish(false));
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') finish(false);
  });
  bar.addEventListener('keydown', event => {
    if (drag || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const from = [...bar.children].indexOf(event.target);
    move(from, from + (event.key === 'ArrowLeft' ? -1 : 1));
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.iconOrder) return;
    finish(false);
    render(changes.iconOrder.newValue);
  });
  load();
})();

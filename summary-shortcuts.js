// The Summaries page and its focused YouTube frame receive separate key events.
globalThis.MVSSummaryShortcut = event => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
      event.altKey || event.ctrlKey || event.metaKey || event.getModifierState('AltGraph') ||
      document.designMode === 'on') return;
  if (event.key === '?') return 'help';
  if (event.shiftKey) {
    if (event.key === '>' || event.key === '.') return 'faster';
    if (event.key === '<' || event.key === ',') return 'slower';
    return;
  }
  if (event.code === 'Space') return 'toggle-playback';
  if (/^[0-9]$/.test(event.key)) return 'percentage';
  switch (event.key.toLowerCase()) {
    case 'e': return 'expand';
    case 'o': return 'open';
    case 't': return 'theatre';
    case 'm': return 'toggle-mute';
    case 'j': return 'rewind-ten';
    case 'l': return 'forward-ten';
    case 'arrowleft': return 'rewind';
    case 'arrowright': return 'forward';
    case 'escape': return 'escape';
  }
};
globalThis.MVSSummaryShortcut.repeats = action =>
  ['rewind','forward','rewind-ten','forward-ten','faster','slower'].includes(action);

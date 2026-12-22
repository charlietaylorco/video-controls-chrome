// Keep the stored response intact. Only emphasis and verified cue links become elements.
(() => {
  const verdict = { summary:'Summary is enough', highlights:'Watch highlights', full:'Watch in full', unclear:'Worth watching?' };
  const timestamp = seconds => {
    const pad = n => String(n).padStart(2,'0');
    const mins = Math.floor(seconds / 60);
    return (mins >= 60 ? Math.floor(mins / 60) + ':' + pad(mins % 60) : mins) + ':' + pad(seconds % 60);
  };
  // Notes stay plain text. Ignore parts of a longer or malformed time.
  function* noteTimes(text) {
    for (const match of text.matchAll(/(?<![\w:])(?:(\d{1,3}):([0-5]\d)|(\d{1,3})):([0-5]\d)(?!\w|:\d)/g)) {
      const [label,hours,minutes,shortMinutes,seconds] = match;
      yield {label,index:match.index,seconds:(hours || 0)*3600 + (minutes || shortMinutes)*60 + Number(seconds)};
    }
  }
  function appendText(parent,line) {
    const parts = line.split(/\*\*([^*\n]+)\*\*/);
    parts.forEach((part,index) => {
      if (!(index % 2)) { parent.append(part); return; }
      const strong = document.createElement('strong');
      strong.textContent = part;
      parent.append(strong);
    });
  }
  function render(el, videoUrl, summary, times = []) {
    if (!summary) { el.textContent = ''; return; }
    el.replaceChildren();
    let index = 0;
    summary.split('\n').forEach((line, i) => {
      if (i) el.append('\n');
      const seconds = /^\s*[-*•–—]\s+/.test(line) ? times[index++] : null;
      if (!Number.isInteger(seconds) || seconds < 0) { appendText(el,line); return; }
      const link = document.createElement('a');
      link.className = 'moment';
      link.href = videoUrl + '&t=' + seconds + 's';
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.title = 'Watch from ' + timestamp(seconds);
      appendText(link,line);
      const time = document.createElement('span');
      time.textContent = timestamp(seconds);
      link.append(' ', time);
      el.append(link);
    });
  }
  globalThis.MVSLunaPoints = {render, verdict, timestamp, noteTimes};
})();

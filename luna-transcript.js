// Only the worker can request a transcript, on its exact temporary watch page.
(() => {
  if (!/^#mvs-luna-[a-f0-9-]{36}$/.test(location.hash)) return;
  const here = location.href;
  let stopped = false;
  // Capture the fragment at document_start, before YouTube cleans its URL.
  const same = () => location.href === here || location.href === here.split('#')[0] ||
    location.href === here.split('#')[0].replace('&themeRefresh=1', '');
  const pause = () => new Promise(resolve => setTimeout(resolve, 350));
  function cueOffsets(segments, lines) {
    let offset = 0;
    const cues = [];
    segments.forEach((segment, index) => {
      const stamp = segment.querySelector('.segment-timestamp, [class*="timestamp" i], [data-start-time]')?.textContent ||
        segment.textContent.trim().match(/^\d+(?::\d\d){1,2}/)?.[0] || '';
      if (/^\d+(?::[0-5]\d){1,2}$/.test(stamp.trim())) {
        const seconds = stamp.trim().split(':').reduce((n, part) => 60 * n + Number(part), 0);
        cues.push([offset, seconds]);
      }
      offset += lines[index].length + 1;
    });
    return cues;
  }
  async function collect(id) {
    const deadline = Date.now() + 24000;
    let expanded = false, clicked = false, previous = 0, stable = 0;
    while (Date.now() < deadline && same() && !stopped) {
      const page = document.querySelector('ytd-watch-flexy[video-id="' + id + '"]');
      if (page) {
        const expand = page.querySelector('ytd-watch-metadata #expand');
        if (expand && !expanded) { expand.click(); expanded = true; }
        // uBlock may hide the whole section. Deliberately ignore rendered width.
        const button = page.querySelector('ytd-video-description-transcript-section-renderer button, button[aria-label="Show transcript"]');
        if (button && !clicked) { button.click(); clicked = true; }
        const segments = page.querySelectorAll('transcript-segment-view-model, ytd-transcript-segment-renderer');
        stable = segments.length && segments.length === previous ? stable + 1 : 0;
        previous = segments.length;
        if (stable >= 2) {
          const lines = Array.from(segments, segment => segment.querySelector('span[role="text"], .segment-text')?.textContent.trim());
          if (lines.every(Boolean)) {
            const content = lines.join(' ');
            if (content.length > 1000000) return { error: 'too_long' };
            const title = page.querySelector('ytd-watch-metadata h1')?.textContent.trim();
            const author = page.querySelector('#owner #channel-name a')?.textContent.trim() ||
              page.querySelector('#owner #channel-name')?.innerText.trim();
            const duration = globalThis.MVSReaderDuration?.parse(page.querySelector('.ytp-time-duration')?.textContent);
            let metadata;
            try {
              const source = Array.from(document.scripts, script => script.textContent)
                .filter(text => text.includes('ytInitialPlayerResponse') || text.includes('ytInitialData')).join('\n');
              const meta = name => document.querySelector('meta[itemprop="' + name + '"]')?.content;
              metadata = MVSLunaMetadata.extract(source, id, {
                description:page.querySelector('ytd-watch-metadata #description-inline-expander #description-text, ytd-watch-metadata #description-inline-expander #attributed-snippet-text')?.textContent,
                author, link: page.querySelector('#owner #channel-name a')?.href,
                channelId: meta('channelId'), publishedAt: meta('datePublished')
              });
            } catch { /* Missing metadata must never block a summary. */ }
            return { id, content, cues: cueOffsets(segments, lines), title, author, duration, ...metadata };
          }
        }
      }
      await pause();
    }
    return { error: !stopped && same() ? 'no_captions' : 'interrupted' };
  }
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!['luna-read', 'luna-owner', 'luna-stop'].includes(msg?.type) || sender.id !== chrome.runtime.id ||
        sender.url && sender.url !== chrome.runtime.getURL('background.js') ||
        !same() || stopped) return;
    if (msg.type === 'luna-stop') { stopped = true; return; }
    if (msg.type === 'luna-read' && here !== msg.url) return;
    async function respond() {
      if (!document.hidden && !(await chrome.runtime.sendMessage({type:'luna-background',here}))?.ok)
        return {error:'interrupted'};
      if (stopped || !same()) return {error:'interrupted'};
      if (msg.type === 'luna-owner') return {here};
      return collect(new URL(here).searchParams.get('v'));
    }
    respond().then(reply, () => reply({ error: 'no_captions' }));
    return true;
  });
})();

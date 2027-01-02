// Read only the transcript the user opened on this page, and only when
// the extension popup asks for a preview. No navigation or native messages.
(()=>{
  const ext=globalThis.browser||chrome;
  if (window!==window.top) return;
  function visible(el) {
    return el && !el.closest('[hidden],[aria-hidden="true"]') &&
      el.getClientRects().length && getComputedStyle(el).visibility==='visible';
  }
  function preview(id) {
    if (!/^[\w-]{11}$/.test(id)||MVSReaderCore.canonical(location.href)!=='https://www.youtube.com/watch?v='+id)
      return {error:'changed'};
    const lines=[];
    let size=0;
    for (const segment of document.querySelectorAll('transcript-segment-view-model,ytd-transcript-segment-renderer,ytm-transcript-segment-renderer')) {
      const owner=segment.closest('[video-id]');
      if (owner && owner.getAttribute('video-id')!==id) continue;
      const label=segment.querySelector('.segment-text,span[role="text"],[class*="segment-text" i]');
      if (!visible(label)) continue;
      const text=label.innerText.trim().replace(/\s+/g,' ');
      if (!text) continue;
      const stamp=segment.querySelector('.segment-timestamp,[class*="timestamp" i]')?.innerText.trim();
      const line=(/^(?:\d+:)?\d{1,2}:[0-5]\d$/.test(stamp)?stamp+' ':'')+text;
      size+=line.length+1;
      if (size>1000000) return {error:'large'};
      lines.push(line);
    }
    return lines.length?{id,text:lines.join('\n'),count:lines.length}:{error:'empty'};
  }
  ext.runtime.onMessage.addListener((message,sender,respond)=>{
    if (sender.id===ext.runtime.id && message?.type==='watchlater-transcript')
      respond(preview(message.video));
  });
})();

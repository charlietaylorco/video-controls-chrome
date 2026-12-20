// Shared video tools for the native sidebar, Summaries and Review.
(() => {
  const {send,errors} = MVSSummaryClient;
  // Group short caption cues for reading. Retain the untimed text before
  // the first cue and use only actual saved times for links.
  function showTranscript(container,row,{content,cues,error}) {
    if (error || !content) {
      container.textContent = error ? errors[error] || errors.storage : 'No transcript saved for this video.';
      return;
    }
    const fragment = document.createDocumentFragment();
    let start = 0, time;
    function paragraph(end) {
      const text = content.slice(start,end).trim();
      if (!text) return;
      const p = document.createElement('p');
      if (time !== undefined) {
        const link = document.createElement('a');
        link.className = 'chat-time';
        link.href = row.videoUrl+'&t='+time+'s';
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.textContent = MVSLunaPoints.timestamp(time);
        p.append(link,' ');
      }
      p.append(text);
      fragment.append(p);
    }
    for (const [offset,seconds] of cues || []) {
      if (!Number.isSafeInteger(offset) || offset < start || offset >= content.length ||
          !Number.isSafeInteger(seconds) || seconds < 0) continue;
      if (time !== undefined && seconds-time < 20 && offset-start < 280) continue;
      paragraph(offset);
      start = offset;
      time = seconds;
    }
    paragraph(content.length);
    container.replaceChildren(fragment);
  }
  function create({refresh,beforeOpen,watch,collapsed}) {
    const host = document.querySelector('#video-tools');
    host.innerHTML = `
  <button id="chat-toggle" aria-expanded="false" aria-controls="video-chat" hidden>
    Chat with video
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m5 8 5 5 5-5"/></svg>
  </button>
  <section id="pad" aria-label="Scratchpad" hidden>
    <button id="toggle" aria-controls="drawer" aria-expanded="false">
      Scratchpad <span id="pad-status"></span>
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m5 8 5 5 5-5"/></svg>
    </button>
    <div id="drawer" inert hidden>
      <div class="drawer-content">
        <textarea id="notes" dir="auto" spellcheck="false" autocomplete="off" maxlength="50000" aria-label="Notes for this video" aria-describedby="pad-hint" placeholder="Jot something down…"></textarea>
        <div class="pad-actions">
          <span id="pad-hint" role="status">Only in this browser</span>
          <button id="reload" class="minor" hidden>Reload notes</button>
          <button id="save" class="minor" hidden>Retry save</button>
          <button id="copy" class="minor" disabled>Copy</button>
        </div>
      </div>
    </div>
  </section>
  <button id="transcript-toggle" aria-expanded="false" aria-controls="transcript" hidden>
    Transcript
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m5 8 5 5 5-5"/></svg>
  </button>
  <section id="transcript" aria-label="Saved transcript" tabindex="0" hidden></section>
`;
    const $ = selector => host.querySelector(selector);
    const notes = $('#notes'), toggle = $('#toggle'), pad = $('#pad');
    const drafts = new Map();
    let row, draft;
    const layout = sizing(host);
    const chat = MVSSummaryChat.create({toggle:$('#chat-toggle'),beforeOpen,watch,onChange:layout,collapsed});
    const transcript = $('#transcript'), transcriptToggle = $('#transcript-toggle');
    let enabled = false, readId = 0;
    async function readTranscript() {
      const ticket = ++readId;
      transcript.textContent = 'Loading saved transcript…';
      const result = await send('transcript',{pageUrl:row.videoUrl,job:row.job});
      if (ticket === readId) showTranscript(transcript,row,result);
    }
    function setTranscript(open) {
      transcript.hidden = !open;
      transcriptToggle.setAttribute('aria-expanded',String(open));
      if (open) void readTranscript();
      else {
        readId++;
        transcript.replaceChildren();
      }
      layout();
    }
    function useTranscript(value) {
      enabled = value === true;
      transcriptToggle.hidden = !enabled || !row;
      if (!enabled && !transcript.hidden) {
        setTranscript(false);
        collapsed?.();
      } else layout();
    }
    chrome.storage.local.get('summariesShowTranscript').then(prefs=>useTranscript(prefs.summariesShowTranscript));
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area==='local' && changes.summariesShowTranscript) useTranscript(changes.summariesShowTranscript.newValue);
    });
    transcriptToggle.onclick = ()=>{
      setTranscript(transcript.hidden);
      if (transcript.hidden) collapsed?.();
      else transcript.focus({preventScroll:true});
    };
    transcript.onkeydown = event=>{
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      transcriptToggle.focus({preventScroll:true});
      transcriptToggle.click();
    };
    transcript.onclick = event=>{
      const link = event.target.closest('a');
      if (!link || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const seconds = parseInt(new URL(link.href).searchParams.get('t'),10);
      if (watch?.(row,link,seconds)) event.preventDefault();
    };
    function expand(open,focus = true) {
      toggle.setAttribute('aria-expanded', String(open));
      $('#drawer').inert = $('#drawer').hidden = !open;
      layout();
      if (open && focus) notes.focus({preventScroll:true});
    }
    function collapse() {
      expand(false);
      toggle.focus({preventScroll:true});
      collapsed?.();
    }
    toggle.onclick = () => $('#drawer').hidden ? expand(true) : collapse();
    pad.onkeydown = event => {
      if (event.key === 'Escape' && !event.isComposing && !$('#drawer').inert) {
        event.preventDefault();
        collapse();
      }
    };
    function padStatus() {
      const {error, pending, text, temporary} = draft;
      const conflict = error === 'conflict' || error === 'changed';
      pad.dataset.temporary = String(!!temporary);
      pad.dataset.filled = String(Boolean(text));
      pad.dataset.error = String(Boolean(error));
      $('#pad-status').textContent = temporary ? 'Temporary' : error ? 'Unsaved' : pending ? 'Saving…' : text ? 'Saved' : '';
      $('#pad-hint').textContent = temporary && draft.hasNotes ? 'Saved notes exist. Copy your text before switching.'
        : temporary ? 'Not saved. Clears when you leave this video or close the sidebar.'
        : conflict ? 'Changed elsewhere. Copy your draft before reloading.'
        : error ? 'Couldn’t save in this browser.' : 'Only in this browser';
      $('#copy').textContent = 'Copy';
      $('#copy').disabled = !text;
      $('#reload').hidden = temporary ? !row || (!draft.hasNotes && !!text) : !conflict;
      $('#reload').textContent = temporary ? 'Use saved pad' : 'Reload notes';
      $('#save').hidden = temporary ? !row || draft.hasNotes || !text : !error || conflict;
      $('#save').textContent = temporary ? 'Save notes' : 'Retry save';
    }
    function bindPad(item, result) {
      const key = item.id + ':' + item.savedAt;
      draft = drafts.get(key) || {key, pageUrl:item.videoUrl, savedAt:item.savedAt,
        editor:crypto.randomUUID(), sequence:0, text:result.text, revision:result.revision};
      notes.value = draft.text;
      notes.readOnly = false;
      pad.hidden = false;
      padStatus();
      layout();
    }
    async function save() {
      const current = draft, sequence = ++current.sequence;
      const {key, pageUrl, savedAt, editor, revision} = current;
      current.text = notes.value;
      current.pending = true;
      current.error = '';
      drafts.set(key,current);
      padStatus();
      // Dispatch on input. A debounce here would lose the last keystrokes when
      // Chromium tears down a panel. Replies belong to this video and edit only.
      const result = await send('scratchpad',{pageUrl, savedAt, editor, sequence, revision, text:current.text});
      if (current.sequence !== sequence) return;
      current.pending = false;
      if (result.ok) {
        current.revision = result.revision;
        drafts.delete(key);
      } else current.error = result.error || 'storage';
      if (draft === current) padStatus();
    }
    notes.oninput = () => {
      if (!draft) return;
      if (!draft.temporary) return void save();
      draft.text = notes.value;
      padStatus();
    };
    $('#save').onclick = () => {
      if (!draft) return;
      if (draft.temporary) {
        if (!row || draft.hasNotes) return;
        bindPad(row,{text:draft.text,revision:''});
      }
      void save();
    };
    $('#reload').onclick = () => refresh(true);
    $('#copy').onclick = async () => {
      const current = draft, text = notes.value;
      try {
        await navigator.clipboard.writeText(text);
        if (current === draft && text === notes.value) $('#copy').textContent = 'Copied';
      } catch {
        if (current !== draft) return;
        notes.select();
        $('#pad-hint').textContent = 'Press ⌘C or Ctrl+C to copy.';
      }
    };

    function reset() {
      row = draft = null;
      transcriptToggle.hidden = true;
      setTranscript(false);
      pad.hidden = true;
      notes.value = '';
      notes.readOnly = true;
      $('#pad-status').textContent = '';
      $('#pad-hint').textContent = 'Loading notes…';
      $('#reload').hidden = $('#save').hidden = true;
      $('#copy').disabled = true;
      pad.dataset.error = pad.dataset.filled = 'false';
      expand(false);
      chat.bind(null);
    }
    function bind(item) {
      const changed = row?.job !== item.job || row?.status !== item.status;
      row = item;
      transcriptToggle.hidden = !enabled;
      if (changed && !transcript.hidden) void readTranscript();
      chat.bind(item);
      pad.hidden = false;
      if (!draft) pad.dataset.filled = String(!!item.hasNotes);
      layout();
    }
    function snapshot() {
      return {draft,sequence:draft?.sequence,saving:draft?.pending};
    }
    function update(item,result,previous,reload,keepTemporary) {
      // An unsaved video's temporary text always requires explicit opt-in.
      if (keepTemporary) {
        draft.hasNotes = Boolean(result.revision || drafts.has(item.id + ':' + item.savedAt));
        padStatus();
      } else if (!draft || draft.temporary) {
        bindPad(item,result);
      } else if (previous.draft === draft && previous.sequence === draft.sequence && !previous.saving && !draft.pending &&
                 (reload || !draft.error && draft.revision !== result.revision)) {
        drafts.delete(draft.key);
        bindPad(item,result);
      }
    }
    function temporary() {
      draft = {temporary:true,text:''};
      notes.readOnly = false;
      pad.hidden = false;
      padStatus();
      layout();
    }
    function loadError(error) {
      if (draft) return;
      pad.dataset.error = 'true';
      $('#pad-hint').textContent = errors[error] || errors.storage;
      $('#reload').hidden = false;
    }
    return {chat,expand,bind,reset,temporary,snapshot,update,loadError,
      get draft() { return draft; },forget:()=>drafts.delete(draft?.key)};
  }

  function grip(host,name,control,change,direction = -1) {
    const bar = document.createElement('div');
    bar.className = 'tool-resize';
    bar.tabIndex = 0;
    bar.setAttribute('role','separator');
    bar.setAttribute('aria-orientation','horizontal');
    bar.setAttribute('aria-controls',control);
    bar.ariaLabel = 'Resize ' + name;
    bar.title = 'Drag or use ↑ ↓ to resize · Double-click to reset';
    let drag;
    function cancel(event) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      change(drag.start);
      bar.releasePointerCapture(drag.id);
    }
    bar.onpointerdown = event=>{
      if (host.classList.contains('resizing-tools') || event.button || !event.isPrimary) return;
      event.preventDefault();
      bar.setPointerCapture(event.pointerId);
      drag = {id:event.pointerId,y:event.clientY,start:Number(bar.ariaValueNow)};
      host.classList.add('resizing-tools');
      document.addEventListener('keydown',cancel,true);
    };
    bar.onpointermove = event=>{
      if (drag?.id === event.pointerId) change(drag.start + direction*(event.clientY-drag.y));
    };
    bar.onlostpointercapture = () => {
      drag = null;
      document.removeEventListener('keydown',cancel,true);
      host.classList.remove('resizing-tools');
    };
    bar.ondblclick = () => change(undefined);
    bar.onkeydown = event=>{
      const value = Number(bar.ariaValueNow);
      const sizes = {ArrowUp:value-20*direction,ArrowDown:value+20*direction,Home:0,End:Infinity,Enter:undefined};
      if (!Object.hasOwn(sizes,event.key)) return;
      event.preventDefault();
      change(sizes[event.key]);
    };
    return bar;
  }
  function size(bar,value,min,max) {
    min = Math.min(min,max);
    const px = Math.round(Math.max(min,Math.min(max,value)));
    bar.ariaValueMin = String(min);
    bar.ariaValueMax = String(max);
    bar.ariaValueNow = String(px);
    bar.ariaValueText = px+' pixels';
    return px;
  }

  // In the library the two tools share the full height. In Review and the
  // sidebar, the upper grip changes how much space remains for the summary.
  function sizing(host) {
    const panel = document.querySelector('#video-panel'), review = document.querySelector('#review-body');
    const pad = host.querySelector('#pad'), drawer = host.querySelector('#drawer');
    const toggle = host.querySelector('#chat-toggle');
    const preferences = {};
    let surface;
    function resize(key,value) {
      preferences[surface][key] = value;
      layout();
    }
    const top = grip(host,'chat','video-chat',value=>resize('total',value));
    const bottom = grip(host,'Scratchpad','drawer',value=>resize('notes',value));
    const transcript = host.querySelector('#transcript'), transcriptToggle = host.querySelector('#transcript-toggle');
    const captions = grip(host,'transcript','transcript',value=>resize('transcript',value));
    toggle.before(top);
    pad.prepend(bottom);
    transcriptToggle.before(captions);
    function layout() {
      const chat = host.querySelector('#video-chat');
      const inReview = review?.contains(host), library = panel && !inReview;
      surface = inReview ? 'review' : library ? 'library' : 'sidebar';
      const pref = preferences[surface] ||= {};
      const both = !chat.hidden && !drawer.hidden;
      const alone = chat.hidden && drawer.hidden;
      top.hidden = library || chat.hidden;
      bottom.hidden = drawer.hidden || library && chat.hidden;
      captions.hidden = transcript.hidden || library && alone;
      const height = inReview ? review.clientHeight-56 : library ? panel.clientHeight-panel.firstElementChild.offsetHeight :
        innerHeight-document.querySelector('#content').offsetTop-72;
      const available = Math.max(0,height-toggle.offsetHeight-pad.querySelector('#toggle').offsetHeight-transcriptToggle.offsetHeight);
      host.classList.toggle('compact-tools',available < 330);
      // On very short screens the panel can scroll to keep both editors usable.
      const minimum = (chat.hidden ? 0 : 150) + (drawer.hidden ? 0 : 80);
      const shared = both || !transcript.hidden;
      const total = library ? Math.max(minimum+(transcript.hidden ? 0 : 90),available) : chat.hidden ? available :
        size(top,pref.total ?? Math.round(available*(shared ? .9 : .68)),minimum+(transcript.hidden ? 0 : 90),available);
      const textHeight = transcript.hidden ? 0 : library && alone ? total :
        size(captions,pref.transcript ?? total*(alone ? .62 : .34),90,Math.max(0,total-Math.min(minimum,total*.72)));
      const remaining = total-textHeight;
      const limit = chat.hidden ? remaining : Math.max(0,remaining-Math.min(190,Math.round(remaining*.6)));
      const noteHeight = drawer.hidden ? 0 : library && chat.hidden ? remaining :
        size(bottom,pref.notes ?? Math.min(225,Math.round(remaining*(both ? .32 : .42))),80,limit);
      transcript.style.height = textHeight+'px';
      drawer.style.height = noteHeight+'px';
      chat.style.height = Math.max(0,remaining-noteHeight)+'px';
    }
    const observer = new ResizeObserver(layout);
    for (const el of [panel,review,panel?.firstElementChild,document.querySelector('.panel-header'),document.querySelector('#notice')])
      if (el) observer.observe(el);
    window.addEventListener('resize',layout);
    return layout;
  }

  function library(watch,feedback,onFocusChange) {
    const panel = document.querySelector('#video-panel'), host = document.querySelector('#video-tools');
    const grid = document.querySelector('.videos');
    // Update the player alongside the panel width. Observing the grid here
    // would resize the same grid whenever the player height changes.
    const split = MVSSummarySplit.create(document.body,'summariesToolsSplit',feedback,{panel:true,onResize:resizeVideo});
    let current, focused, thumbnail, reviewPlayer, request = 0;
    const heightGrip = grip(document.body,'video height',grid.id,value=>{
      if (!focused) return;
      focused.height = value === undefined ? undefined : Math.max(200,Math.min(value,Number(heightGrip.ariaValueMax)));
      resizeVideo();
    },1);
    heightGrip.classList.add('video-height');
    heightGrip.hidden = true;
    panel.before(heightGrip);
    function resizeVideo() {
      if (!focused) return;
      const stacked = !panel.hidden && innerWidth <= 740;
      const initial = Math.max(200,Math.round(Math.min(grid.clientWidth*9/16,innerHeight*(stacked ? .31 : .68))));
      // Leave a strip of the feed available below a pinned player.
      const limit = stacked ? initial : Math.max(initial,innerHeight-80);
      const height = size(heightGrip,focused.height ?? initial,200,limit);
      heightGrip.hidden = !!focused.theatre || limit === 200;
      document.body.style.setProperty('--stage-height',height+'px');
      document.body.style.setProperty('--stage-limit',limit+'px');
    }
    // A visible vertical divider already calls resizeVideo through split.refresh.
    window.addEventListener('resize',()=>{
      if (panel.hidden || innerWidth <= 740) resizeVideo();
    });
    const tools = create({refresh,watch:(row,link,seconds)=>reviewPlayer ?
      reviewPlayer.seek(link,seconds) : watch(row,link,seconds),beforeOpen:show,collapsed() {
      if (!panel.hidden && !host.querySelector('[aria-expanded=true]')) dismiss();
    }});
    async function refresh(reload = false) {
      if (!current) return;
      const ticket = ++request, previous = tools.snapshot();
      const result = await send('notes',{pageUrl:current.videoUrl,savedAt:current.savedAt});
      if (request !== ticket) return;
      if (result.error) tools.loadError(result.error);
      else tools.update(current,result,previous,reload);
    }
    // Keep the original card attached. Moving a live iframe would reload YouTube.
    function focus(button) {
      const card = button.closest('.video');
      const scroll = focused?.scroll ?? window.scrollY;
      if (focused) {
        clearTheatre();
        focused.card.classList.remove('focus-video');
        labelExpand('Expand video');
      }
      focused = {card,button,scroll,height:focused?.height};
      card.classList.add('focus-video');
      document.body.classList.add('focus-open');
      onFocusChange(card,true);
      grid.scrollTop = 0;
    }
    function labelExpand(label) {
      const expand = focused.card.querySelector('.expand-video');
      if (expand) expand.title = expand.ariaLabel = label;
      return expand;
    }
    function setPanel(open) {
      panel.hidden = !open;
      if (focused.theatre) {
        edge.ariaExpanded = String(open);
        if (open) return;
      }
      document.body.classList.toggle('chat-open',open);
      if (open && innerWidth > 740) split.refresh();
      else resizeVideo();
      labelExpand(open ? 'Expand video' : 'Back to summaries');
    }
    // The edge sits above the iframe, where pointer events can reach the page.
    const edge = document.createElement('button');
    edge.className = 'theatre-edge';
    edge.ariaLabel = 'Show video tools';
    edge.setAttribute('aria-controls',panel.id);
    let peekTimer, hideTimer, overPanel = false;
    function peek() {
      const item = focused?.theatre?.getItem();
      if (!item || document.fullscreenElement || document.querySelector('dialog[open],:popover-open')) return;
      show(item,edge);
      // A hover should never move keyboard focus or interrupt playback.
      if (!host.querySelector('[aria-expanded=true]')) {
        if (!host.querySelector('#chat-toggle').hidden) tools.chat.open(item,edge,undefined,false);
        tools.expand(true,false);
      }
    }
    function hidePeek() {
      if (!focused?.theatre || panel.hidden) return;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(()=>{
        // The reply log can take focus for scrolling. Only an editor pins the peek.
        if (!focused?.theatre || panel.hidden || overPanel || panel.querySelector('textarea:focus') ||
            document.querySelector('dialog[open],:popover-open')) return;
        setPanel(false);
      },180);
    }
    edge.onpointermove = event=>{
      if (!peekTimer && event.pointerType === 'mouse' && !event.buttons) peekTimer = setTimeout(peek,180);
    };
    edge.onpointerleave = ()=>{
      clearTimeout(peekTimer);
      peekTimer = null;
      hidePeek();
    };
    edge.onclick = ()=>{
      peek();
      if (!panel.hidden) panel.querySelector('.chat-close').focus({preventScroll:true});
    };
    function leavePanel() {
      overPanel = false;
      hidePeek();
    }
    panel.addEventListener('pointerenter',()=>{
      overPanel = true;
      // Moving straight into the embedded player can skip the panel's pointerleave.
      if (focused?.theatre) focused.card.querySelector('iframe')?.contentWindow.postMessage(
        {type:'summary-panel-enter'},'https://www.youtube.com');
    });
    panel.addEventListener('pointerleave',leavePanel);
    panel.addEventListener('focusout',hidePeek);
    window.addEventListener('message',event=>{
      if (!focused?.theatre || panel.hidden || event.origin !== 'https://www.youtube.com' ||
          event.data?.type !== 'summary-player-enter') return;
      if (focused.card.querySelector('iframe')?.contentWindow === event.source) leavePanel();
    });
    function clearTheatre() {
      if (!focused.theatre) return;
      clearTimeout(peekTimer);
      peekTimer = null;
      clearTimeout(hideTimer);
      overPanel = false;
      edge.remove();
      const {button} = focused.theatre;
      button.ariaPressed = 'false';
      button.title = 'Theatre mode (T)';
      focused.theatre = null;
      document.body.classList.remove('theatre-open');
    }
    function exitTheatre(card) {
      if (!focused?.theatre || focused.card !== card) return;
      const {fromGrid,toolsOpen,scroll} = focused.theatre;
      if (fromGrid) return close();
      clearTheatre();
      setPanel(toolsOpen);
      grid.scrollTop = scroll;
    }
    function theatre(button,getItem) {
      const card = button.closest('.video');
      if (focused?.theatre && focused.card === card) return exitTheatre(card);
      const fromGrid = !focused || focused.card !== card;
      if (fromGrid) expand(card.querySelector('.expand-video'));
      focused.theatre = {button,getItem,fromGrid,toolsOpen:!panel.hidden,scroll:grid.scrollTop};
      button.ariaPressed = 'true';
      button.title = 'Exit theatre mode (T)';
      document.body.classList.add('theatre-open');
      setPanel(false);
      grid.scrollTop = 0;
      const media = card.querySelector('.video-media');
      media.append(edge);
      if (!media.contains(document.activeElement)) media.focus({preventScroll:true});
    }
    function expand(button) {
      if (focused?.card.contains(button) && (panel.hidden || focused.theatre)) return close();
      if (focused && !focused.card.contains(button)) resetTools();
      focus(button);
      setPanel(false);
    }
    function resetTools() {
      request++;
      reviewPlayer = null;
      current = null;
      thumbnail?.destroy();
      thumbnail = null;
      tools.reset();
      if (!panel.contains(host)) panel.append(host);
    }
    function close() {
      resetTools();
      if (!focused) return;
      clearTheatre();
      const {card,button,scroll} = focused;
      const expand = labelExpand('Expand video');
      focused = null;
      panel.hidden = true;
      heightGrip.hidden = true;
      document.body.classList.remove('focus-open','chat-open');
      card.classList.remove('focus-video');
      grid.scrollTop = 0;
      onFocusChange(card,false);
      window.scrollTo({top:scroll,behavior:'instant'});
      (button.isConnected && button.matches('button') ? button : expand)?.focus({preventScroll:true});
    }
    function show(item,button,review) {
      if (current?.id === item.id && current.savedAt === item.savedAt && !review) {
        if (focused && panel.hidden) {
          setPanel(true);
          if (!focused.theatre) grid.scrollTop = 0;
        }
        return;
      }
      if (current || review) resetTools();
      current = item;
      if (review) review.append(host);
      else {
        if (!focused?.card.contains(button)) focus(button);
        setPanel(true);
        if (!focused.theatre) grid.scrollTop = 0;
        panel.querySelector('strong').textContent = item.title;
        const image = panel.querySelector('img');
        image.hidden = false;
        thumbnail = MVSWatchThumbnail.attach(image,item.videoUrl);
      }
      tools.bind(item);
      void refresh();
    }
    function dismiss() {
      if (focused?.theatre && panel.hidden) return exitTheatre(focused.card);
      if (!focused || panel.hidden) return close();
      setPanel(false);
      const media = focused.card.querySelector('.video-media');
      media.tabIndex = -1;
      media.focus({preventScroll:true});
    }
    panel.querySelector('.chat-close').onclick = dismiss;
    panel.addEventListener('keydown',event=>{
      if (!focused?.theatre || event.key !== 'Escape' || event.isComposing || event.defaultPrevented ||
          document.querySelector('dialog[open],:popover-open')) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    },true);
    panel.querySelector('.jump-summary').onclick = ()=>{
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const top = focused.theatre ? focused.card.querySelector('.video-media').offsetHeight : 0;
      if (focused.theatre) dismiss();
      grid.scrollTo({top,behavior:reduced ? 'instant' : 'smooth'});
    };
    document.addEventListener('keydown',event=>{
      if (!focused || event.key!=='Escape' || event.isComposing || event.defaultPrevented ||
          document.querySelector('dialog[open],:popover-open') || document.fullscreenElement) return;
      event.preventDefault();
      dismiss();
    });
    chrome.runtime.onMessage.addListener(msg=>{
      if (msg.type==='summary-notes-changed' && current?.id===msg.id && (!msg.editor || msg.editor!==tools.draft?.editor)) void refresh();
    });
    window.addEventListener('focus',()=>{ if (current) void refresh(); });
    return {chat:tools.chat,close,expand,theatre,exitTheatre,
      toggle(item,button) {
        const chat = button.classList.contains('open-chat');
        const section = host.querySelector(chat ? '#video-chat' : '#drawer');
        if (!panel.hidden && focused?.card.contains(button) && !section.hidden) return dismiss();
        if (chat) return tools.chat.open(item,button);
        show(item,button);
        tools.expand(true);
      },
      review(item,container,player) { show(item,null,container); reviewPlayer = player; },
      sync(rows) {
        if (!current) return;
        const item = rows.find(r=>r.id===current.id && r.savedAt===current.savedAt);
        if (!item) return close();
        current = item;
        tools.bind(item);
      }
    };
  }
  globalThis.MVSSummaryTools = {create,library};
})();

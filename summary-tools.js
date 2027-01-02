// Shared video tools for the native sidebar, Summaries and Review.
(() => {
  const {send,errors} = MVSSummaryClient;
  const noteLocation = globalThis.Watchlater ? 'Syncs with your library' : 'Only in this browser';
  const {prepare,wordAt} = MVSSummaryTranscript;
  function showTranscript(container,row,{content,cues,error}) {
    if (error || !content) {
      container.textContent = error ? errors[error] || errors.storage : 'No transcript saved for this video.';
      return [];
    }
    const {intro,lines} = prepare(content,cues);
    const fragment = document.createDocumentFragment();
    if (intro) {
      const p = document.createElement('p');
      p.textContent = intro;
      fragment.append(p);
    }
    let group, paragraph;
    function phrase(cue,text,newParagraph) {
      if (newParagraph) {
        if (!group || group.childElementCount === 12) {
          group = document.createElement('div');
          fragment.append(group);
        }
        paragraph = document.createElement('p');
        group.append(paragraph);
      } else if (cue.space) paragraph.append(' ');
      const link = document.createElement('a');
      link.href = row.videoUrl+'&t='+cue.seconds+'s';
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = text;
      paragraph.append(link);
      return link;
    }
    for (const cue of lines) {
      cue.element = phrase(cue,cue.text.slice(0,cue.split).trimEnd(),cue.paragraph);
      if (cue.split) cue.tail = phrase(cue,cue.text.slice(cue.split),true);
    }
    container.replaceChildren(fragment);
    return lines;
  }

  // Read only the matching player while a timed transcript is on screen.
  function followTranscript(container,resume,readTime) {
    let cues = [], active, spoken, visible, timer, request = 0, scrollTop = 0, lineTop, paused = false;
    function mark(link,on) {
      if (!link) return;
      const paragraph = link.parentElement;
      paragraph.classList.toggle('speaking',on);
      paragraph.parentElement.classList.toggle('speaking',on);
      if (on) link.setAttribute('aria-current','time');
      else {
        link.removeAttribute('aria-current');
        if (link.childElementCount) link.textContent = link.textContent;
      }
    }
    function paint(seconds) {
      // Find the last cue at or before the playhead, even after a reverse seek.
      let low = 0, high = cues.length;
      while (low < high) {
        const mid = Math.floor((low+high)/2);
        if (cues[mid].seconds <= seconds) low = mid+1;
        else high = mid;
      }
      const cue = cues[low-1];
      const end = cue && wordAt(cue,cues[low],seconds);
      const tail = cue?.tail && end > cue.split;
      const link = tail ? cue.tail : cue?.element;
      const offset = tail ? end-cue.split : end;
      container.classList.toggle('before-first',!link && Number.isFinite(seconds));
      if (active === link && spoken === offset) return;
      if (active !== link) {
        mark(active,false);
        active = link;
        mark(active,true);
        resume.hidden = !paused || !active;
      }
      spoken = offset;
      if (!active) return;
      // Only the current phrase needs two runs, even on a two-hour video.
      const text = active.textContent;
      if (offset < text.length) {
        const rest = document.createElement('span');
        rest.textContent = text.slice(offset);
        active.replaceChildren(text.slice(0,offset),rest);
      } else if (active.childElementCount) active.textContent = text;
      if (!paused) reveal();
    }
    function reveal() {
      if (!active) return;
      const box = container.getBoundingClientRect();
      let line = active.getBoundingClientRect();
      // A single imported cue can be taller than the entire transcript.
      if (line.height > box.height) {
        const range = document.createRange();
        range.selectNodeContents(active.firstChild);
        line = Array.from(range.getClientRects()).at(-1) || line;
      }
      lineTop = active.getBoundingClientRect().top-box.top;
      if (line.top >= box.top && line.bottom <= box.bottom) return;
      // Keep the outer panel and the video in place.
      const before = container.scrollTop;
      container.scrollTop += line.top-box.top - Math.min(box.height*.3,Math.max(0,box.height-line.height));
      scrollTop = container.scrollTop;
      lineTop -= scrollTop-before;
    }
    container.onscroll = ()=>{
      if (!cues.length || paused || container.scrollTop === scrollTop) return;
      // Scroll anchoring can adjust the offset as a distant group is measured
      // without moving the highlighted caption on screen.
      if (active && Math.abs(active.getBoundingClientRect().top-container.getBoundingClientRect().top-lineTop) < 1) return;
      paused = true;
      resume.hidden = !active;
    };
    function rejoin() {
      paused = false;
      resume.hidden = true;
    }
    resume.onclick = ()=>{
      rejoin();
      container.focus({preventScroll:true});
      reveal();
    };
    function sync() {
      clearTimeout(timer);
      const ticket = ++request;
      if (!visible || document.hidden || !cues.length) return;
      async function tick() {
        const clock = await readTime(true);
        if (ticket !== request) return;
        const seconds = Number.isFinite(clock?.seconds) ? clock.seconds : undefined;
        const rate = Number.isFinite(clock?.rate) && clock.rate > 0 ? clock.rate : 0;
        paint(seconds);
        // Use fractional playhead samples, interpolating only until the next
        // poll. Paused players and unavailable videos need no animation.
        if (!rate || seconds === undefined) {
          timer = setTimeout(tick,400);
          return;
        }
        const sampled = performance.now();
        function advance() {
          const elapsed = performance.now()-sampled;
          if (elapsed >= 390) return void tick();
          paint(seconds+elapsed*rate/1000);
          timer = setTimeout(advance,80);
        }
        timer = setTimeout(advance,80);
      }
      void tick();
    }
    new IntersectionObserver(([entry])=>{
      visible = entry.isIntersecting;
      sync();
    }).observe(container);
    document.addEventListener('visibilitychange',sync);
    function set(next = []) {
      cues = next;
      active = spoken = undefined;
      rejoin();
      container.classList.remove('before-first');
      container.scrollTop = scrollTop = 0;
      sync();
    }
    return {set,rejoin};
  }
  function create({refresh,beforeOpen,watch,collapsed,onToggle,onPadToggle,readTime}) {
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
        <div class="note-editor">
          <textarea id="notes" readonly dir="auto" spellcheck="false" autocomplete="off" maxlength="50000" aria-label="Notes for this video" aria-describedby="pad-hint" placeholder="Jot something down…"></textarea>
          <div class="note-times" dir="auto"></div>
        </div>
        <div class="pad-actions">
          <span id="pad-hint" role="status">${noteLocation}</span>
          <button id="reload" class="minor" hidden>Reload notes</button>
          <button id="save" class="minor" hidden>Retry save</button>
          <button id="insert-time" class="minor">
            <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M10 5.5V10l3 1.5"/></svg>
            Timestamp
          </button>
          <button id="copy" class="minor" disabled>Copy</button>
        </div>
      </div>
    </div>
  </section>
  <div class="transcript-heading">
    <button id="transcript-toggle" aria-expanded="false" aria-controls="transcript" hidden>
      Transcript
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m5 8 5 5 5-5"/></svg>
    </button>
    <button class="minor" id="follow-playback" aria-controls="transcript" hidden>Follow playback</button>
  </div>
  <section id="transcript" aria-label="Saved transcript" tabindex="0" hidden></section>
`;
    const $ = selector => host.querySelector(selector);
    const notes = $('#notes'), toggle = $('#toggle'), pad = $('#pad');
    const drafts = new Map();
    let row, draft, pendingTime;
    const layout = sizing(host);
    // Keep native selection, IME, undo and copying in the textarea. Only the
    // timestamp links in the matching text layer take pointer events.
    const times = $('.note-times'), clock = $('#insert-time');
    const mac = navigator.platform.startsWith('Mac');
    clock.title = 'Insert playback time ('+(mac ? '⌘Enter' : 'Ctrl+Enter')+')';
    clock.setAttribute('aria-keyshortcuts',mac ? 'Meta+Enter' : 'Control+Enter');
    function syncScroll() {
      times.scrollTop = notes.scrollTop;
      times.scrollLeft = notes.scrollLeft;
    }
    notes.onscroll = syncScroll;
    // Tabbing through the links can scroll their layer independently.
    times.onscroll = ()=>{
      if (times.matches(':focus-within')) notes.scrollTop = times.scrollTop;
    };
    function linkTimes() {
      const text = notes.value;
      const fragment = document.createDocumentFragment();
      let start = 0;
      function spacer(value) {
        const span = document.createElement('span');
        span.setAttribute('aria-hidden','true');
        span.textContent = value;
        fragment.append(span);
      }
      for (const {label,index,seconds} of MVSLunaPoints.noteTimes(text)) {
        const link = document.createElement('a');
        link.href = draft.pageUrl+'&t='+seconds+'s';
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.textContent = label;
        link.title = 'Jump to '+label;
        link.onclick = event=>{
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (watch?.(row,link,seconds)) event.preventDefault();
          notes.focus({preventScroll:true});
          notes.setSelectionRange(index+label.length,index+label.length);
        };
        if (start < index) spacer(text.slice(start,index));
        fragment.append(link);
        start = index+label.length;
      }
      if (start) spacer(text.slice(start)+'\u200b');
      times.replaceChildren(fragment);
      syncScroll();
    }
    // Keep the preview out of the native edit history, clipboard and autosave.
    const ghost = document.createElement('span');
    ghost.className = 'note-suggestion';
    ghost.setAttribute('role','status');
    const tab = document.createElement('kbd');
    tab.textContent = 'Tab';
    tab.ariaLabel = 'Press Tab to accept';
    let offer, lookback, noteMode;
    function dismissSuggestion() {
      if (!offer) return false;
      const {text,hint} = offer;
      offer = null;
      ghost.remove();
      notes.style.removeProperty('--suggestion-space');
      if (hint && draft && !draft.error) $('#pad-hint').textContent = noteLocation;
      return Boolean(text || hint);
    }
    function atEnd() {
      return document.activeElement === notes && notes.selectionStart === notes.value.length && !notes.readOnly;
    }
    async function suggest(seconds) {
      // Don't cover text to the right of a timestamp inserted mid-note.
      if (lookback === 0 || !atEnd() || !row || draft.temporary || (row.error === 'no_captions' && !row.summary)) return;
      const ai = noteMode === 'ai';
      const request = offer = {};
      function showHint(message) {
        request.hint = message;
        if (!draft.error) $('#pad-hint').textContent = message;
      }
      if (ai) showHint('Finding the main point…');
      const {suggestion,error} = await send('note-suggestion',{pageUrl:row.videoUrl,job:row.job,seconds,lookback,mode:noteMode});
      if (request !== offer) return;
      if (ai && !suggestion && atEnd()) {
        if (!error) return showHint('No clear point in nearby captions.');
        return showHint(({helper:'Luna helper unavailable.',missing_key:'Check your OpenAI key.',
          access:'Luna access unavailable.',limit:'OpenAI usage limit reached.'})[error] || 'AI suggestion unavailable.');
      }
      if (!suggestion || !atEnd() || notes.value.length+suggestion.length > notes.maxLength) {
        dismissSuggestion();
        return;
      }
      request.text = suggestion;
      if (ai) showHint('AI main point');
      ghost.replaceChildren(suggestion,' ',tab);
      times.append(ghost);
      // At the bottom of a long draft, leave enough room for wrapped ghost text.
      const extra = times.scrollHeight-notes.scrollHeight;
      if (extra > 0) {
        notes.style.setProperty('--suggestion-space',extra+'px');
        notes.scrollTop = notes.scrollHeight;
        syncScroll();
      }
    }
    function insertText(text) {
      // Chrome's native edit keeps the insertion in the same undo history as typing.
      if (!document.execCommand('insertText',false,text)) {
        notes.setRangeText(text,notes.selectionStart,notes.selectionEnd,'end');
        notes.oninput();
      }
    }
    // The playhead and saved notes can arrive in either order on a first peek.
    function insertTime() {
      if (!draft || pendingTime?.seconds === undefined) return;
      const {seconds,append,edited} = pendingTime;
      pendingTime = null;
      if (!Number.isSafeInteger(seconds) || seconds < 0) {
        $('#pad-hint').textContent = 'Start this video to insert a timestamp.';
        return;
      }
      const start = append ? notes.value.length : notes.selectionStart;
      const end = append ? start : notes.selectionEnd;
      const before = notes.value[start-1], after = notes.value[end];
      const prefix = !before || before === '\n' ? '' : append ? '\n' : /\s/.test(before) ? '' : ' ';
      const text = prefix+MVSLunaPoints.timestamp(seconds)+(after && /\s/.test(after) ? '' : ' ');
      if (notes.value.length + text.length - (end-start) > notes.maxLength) {
        $('#pad-hint').textContent = 'Not enough space for a timestamp.';
        return;
      }
      if (document.activeElement !== notes) return;
      notes.setSelectionRange(start,end);
      insertText(text);
      if (!edited) void suggest(seconds);
    }
    async function timestamp(append = false) {
      dismissSuggestion();
      const request = pendingTime = {append};
      expand(true);
      const seconds = await readTime();
      if (pendingTime !== request) return;
      request.seconds = seconds ?? null;
      insertTime();
    }
    clock.onclick = ()=>timestamp();
    notes.onblur = ()=>{ pendingTime = null; dismissSuggestion(); };
    notes.onpointerdown = notes.oncompositionstart = ()=>{ dismissSuggestion(); };
    notes.addEventListener('selectionchange',()=>{ if (offer && !atEnd()) dismissSuggestion(); });
    notes.onkeydown = event=>{
      // Let input clear ordinary typing alongside the existing link update,
      // avoiding a second layout before the browser inserts the character.
      if (offer && !event.isComposing && (event.key === 'Tab' || event.key === 'Escape')) {
        const text = offer.text;
        if (event.key === 'Escape' && dismissSuggestion()) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (text && event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && atEnd()) {
          event.preventDefault();
          insertText(text);
          return;
        }
      }
      if (MVSSummaryShortcut(event) !== 'timestamp') return;
      event.preventDefault();
      if (!event.repeat) void timestamp();
    };
    const chat = MVSSummaryChat.create({toggle:$('#chat-toggle'),beforeOpen,watch,onChange:()=>{ layout(); onToggle?.(); },collapsed});
    const transcript = $('#transcript'), transcriptToggle = $('#transcript-toggle');
    const follow = followTranscript(transcript,$('#follow-playback'),readTime);
    let enabled = false, readId = 0;
    async function readTranscript() {
      const ticket = ++readId;
      follow.set();
      transcript.textContent = 'Loading saved transcript…';
      const result = await send('transcript',{pageUrl:row.videoUrl,job:row.job});
      if (ticket === readId) follow.set(showTranscript(transcript,row,result));
    }
    function setTranscript(open) {
      transcript.hidden = !open;
      transcriptToggle.setAttribute('aria-expanded',String(open));
      if (open) void readTranscript();
      else {
        readId++;
        follow.set();
        transcript.replaceChildren();
      }
      layout();
    }
    function useTranscript(value) {
      enabled = value === true;
      transcriptToggle.hidden = !enabled || !row || toggle.disabled;
      if (transcriptToggle.hidden && !transcript.hidden) {
        setTranscript(false);
        collapsed?.();
      } else layout();
    }
    function padOnly(only) {
      if (toggle.disabled === only) return;
      toggle.disabled = only;
      if (only) expand(true,false);
      useTranscript(enabled);
    }
    chrome.storage.local.get(['summariesShowTranscript','summariesNoteLookback','summariesNoteMode']).then(prefs=>{
      lookback = prefs.summariesNoteLookback;
      noteMode = prefs.summariesNoteMode;
      useTranscript(prefs.summariesShowTranscript);
    });
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area !== 'local') return;
      if (changes.summariesShowTranscript) useTranscript(changes.summariesShowTranscript.newValue);
      if (changes.summariesNoteLookback || changes.summariesNoteMode) {
        if (changes.summariesNoteLookback) lookback = changes.summariesNoteLookback.newValue;
        if (changes.summariesNoteMode) noteMode = changes.summariesNoteMode.newValue;
        dismissSuggestion();
      }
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
      if (!getSelection().isCollapsed) {
        event.preventDefault();
        return;
      }
      follow.rejoin();
      const seconds = parseInt(new URL(link.href).searchParams.get('t'),10);
      if (watch?.(row,link,seconds)) event.preventDefault();
    };
    function expand(open,focus = true) {
      if (!open) { pendingTime = null; dismissSuggestion(); }
      toggle.setAttribute('aria-expanded', String(open));
      $('#drawer').inert = $('#drawer').hidden = !open;
      onToggle?.();
      layout();
      if (open && focus) notes.focus({preventScroll:true});
    }
    function collapse() {
      expand(false);
      toggle.focus({preventScroll:true});
      collapsed?.();
    }
    toggle.onclick = () => {
      const open = $('#drawer').hidden;
      onPadToggle?.(open);
      if (open) expand(true);
      else collapse();
    };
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
        : error ? 'Couldn’t save in this browser.' : offer?.hint || noteLocation;
      $('#copy').textContent = 'Copy';
      $('#copy').disabled = !text;
      $('#reload').hidden = temporary ? !row || (!draft.hasNotes && !!text) : !conflict;
      $('#reload').textContent = temporary ? 'Use saved pad' : 'Reload notes';
      $('#save').hidden = temporary ? !row || draft.hasNotes || !text : !error || conflict;
      $('#save').textContent = temporary ? 'Save notes' : 'Retry save';
    }
    function bindPad(item, result) {
      dismissSuggestion();
      const key = item.id + ':' + item.savedAt;
      draft = drafts.get(key) || {key, pageUrl:item.videoUrl, savedAt:item.savedAt,
        editor:crypto.randomUUID(), sequence:0, text:result.text, revision:result.revision};
      notes.value = draft.text;
      linkTimes();
      notes.readOnly = false;
      pad.hidden = false;
      padStatus();
      layout();
      insertTime();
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
      dismissSuggestion();
      if (pendingTime) pendingTime.edited = true;
      if (!draft) return;
      linkTimes();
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
      toggle.disabled = false;
      transcriptToggle.hidden = true;
      setTranscript(false);
      pad.hidden = true;
      notes.value = '';
      times.replaceChildren();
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
      if (changed) dismissSuggestion();
      row = item;
      transcriptToggle.hidden = !enabled || toggle.disabled;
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
    function temporary(pageUrl) {
      draft = {temporary:true,text:'',pageUrl};
      notes.readOnly = false;
      pad.hidden = false;
      padStatus();
      layout();
    }
    function loadError(error) {
      if (draft) return;
      pendingTime = null;
      pad.dataset.error = 'true';
      $('#pad-hint').textContent = errors[error] || errors.storage;
      $('#reload').hidden = false;
    }
    return {chat,expand,bind,reset,temporary,snapshot,update,loadError,timestamp,padOnly,dismissSuggestion,
      get draft() { return draft; },forget:()=>drafts.delete(draft?.key)};
  }

  function grip(host,name,control,change,{direction = -1,vertical = false,save} = {}) {
    const bar = document.createElement('div');
    const coordinate = vertical ? 'clientX' : 'clientY';
    const [back,forward] = vertical ? ['ArrowLeft','ArrowRight'] : ['ArrowUp','ArrowDown'];
    bar.className = 'tool-resize';
    bar.tabIndex = 0;
    bar.setAttribute('role','separator');
    bar.setAttribute('aria-orientation',vertical ? 'vertical' : 'horizontal');
    bar.setAttribute('aria-controls',control);
    bar.ariaLabel = 'Resize ' + name;
    bar.title = 'Drag or use '+(vertical ? '← →' : '↑ ↓')+' to resize · Double-click to reset';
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
      drag = {id:event.pointerId,position:event[coordinate],start:Number(bar.ariaValueNow)};
      host.classList.add('resizing-tools');
      document.addEventListener('keydown',cancel,true);
    };
    bar.onpointermove = event=>{
      if (drag?.id === event.pointerId) change(drag.start + direction*(event[coordinate]-drag.position));
    };
    bar.onpointerup = event=>{
      if (drag?.id === event.pointerId && Number(bar.ariaValueNow) !== drag.start) save?.();
    };
    bar.onlostpointercapture = () => {
      drag = null;
      document.removeEventListener('keydown',cancel,true);
      host.classList.remove('resizing-tools');
    };
    bar.ondblclick = () => { change(undefined); save?.(); };
    bar.onkeydown = event=>{
      const value = Number(bar.ariaValueNow);
      const sizes = {[back]:value-20*direction,[forward]:value+20*direction,Home:0,End:Infinity,Enter:undefined};
      if (!Object.hasOwn(sizes,event.key)) return;
      event.preventDefault();
      change(sizes[event.key]);
      save?.();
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

  function library(getPlayer,feedback,onFocusChange,getItem) {
    const panel = document.querySelector('#video-panel'), host = document.querySelector('#video-tools');
    const grid = document.querySelector('.videos');
    // Update the player alongside the panel width. Observing the grid here
    // would resize the same grid whenever the player height changes.
    const split = MVSSummarySplit.create(document.body,'summariesToolsSplit',feedback,{panel:true,onResize:resizeVideo});
    // The tools can belong to a different card from the pinned player.
    let current, toolCard, focused, thumbnail, reviewPlayer, request = 0;
    let theatreHeight, theatreWidth, peekScratchpad;
    function saveSize(key,value) {
      const write = value === undefined ? chrome.storage.local.remove(key) : chrome.storage.local.set({[key]:value});
      write.catch(()=>feedback.show('Couldn’t remember the theatre size.',true));
    }
    const heightGrip = grip(document.body,'video height',grid.id,value=>{
      if (!focused) return;
      const height = value === undefined ? undefined :
        Math.max(Number(heightGrip.ariaValueMin),Math.min(value,Number(heightGrip.ariaValueMax)));
      if (focused.theatre) theatreHeight = height;
      else focused.height = height;
      resizeVideo();
    },{direction:1,save(){
      if (focused?.theatre) saveSize('summariesTheatreHeight',theatreHeight);
    }});
    heightGrip.classList.add('video-height');
    heightGrip.hidden = true;
    panel.before(heightGrip);
    // The overlay has its own width. Never overwrite it just because the window shrank.
    const widthGrip = grip(document.body,'theatre panel',panel.id,value=>{
      const width = fitWidth(value);
      theatreWidth = value === undefined ? undefined : width;
    },{vertical:true,save:()=>saveSize('summariesTheatreWidth',theatreWidth)});
    widthGrip.classList.add('theatre-width');
    panel.append(widthGrip);
    function fitWidth(value = Math.min(500,Math.max(360,innerWidth*.32))) {
      const limit = Math.min(innerWidth,Math.max(360,Math.round(innerWidth*.8)));
      const width = size(widthGrip,value,320,limit);
      widthGrip.hidden = limit <= 320;
      panel.style.setProperty('--theatre-width',width+'px');
      return width;
    }
    chrome.storage.local.get(['summariesTheatreWidth','summariesTheatreHeight','summariesPeekScratchpad']).then(prefs=>{
      peekScratchpad ??= prefs.summariesPeekScratchpad !== false;
      if (Number.isFinite(prefs.summariesTheatreWidth)) theatreWidth ??= prefs.summariesTheatreWidth;
      if (Number.isFinite(prefs.summariesTheatreHeight)) theatreHeight ??= prefs.summariesTheatreHeight;
      if (panelMode() === 'overlay') fitWidth(theatreWidth);
      if (focused?.theatre) resizeVideo();
    }).catch(()=>{});
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area === 'local' && changes.summariesPeekScratchpad)
        peekScratchpad = changes.summariesPeekScratchpad.newValue !== false;
    });
    function scrollTheatre() {
      const theatre = focused?.theatre;
      if (!theatre) return;
      const height = Math.max(theatre.pin,innerHeight-grid.scrollTop);
      if (height === theatre.height) return;
      theatre.height = height;
      heightGrip.hidden = height > theatre.pin;
      if (heightGrip.hidden) document.querySelector('#play-queue:popover-open')?.hidePopover();
      document.body.style.setProperty('--stage-height',height+'px');
    }
    grid.addEventListener('scroll',scrollTheatre);
    function resizeTheatre(theatre) {
      const min = Math.min(200,Math.floor(innerHeight*.5));
      const max = Math.max(min,Math.min(innerHeight-120,Math.floor(innerHeight*.75)));
      const initial = Math.min(innerHeight*.38,innerWidth*9/16);
      // Keep the same text just beneath the handle while resizing a pinned player.
      const offset = theatre.collapse === undefined ? -1 : grid.scrollTop-theatre.collapse;
      theatre.pin = size(heightGrip,theatreHeight ?? initial,min,max);
      theatre.collapse = innerHeight-theatre.pin;
      grid.style.setProperty('--pinned-height',theatre.pin+'px');
      if (offset>=0) grid.scrollTop = theatre.collapse+offset;
      theatre.height = undefined;
      scrollTheatre();
    }
    function resizeVideo() {
      if (!focused) return;
      if (focused.theatre) return resizeTheatre(focused.theatre);
      const stacked = panelMode() === 'split' && innerWidth <= 740;
      const initial = Math.max(200,Math.round(Math.min(grid.clientWidth*9/16,innerHeight*(stacked ? .31 : .68))));
      // Leave a strip of the feed available below a pinned player.
      const limit = stacked ? initial : Math.max(initial,innerHeight-80);
      const height = size(heightGrip,focused.height ?? initial,200,limit);
      heightGrip.hidden = limit === 200;
      document.body.style.setProperty('--stage-height',height+'px');
      document.body.style.setProperty('--stage-limit',limit+'px');
    }
    // A visible vertical divider already calls resizeVideo through split.refresh.
    window.addEventListener('resize',()=>{
      if (panelMode() === 'overlay') fitWidth(theatreWidth);
      if (panelMode() !== 'split' || innerWidth <= 740) resizeVideo();
    });
    function syncButtons(group = toolCard?.querySelector('.note-actions')) {
      if (!group) return;
      const visible = !panel.hidden && group.dataset.video === toolCard?.dataset.video;
      group.querySelector('.open-chat').ariaExpanded = String(visible && !host.querySelector('#video-chat').hidden);
      group.querySelector('.open-scratchpad').ariaExpanded = String(visible && !host.querySelector('#drawer').hidden);
    }
    // A failed retry can leave a previous summary available for Chat.
    const needsScratchpad = item => item?.error === 'no_captions' && !item.summary;
    const isPeek = ()=>panelMode() === 'overlay' && !panel.classList.contains('from-summary');
    const player = row=>reviewPlayer || getPlayer(row.id);
    const tools = create({refresh,onToggle:syncButtons,
      readTime:precise=>player(current)?.readTime(precise),
      watch:(row,link,seconds)=>player(row)?.seek(link,seconds),beforeOpen:show,onPadToggle(open) {
      // Only peeks with the usual layout share a Scratchpad preference.
      if (!isPeek() || needsScratchpad(current)) return;
      peekScratchpad = open;
      chrome.storage.local.set({summariesPeekScratchpad:open}).catch(()=>
        feedback.show('Couldn’t remember the Scratchpad setting.',true));
    },collapsed() {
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
      if (focused) releaseFocus();
      focused = {card,button,scroll,height:focused?.height};
      card.classList.add('focus-video');
      card.querySelector('.video-media').append(edge);
      MVSSummaryPlayer.select(card);
      document.body.classList.add('focus-open');
      onFocusChange(card,true);
      grid.scrollTop = 0;
    }
    function labelExpand(expanded) {
      const expand = focused.card.querySelector('.expand-video');
      if (expand) {
        const label = expanded ? 'Back to summaries' : 'Expand video';
        expand.ariaPressed = String(expanded);
        expand.ariaLabel = label;
        expand.title = label+' (E)';
      }
      return expand;
    }
    function panelMode() {
      if (panel.hidden) return null;
      return panel.classList.contains('overlay') ? 'overlay' : 'split';
    }
    function setPanel(mode) {
      cancelPeek();
      clearTimeout(hideTimer);
      const splitOpen = mode === 'split', overlay = mode === 'overlay';
      // The split changes the height of thumbnails and wrapped text above the
      // selected card. Keep its controls in the same place in the feed.
      const anchor = (panelMode() === 'split') !== splitOpen && toolCard !== focused.card &&
        toolCard?.querySelector('.note-actions');
      const offset = ()=>anchor.getBoundingClientRect().top-grid.getBoundingClientRect().top;
      const before = anchor && offset();
      const visible = anchor && before >= 0 && before < grid.clientHeight;
      // Keep overlay styling through its slide-out transition.
      if (mode) panel.classList.toggle('overlay',overlay);
      panel.hidden = !mode;
      tools.padOnly(isPeek() && needsScratchpad(current));
      syncButtons();
      edge.hidden = splitOpen;
      edge.ariaExpanded = String(overlay);
      MVSSummaryPlayer.syncMode(focused.card);
      if (overlay) {
        widthGrip.ariaLabel = focused.theatre ? 'Resize theatre panel' : 'Resize video tools';
        fitWidth(theatreWidth);
        return;
      }
      overPanel = false;
      if (!mode && panel.contains(document.activeElement)) document.activeElement.blur();
      document.body.classList.toggle('chat-open',splitOpen);
      if (splitOpen && innerWidth > 740) split.refresh();
      else resizeVideo();
      if (visible) grid.scrollTop += offset()-Math.min(before,grid.clientHeight-anchor.offsetHeight);
      labelExpand(!splitOpen && !focused.theatre);
    }
    // The edge sits above the iframe, where pointer events can reach the page.
    const edge = document.createElement('button');
    edge.className = 'tools-edge';
    edge.ariaLabel = 'Show video tools';
    edge.setAttribute('aria-controls',panel.id);
    let peekTimer, hideTimer, overPanel = false;
    function peek() {
      if (!focused || panelMode() === 'split') return;
      const item = getItem(focused.card.dataset.video);
      if (!item || document.fullscreenElement || document.querySelector('dialog[open],:popover-open')) return;
      show(item,edge);
      // A hover should never move keyboard focus or interrupt playback.
      if (needsScratchpad(item)) return;
      // A card can explicitly open notes even when peeks normally hide them.
      if (peekScratchpad === false) tools.expand(false);
      if (!host.querySelector('[aria-expanded=true]')) {
        if (!host.querySelector('#chat-toggle').hidden) tools.chat.open(item,edge,undefined,false);
        if (peekScratchpad !== false) tools.expand(true,false);
      }
    }
    function hidePeek() {
      if (panelMode() !== 'overlay') return;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(()=>{
        if (panelMode() !== 'overlay' || overPanel || document.querySelector('.resizing-tools') ||
            isPeek() && panel.querySelector('textarea:focus') ||
            document.querySelector('dialog[open],:popover-open')) return;
        setPanel(null);
      },180);
    }
    // The iframe can receive the next move without the page seeing pointerleave.
    // Start watching at the edge, even if the panel opens without animation.
    function watchPlayer() {
      if (!globalThis.Watchlater?.playerOrigin) focused?.card.querySelector('.video-media iframe')?.contentWindow?.postMessage(
        {type:'summary-panel-enter'},'https://www.youtube.com');
    }
    function cancelPeek() {
      clearTimeout(peekTimer);
      peekTimer = null;
    }
    edge.onpointermove = event=>{
      if (peekTimer || event.pointerType !== 'mouse' || event.buttons) return;
      watchPlayer();
      peekTimer = setTimeout(peek,180);
    };
    edge.onpointerleave = ()=>{
      cancelPeek();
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
      if (panelMode() !== 'overlay') return;
      overPanel = true;
      watchPlayer();
    });
    panel.addEventListener('pointerleave',leavePanel);
    panel.addEventListener('focusout',hidePeek);
    // Releasing the resize grip can move the pointer straight into another
    // document. Use the parent frame boundary even before its player loads.
    grid.addEventListener('pointerover',event=>{
      if (!overPanel || event.buttons || event.pointerType !== 'mouse') return;
      if (event.target === focused?.card.querySelector('.video-media iframe')) leavePanel();
    });
    widthGrip.addEventListener('lostpointercapture',event=>{
      if (event.pointerType !== 'mouse' || panelMode() !== 'overlay') return;
      if (panel.matches(':hover')) watchPlayer();
      else leavePanel();
    });
    window.addEventListener('message',event=>{
      if (!focused || event.origin !== (globalThis.Watchlater?.playerOrigin || 'https://www.youtube.com') ||
          event.data?.type !== 'summary-player-enter') return;
      if (focused.card.querySelector('.video-media iframe')?.contentWindow !== event.source) return;
      cancelPeek();
      leavePanel();
    });
    function clearTheatre() {
      if (!focused.theatre) return;
      const {button} = focused.theatre;
      button.ariaPressed = 'false';
      button.title = 'Theatre mode (T)';
      focused.theatre = null;
      grid.style.removeProperty('--pinned-height');
      document.body.classList.remove('theatre-open');
    }
    function exitTheatre(card) {
      if (!focused?.theatre || focused.card !== card) return;
      const {fromGrid,toolsOpen,scroll} = focused.theatre;
      if (fromGrid) return returnToGrid();
      clearTheatre();
      setPanel(toolsOpen && toolCard ? 'split' : null);
      grid.scrollTop = scroll;
    }
    function theatre(button) {
      const card = button.closest('.video');
      if (focused?.theatre && focused.card === card) return exitTheatre(card);
      const fromGrid = !focused || focused.card !== card;
      if (fromGrid) expand(card.querySelector('.expand-video'));
      focused.theatre = {button,fromGrid,toolsOpen:panelMode() === 'split',scroll:grid.scrollTop};
      button.ariaPressed = 'true';
      button.title = 'Exit theatre mode (T)';
      document.body.classList.add('theatre-open');
      grid.scrollTop = 0;
      setPanel(null);
      const media = card.querySelector('.video-media');
      if (!media.contains(document.activeElement)) media.focus({preventScroll:true});
    }
    function expand(button,{toggle=true} = {}) {
      if (toggle && focused?.card.contains(button) && panelMode() !== 'split' && !focused.theatre) return returnToGrid();
      if (focused && !focused.card.contains(button)) resetTools();
      focus(button);
      setPanel(null);
    }
    function resetTools() {
      request++;
      reviewPlayer = null;
      current = null;
      const previous = toolCard;
      toolCard = null;
      if (previous) syncButtons(previous.querySelector('.note-actions'));
      thumbnail?.destroy();
      thumbnail = null;
      tools.reset();
      if (!panel.contains(host)) panel.append(host);
    }
    function removeCard(card) {
      if (card !== toolCard) return;
      if (!panel.hidden) setPanel(null);
      resetTools();
    }
    function releaseFocus() {
      clearTheatre();
      cancelPeek();
      clearTimeout(hideTimer);
      overPanel = false;
      edge.remove();
      focused.card.classList.remove('focus-video');
      MVSSummaryPlayer.syncMode(focused.card);
      return labelExpand(false);
    }
    function returnToGrid() {
      const card = focused?.card;
      close();
      if (card) MVSSummaryPlayer.floatOnReturn(card);
    }
    function close() {
      resetTools();
      if (!focused) return;
      const {card,button,scroll} = focused;
      const expand = releaseFocus();
      focused = null;
      panel.hidden = true;
      heightGrip.hidden = true;
      document.body.classList.remove('focus-open','chat-open');
      grid.scrollTop = 0;
      onFocusChange(card,false);
      window.scrollTo({top:scroll,behavior:'instant'});
      (button.isConnected && button.matches('button') ? button : expand)?.focus({preventScroll:true});
    }
    function show(item,button,review) {
      // Switching tools inside the panel keeps the layout chosen by its opener.
      const fromCard = grid.contains(button) && button !== edge;
      if (grid.contains(button)) panel.classList.toggle('from-summary',fromCard);
      const mode = button === edge || focused?.theatre ? 'overlay' : 'split';
      if (current?.id === item.id && current.savedAt === item.savedAt && !review) {
        if (focused && (panel.hidden || fromCard && panelMode() !== mode)) setPanel(mode);
        else tools.padOnly(isPeek() && needsScratchpad(item));
        return;
      }
      if (current || review) resetTools();
      current = item;
      if (review) review.append(host);
      else {
        if (!focused) focus(button);
        toolCard = button.closest('.video');
        setPanel(mode);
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
      if (!focused || panel.hidden) return returnToGrid();
      setPanel(null);
      const media = focused.card.querySelector('.video-media');
      media.tabIndex = -1;
      media.focus({preventScroll:true});
    }
    panel.querySelector('.chat-close').onclick = dismiss;
    panel.addEventListener('keydown',event=>{
      if (panelMode() !== 'overlay' || event.key !== 'Escape' || event.isComposing || event.defaultPrevented ||
          document.querySelector('dialog[open],:popover-open')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!tools.dismissSuggestion()) dismiss();
    },true);
    panel.querySelector('.jump-summary').onclick = ()=>{
      const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
      const top = focused.theatre?.collapse ?? 0;
      if (panelMode() === 'overlay') dismiss();
      if (toolCard !== focused.card) toolCard.scrollIntoView({block:'start',behavior});
      else grid.scrollTo({top,behavior});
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
    function openNotes(item,button) {
      show(item,button);
      tools.expand(true);
    }
    function timestamp(card) {
      if (card) {
        const item = getItem(card.dataset.video);
        if (!item) return;
        if (focused?.card === card && panelMode() !== 'split') show(item,edge);
        else show(item,card.querySelector('.open-scratchpad'));
      }
      if (current) void tools.timestamp(true);
    }
    return {chat:tools.chat,close,expand,theatre,exitTheatre,removeCard,openNotes,syncButtons,timestamp,
      toggle(item,button) {
        const chat = button.classList.contains('open-chat');
        const section = host.querySelector(chat ? '#video-chat' : '#drawer');
        const peeking = !focused?.theatre && panelMode() === 'overlay';
        if (!panel.hidden && !peeking && toolCard?.contains(button) && !section.hidden) return dismiss();
        if (chat) return tools.chat.open(item,button);
        openNotes(item,button);
      },
      review(item,container,player) { show(item,null,container); reviewPlayer = player; },
      sync(rows) {
        if (!current) return;
        const item = rows.find(r=>r.id===current.id && r.savedAt===current.savedAt);
        if (!item) return focused && toolCard !== focused.card ? removeCard(toolCard) : close();
        current = item;
        tools.bind(item);
        tools.padOnly(isPeek() && needsScratchpad(item));
      }
    };
  }
  globalThis.MVSSummaryTools = {create,library};
})();

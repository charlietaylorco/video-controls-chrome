// Shared video tools for the native sidebar, Summaries and Review.
(() => {
  const {send,errors} = MVSSummaryClient;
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
`;
    const $ = selector => host.querySelector(selector);
    const notes = $('#notes'), toggle = $('#toggle'), pad = $('#pad');
    const drafts = new Map();
    let row, draft;
    const layout = sizing(host);
    const chat = MVSSummaryChat.create({toggle:$('#chat-toggle'),beforeOpen,watch,onChange:layout,collapsed});
    function expand(open) {
      toggle.setAttribute('aria-expanded', String(open));
      $('#drawer').inert = $('#drawer').hidden = !open;
      layout();
      if (open) notes.focus({preventScroll:true});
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
      row = item;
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

  // In the library the two tools share the full height. In Review and the
  // sidebar, the upper grip changes how much space remains for the summary.
  function sizing(host) {
    const panel = document.querySelector('#video-panel'), review = document.querySelector('#review-body');
    const pad = host.querySelector('#pad'), drawer = host.querySelector('#drawer');
    const toggle = host.querySelector('#chat-toggle');
    const preferences = {};
    let surface, drag;
    function grip(name,control) {
      const bar = document.createElement('div');
      bar.className = 'tool-resize';
      bar.tabIndex = 0;
      bar.setAttribute('role','separator');
      bar.setAttribute('aria-orientation','horizontal');
      bar.setAttribute('aria-controls',control);
      bar.ariaLabel = 'Resize ' + name;
      bar.title = 'Drag or use ↑ ↓ to resize · Double-click to reset';
      const key = control === 'drawer' ? 'notes' : 'total';
      function change(value) {
        preferences[surface][key] = value;
        layout();
      }
      bar.onpointerdown = event=>{
        if (drag || event.button || !event.isPrimary) return;
        event.preventDefault();
        bar.setPointerCapture(event.pointerId);
        drag = {bar,id:event.pointerId,y:event.clientY,start:Number(bar.ariaValueNow)};
        host.classList.add('resizing-tools');
      };
      bar.onpointermove = event=>{
        if (drag?.bar === bar && drag.id === event.pointerId) change(drag.start+drag.y-event.clientY);
      };
      bar.onlostpointercapture = () => {
        drag = null;
        host.classList.remove('resizing-tools');
      };
      bar.ondblclick = () => change(undefined);
      bar.onkeydown = event=>{
        const value = Number(bar.ariaValueNow);
        const sizes = {ArrowUp:value+20,ArrowDown:value-20,Home:0,End:Infinity,Enter:undefined};
        if (!Object.hasOwn(sizes,event.key)) return;
        event.preventDefault();
        change(sizes[event.key]);
      };
      return bar;
    }
    const top = grip('chat','video-chat'), bottom = grip('Scratchpad','drawer');
    toggle.before(top);
    pad.prepend(bottom);
    function size(bar,value,min,max) {
      min = Math.min(min,max);
      const px = Math.round(Math.max(min,Math.min(max,value)));
      bar.ariaValueMin = String(min);
      bar.ariaValueMax = String(max);
      bar.ariaValueNow = String(px);
      bar.ariaValueText = px+' pixels';
      return px;
    }
    function layout() {
      const chat = host.querySelector('#video-chat');
      const inReview = review?.contains(host), library = panel && !inReview;
      surface = inReview ? 'review' : library ? 'library' : 'sidebar';
      const pref = preferences[surface] ||= {};
      const both = !chat.hidden && !drawer.hidden;
      top.hidden = library || chat.hidden;
      bottom.hidden = drawer.hidden || library && !both;
      const height = inReview ? review.clientHeight-56 : library ? panel.clientHeight-panel.firstElementChild.offsetHeight :
        innerHeight-document.querySelector('#content').offsetTop-72;
      const available = Math.max(0,height-toggle.offsetHeight-pad.querySelector('#toggle').offsetHeight);
      host.classList.toggle('compact-tools',available < 330);
      const total = library ? available : size(top,pref.total ?? Math.round(available*(both ? .9 : .68)),both ? 300 : 185,available);
      const limit = chat.hidden ? available : Math.max(0,total-Math.min(190,Math.round(total*.6)));
      const noteHeight = drawer.hidden ? 0 : library && !both ? available :
        size(bottom,pref.notes ?? Math.min(225,Math.round(available*(both ? .29 : .42))),80,limit);
      drawer.style.height = noteHeight+'px';
      chat.style.height = Math.max(0,total-noteHeight)+'px';
    }
    const observer = new ResizeObserver(layout);
    for (const el of [panel,review,panel?.firstElementChild,document.querySelector('.panel-header'),document.querySelector('#notice')])
      if (el) observer.observe(el);
    window.addEventListener('resize',layout);
    return layout;
  }

  function library(watch,feedback,onExit) {
    const panel = document.querySelector('#video-panel'), host = document.querySelector('#video-tools');
    const grid = document.querySelector('.videos');
    const split = MVSSummarySplit.create(document.body,'summariesToolsSplit',feedback,{panel:true});
    let current, focused, thumbnail, request = 0;
    const tools = create({refresh,watch,beforeOpen:show,collapsed() {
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
    function focus(button,standalone) {
      const card = button.closest('.video');
      const scroll = focused?.scroll ?? window.scrollY;
      if (focused) {
        focused.card.classList.remove('focus-video');
        labelExpand('Expand video');
      }
      focused = {card,button,standalone,scroll};
      card.classList.add('focus-video');
      document.body.classList.add('focus-open');
      grid.scrollTop = 0;
    }
    function labelExpand(label) {
      const expand = focused.card.querySelector('.expand-video');
      if (expand) expand.title = expand.ariaLabel = label;
      return expand;
    }
    function setPanel(open) {
      panel.hidden = !open;
      document.body.classList.toggle('chat-open',open);
      split.refresh();
      labelExpand(open ? 'Expand video' : 'Back to summaries');
    }
    function expand(button) {
      if (focused?.card.contains(button) && panel.hidden) return close();
      if (focused && !focused.card.contains(button)) resetTools();
      focus(button,true);
      setPanel(false);
    }
    function resetTools() {
      request++;
      current = null;
      thumbnail?.destroy();
      thumbnail = null;
      tools.reset();
      if (!panel.contains(host)) panel.append(host);
    }
    function close() {
      resetTools();
      if (!focused) return;
      const {card,button,scroll} = focused;
      const expand = labelExpand('Expand video');
      focused = null;
      panel.hidden = true;
      document.body.classList.remove('focus-open','chat-open');
      card.classList.remove('focus-video');
      grid.scrollTop = 0;
      onExit(card);
      window.scrollTo({top:scroll,behavior:'instant'});
      (button.isConnected && button.matches('button') ? button : expand)?.focus({preventScroll:true});
    }
    function show(item,button,review) {
      if (current?.id === item.id && current.savedAt === item.savedAt && !review) {
        if (focused && panel.hidden) {
          setPanel(true);
          grid.scrollTop = 0;
        }
        return;
      }
      if (current || review) resetTools();
      current = item;
      if (review) review.append(host);
      else {
        if (!focused?.card.contains(button)) focus(button,false);
        setPanel(true);
        grid.scrollTop = 0;
        panel.querySelector('strong').textContent = item.title;
        const image = panel.querySelector('img');
        image.hidden = false;
        thumbnail = MVSWatchThumbnail.attach(image,item.videoUrl);
      }
      tools.bind(item);
      void refresh();
    }
    function dismiss() {
      if (!focused?.standalone || panel.hidden) return close();
      setPanel(false);
      focused.card.querySelector('.expand-video')?.focus({preventScroll:true});
    }
    panel.querySelector('.chat-close').onclick = dismiss;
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
    return {chat:tools.chat,close,expand,
      notes(item,button) { show(item,button); tools.expand(true); },
      review(item,container) { show(item,null,container); },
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

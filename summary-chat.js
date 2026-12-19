// One conversation per save, shared by the library, Review and the side panel.
(() => {
  const {send,errors} = MVSSummaryClient;
  const {add} = MVSSummaryViews;
  const {describe} = MVSSummaryChatPicker;
  const icons = {
    copy:'M9 9h11v12H9z M15 6V3H4v12h2',
    append:'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M17.5 3.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z',
    keep:'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z',
    done:'m5 12 4 4L19 6'
  };
  function icon(button,name,label) {
    button.title = label;
    button.setAttribute('aria-label',label);
    button.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
    return button;
  }
  const modes = {transcript:'Transcript',excerpts:'Transcript excerpts',summary:'Summary only',captions:'Reading captions…'};
  const messages = {...errors,api:'Couldn’t finish the answer. Please try again.',
    effort:'This reasoning level is unavailable. Choose another level and try again.',
    model:'This model is unavailable for your API project. Choose another model and try again.',
    busy:'Another answer is in progress.', stopped:'Stopped.', conflict:'Notes changed. Try adding again.',
    full:'This answer won’t fit in the scratchpad.',invalid:'Check the length of your question or selection.'};

  function create({toggle,beforeOpen,watch}) {
    const pane = document.createElement('aside');
    pane.id = 'video-chat';
    pane.setAttribute('aria-label','Chat with video');
    pane.hidden = true;
    // Static markup only. All video, selection and model text uses text nodes.
    pane.innerHTML = `
      <header class="chat-heading"><strong>Chat with video</strong>
        <button class="minor chat-clear">Clear conversation</button>
        <button class="chat-close" aria-label="Close chat" title="Close chat (Esc)">×</button>
      </header>
      <div class="chat-video"><img alt=""><strong></strong></div>
      <div class="chat-log" role="log" aria-label="Conversation" tabindex="0"></div>
      <div class="chat-status" role="status"></div>
      <button class="chat-fallback" hidden>Ask using summary only</button>
      <form class="chat-form">
        <div class="chat-quote" hidden><span></span><button type="button" aria-label="Remove selection">×</button></div>
        <div class="chat-entry">
          <textarea aria-label="Ask about this video" placeholder="Ask anything…" rows="1" maxlength="2000"></textarea>
          <button type="button" class="chat-picker" aria-haspopup="dialog" aria-expanded="false" aria-controls="chat-options">
            <span class="model-mark" aria-hidden="true"></span>
            <span class="model-name"></span><span class="model-effort"></span>
            <svg class="picker-chevron" width="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
          </button>
          <button class="chat-submit primary" aria-label="Send question" title="Send question">
            <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16V4m-6 6 6-6 6 6"/></svg>
          </button>
          <button class="chat-stop primary" type="button" aria-label="Stop generating" title="Stop generating" hidden>■</button>
        </div>
      </form>
      <div id="chat-options" role="dialog" aria-label="Chat settings" popover>
        <div class="picker-title"><strong>Model</strong><button type="button" class="picker-done">Done</button></div>
        <div class="chat-models" role="radiogroup" aria-label="Chat model"></div>
        <strong>Reasoning effort</strong>
        <div class="chat-efforts" role="radiogroup" aria-label="Reasoning effort"></div>
        <p>More effort can take longer and cost more.</p>
      </div>`;
    if (toggle) toggle.after(pane);
    else document.body.append(pane);
    const $ = selector => pane.querySelector(selector);
    const log = $('.chat-log'), input = $('textarea'), submit = $('.chat-submit'), stop = $('.chat-stop');
    const clear = $('.chat-clear'), fallback = $('.chat-fallback'), status = $('.chat-status');
    const picker = $('.chat-picker'), menu = $('#chat-options');
    const settings = MVSSummaryChatPicker.create(picker,menu,input,status);
    if (toggle) clear.textContent = 'Clear chat';
    const reviewChat = document.createElement('dialog');
    reviewChat.className = 'review-chat';
    reviewChat.setAttribute('aria-label','Chat with video');
    const editor = document.createElement('dialog');
    editor.className = 'chat-editor';
    editor.innerHTML = `<form method="dialog"><h2></h2>
      <textarea class="library-input" maxlength="600" rows="5" required aria-label="Your takeaway"></textarea>
      <p></p><div class="dialog-actions"><button value="cancel" formnovalidate>Cancel</button>
      <button value="save" class="primary"></button></div></form>`;
    document.body.append(reviewChat,editor);
    let row, trigger, thumbnail, quote = '', revision, progress, request = 0, pending, live;
    const ask = (action,fields) => send('chat',{action,pageUrl:row.videoUrl,job:row.job,revision,...fields});
    function controls() {
      const busy = !!(pending || progress);
      if (busy && menu.matches(':popover-open')) menu.hidePopover();
      picker.disabled = input.readOnly = busy;
      submit.hidden = busy;
      submit.disabled = !input.value.trim() || revision === undefined;
      stop.hidden = !busy;
      stop.disabled = !progress?.token;
      clear.disabled = busy;
      $('.chat-quote').hidden = !quote || busy;
      $('.chat-quote span').textContent = quote;
      input.placeholder = busy ? 'Answering…' : quote ? 'Ask about this passage…' : 'Ask anything…';
    }
    function close() {
      if (menu.matches(':popover-open')) menu.hidePopover();
      pane.hidden = true;
      log.replaceChildren();
      clear.hidden = true;
      live = progress = revision = undefined;
      toggle?.setAttribute('aria-expanded','false');
      if (reviewChat.open) {
        reviewChat.close();
        document.body.append(pane);
      }
      if (editor.open) editor.close('cancel');
      thumbnail?.destroy();
      document.body.classList.remove('chat-open');
      request++;
    }
    function dismiss() {
      close();
      (toggle || trigger)?.focus({preventScroll:true});
    }
    $('.chat-close').onclick = dismiss;
    reviewChat.oncancel = event => { event.preventDefault(); dismiss(); };
    pane.onkeydown = event => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        if (menu.matches(':popover-open')) {
          menu.hidePopover();
          picker.focus({preventScroll:true});
        } else dismiss();
      }
    };
    function bind(item) {
      const next = item && MVSLunaInsights.askable(item) ? item : null;
      if (toggle) toggle.hidden = !next;
      if (next?.job !== row?.job || next?.id !== row?.id) {
        close();
        input.value = quote = status.textContent = '';
        log.replaceChildren();
        fallback.hidden = true;
        progress = pending = live = revision = undefined;
      }
      row = next;
    }
    function open(item,button,selection,review = false) {
      bind(item);
      if (!row) return;
      beforeOpen?.();
      trigger = button;
      if (toggle) toggle.setAttribute('aria-expanded','true');
      else {
        if (review) {
          reviewChat.append(pane);
          reviewChat.showModal();
        } else document.body.classList.add('chat-open');
        thumbnail?.destroy();
        $('.chat-video strong').textContent = row.title;
        const img = $('.chat-video img');
        img.hidden = false;
        thumbnail = MVSWatchThumbnail.attach(img,row.videoUrl);
      }
      pane.hidden = false;
      if (selection) {
        quote = selection;
        fallback.hidden = true;
      }
      controls();
      input.focus({preventScroll:true});
      void read();
    }
    if (toggle) toggle.onclick = () => pane.hidden ? open(row,toggle) : dismiss();
    function starters() {
      const box = add(log,'div','','chat-starters');
      add(box,'strong','What would you like to know?');
      const questions = row.insights?.questions?.length ? row.insights.questions : [
        'What’s the strongest argument?', 'What did the speaker leave unexplained?', 'How could I apply this?'
      ];
      for (const text of questions) {
        const button = add(box,'button',text);
        button.onclick = () => {
          input.value = text;
          input.dispatchEvent(new Event('input'));
          input.focus();
        };
      }
    }
    function answerText(body,turn) {
      body.replaceChildren();
      const parts = turn.answer.split(/\[P(\d+)\]/g);
      parts.forEach((part,i) => {
        if (!(i%2)) {
          const lines = part.replace(/\[P\d*$/,'').split(/^(?:\*\*)?(Additional context)(?:\*\*)?:? *$/gm);
          lines.forEach((line,n)=>n%2 ? add(body,'strong',line,'chat-context') : body.append(line));
          return;
        }
        const seconds = turn.citations[part];
        if (!Number.isInteger(seconds)) return;
        const link = add(body,'a',MVSLunaPoints.timestamp(seconds),'chat-time');
        link.href = row.videoUrl + '&t=' + seconds + 's';
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.title = 'Watch from ' + link.textContent;
        link.onclick = event => {
          if (!reviewChat.open && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
              watch?.(row,link,seconds)) {
            event.preventDefault();
            if (innerWidth <= 1100) close();
          }
        };
      });
    }
    function sourceLabel(turn) {
      return [modes[turn.mode],describe(turn.model,turn.effort)].filter(Boolean).join(' · ');
    }
    function render(turn,complete) {
      const block = add(log,'div','','chat-turn');
      const question = add(block,'div','','chat-question');
      if (turn.quote) add(question,'blockquote',turn.quote);
      question.append(turn.question);
      const label = add(block,'div',sourceLabel(turn),'chat-source');
      if (turn.model) label.title = turn.model;
      const body = add(block,'div','','chat-answer');
      answerText(body,turn);
      if (complete) {
        const actions = add(block,'div','','chat-actions');
        const copy = icon(add(actions,'button',''),'copy','Copy answer');
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(turn.plain);
            if (block.isConnected) status.textContent = 'Answer copied.';
          }
          catch { status.textContent = 'Select the answer and copy it manually.'; }
        };
        const append = icon(add(actions,'button',''),'append','Add to Scratchpad');
        append.onclick = async () => {
          append.disabled = true;
          const result = await ask('append',{turnId:turn.id});
          if (!block.isConnected) return;
          append.disabled = !!result.ok;
          if (result.ok) icon(append,'done','Added to Scratchpad');
          else status.textContent = messages[result.error] || errors.storage;
        };
        icon(add(actions,'button',''),'keep','Keep as takeaway').onclick = () => confirmEdit(turn);
      }
      return {body,label,block};
    }
    function confirmEdit(turn) {
      const text = editor.querySelector('textarea'), save = editor.querySelector('[value=save]');
      editor.querySelector('h2').textContent = turn ? 'Keep as takeaway' : 'Clear conversation?';
      editor.querySelector('p').textContent = turn ? turn.plain.length > 600 ?
        'Only the first 600 characters fit. Edit your takeaway before saving.' : 'Edit your takeaway before saving. Up to 600 characters.' :
        'This removes the conversation for this video. Your notes and takeaways will stay.';
      text.hidden = !turn;
      text.disabled = !turn;
      text.value = turn?.plain.slice(0,600) || '';
      save.textContent = turn ? 'Save takeaway' : 'Clear conversation';
      save.className = turn ? 'primary' : 'destructive';
      editor.onsubmit = async event => {
        if (event.submitter !== save) return;
        event.preventDefault();
        if (turn && !text.value.trim()) { text.focus(); return; }
        const job = row.job;
        save.disabled = true;
        const result = await (turn ? ask('keep',{turnId:turn.id,text:text.value}) : ask('clear'));
        save.disabled = false;
        if (row?.job !== job) return;
        if (!result.ok) { editor.querySelector('p').textContent = messages[result.error] || errors.storage; return; }
        editor.close();
        status.textContent = turn ? 'Takeaway saved.' : 'Conversation cleared.';
        if (!turn) void read();
      };
      editor.showModal();
    }
    clear.onclick = () => confirmEdit();
    function update(turn) {
      const bottom = !live || log.scrollHeight-log.scrollTop-log.clientHeight < 50;
      progress = turn;
      if (!live) {
        status.textContent = '';
        log.querySelector('.chat-starters')?.remove();
        live = render(turn,false);
      }
      live.label.textContent = sourceLabel(turn) + (!turn.answer && turn.mode !== 'captions' ? ' · Thinking…' : '');
      answerText(live.body,turn);
      controls();
      if (bottom) log.scrollTop = log.scrollHeight;
    }
    async function read() {
      const ticket = ++request;
      const result = await ask('read');
      if (ticket !== request) return;
      if (result.error) {
        progress = revision = undefined;
        status.textContent = messages[result.error] || errors.storage;
        controls();
        return;
      }
      revision = result.revision;
      clear.hidden = !result.turns.length;
      log.replaceChildren();
      live = progress = null;
      for (const turn of result.turns) render(turn,true);
      if (result.progress) update(result.progress);
      else if (!result.turns.length) starters();
      controls();
      log.scrollTop = log.scrollHeight;
    }
    chrome.runtime.onMessage.addListener(message => {
      if (pane.hidden || message.type !== 'summary-chat-update' || message.id !== row?.id || message.job !== row.job) return;
      if (message.progress) update(message.progress);
      else void read();
    });
    async function submitQuestion(summaryOnly) {
      const question = input.value.trim();
      if (!question || pending || progress || revision === undefined) return;
      const operation = pending = {quote};
      status.textContent = input.value = '';
      fallback.hidden = true;
      controls();
      const result = await ask('send',{question,quote,summaryOnly,...settings});
      if (pending !== operation) return;
      pending = null;
      if (result.ok) {
        if (quote === operation.quote) quote = '';
      } else {
        input.value = question;
        status.textContent = messages[result.error] || errors.storage;
        if (result.error === 'no_captions') {
          const retry = add(status,'button','Retry','minor inline-retry');
          retry.onclick = () => submitQuestion(false);
        }
        fallback.hidden = !result.fallback;
      }
      if (!pane.hidden) await read();
      else controls();
    }
    fallback.onclick = () => submitQuestion(true);
    stop.onclick = () => { if (progress) void ask('stop',{token:progress.token}); };
    $('.chat-quote button').onclick = () => { quote = ''; controls(); input.focus(); };
    $('.chat-form').onsubmit = event => { event.preventDefault(); void submitQuestion(false); };
    input.oninput = () => { fallback.hidden = true; status.textContent = ''; controls(); };
    input.onkeydown = event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void submitQuestion(false);
      }
    };

    // A selection can span bold runs and timestamp links, but never two summaries.
    const sources = new WeakMap();
    const askSelection = add(document.body,'button','Ask about this','ask-selection primary');
    askSelection.hidden = true;
    askSelection.onmousedown = event => event.preventDefault();
    function position() {
      const sel = getSelection();
      askSelection.hidden = true;
      if (!sel.rangeCount || sel.isCollapsed) return;
      const range = sel.getRangeAt(0);
      const parent = range.commonAncestorContainer;
      const summary = (parent.nodeType === 1 ? parent : parent.parentElement)?.closest('.summary-text');
      const item = sources.get(summary);
      if (!item || !MVSLunaInsights.askable(item)) return;
      const fragment = range.cloneContents();
      fragment.querySelectorAll('.moment span').forEach(el => el.remove());
      const text = fragment.textContent.trim();
      if (!text) return;
      const rect = range.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight || !rect.width) return;
      const reviewer = summary.closest('dialog');
      const container = reviewer || document.body;
      if (askSelection.parentNode !== container) container.append(askSelection);
      askSelection.hidden = false;
      askSelection.style.left = Math.max(8,Math.min(innerWidth-askSelection.offsetWidth-8,rect.left))+'px';
      askSelection.style.top = (rect.top > 48 ? rect.top-42 : Math.min(innerHeight-42,rect.bottom+6))+'px';
      askSelection.onclick = () => {
        sel.removeAllRanges();
        askSelection.hidden = true;
        open(item,summary,text.slice(0,4000),!!reviewer);
        if (text.length > 4000) status.textContent = 'Attached the first 4,000 characters.';
      };
    }
    document.addEventListener('selectionchange',position);
    document.addEventListener('scroll',()=>{ if (!askSelection.hidden) position(); },true);
    window.addEventListener('resize',()=>{ askSelection.hidden = true; });
    return {bind,open,close,selection:(element,item)=>sources.set(element,item),
      sync:rows=>{ if (row) bind(rows.find(r=>r.id === row.id)); }};
  }
  globalThis.MVSSummaryChat = {create};
})();

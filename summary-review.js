// One local review pass over a library snapshot. Only Finish can delete.
(() => {
  // Use calendar boundaries in the browser's zone, including 23- and 25-hour days.
  function periods(now = new Date()) {
    const year = now.getFullYear(), month = now.getMonth(), date = now.getDate();
    const day = offset => new Date(year, month, date + offset).getTime();
    const monday = -((now.getDay() + 6) % 7);
    const start = new Date(year, month, 1).getTime();
    return [
      ['all', 'All time'],
      ['today', 'Today', day(0), day(1)],
      ['yesterday', 'Yesterday', day(-1), day(0)],
      ['week', 'This week', day(monday), day(1)],
      ['last-week', 'Last week', day(monday - 7), day(monday)],
      ['seven', 'Last 7 days', day(-6), day(1)],
      ['month', 'This month', start, day(1)],
      ['last-month', 'Last month', new Date(year, month - 1, 1).getTime(), start],
      ['thirty', 'Last 30 days', day(-29), day(1)],
      ['older', 'Older than 30 days', -Infinity, day(-29)]
    ].map(([id,name,from,until]) => ({
      id, name, matches: row => id === 'all' || Number.isFinite(row.savedAt) && row.savedAt >= from && row.savedAt < until
    }));
  }

  function create({videoTools, playQueue, send, load, showDate, label, destinations, feedback, keepIdea, viewKept, reviewPicker}) {
    const {add, button, link, videoMedia, decision} = MVSSummaryViews;
    const {errors,progress} = MVSSummaryClient;
    const $ = id => document.getElementById('review-' + id);
    const dialog = document.getElementById('reviewer'), body = $('body'), heading = $('heading');
    const split = MVSSummarySplit.create(body,'summariesReviewSplit',feedback);
    const back = $('back'), next = $('next'), check = $('check'), finish = $('finish');
    const range = $('range'), revisit = $('skipped'), tools = $('destinations');
    const notifications = document.querySelector('.feedback'), live = document.getElementById('announcements');
    const marked = new Set(), kept = new Set(), skipped = new Set();
    let all, items, upcoming, ranges, index, confirming, actions, thumbnail, player;
    let committing = false;
    let releasePicker;
    const previouslyKept = MVSLunaInsights.kept;
    const saves = new Set();
    const view = $('view-kept');
    const atBreak = () => upcoming.length > 0 && index === items.length;
    const retries = new Map(), visible = new Map();

    async function retry(row) {
      if (retries.has(row) || marked.has(row)) return;
      retries.set(row,null);
      visible.get(row)?.();
      const result = await send('retry',{pageUrl:row.videoUrl,job:row.job});
      if (!retries.has(row)) return;
      if (!result.job) {
        retries.delete(row);
        visible.get(row)?.();
        feedback.show(errors[result.error] || errors.storage,true);
        return;
      }
      retries.set(row,result.job);
      await load();
    }
    // Follow only retries started in this pass. Preserve the snapshot's order,
    // object identities and player, even if another tab replaces a video.
    function sync(rows) {
      for (const [row,job] of retries) {
        if (!job) continue;
        const current = rows.find(r=>r.id===row.id && r.savedAt===row.savedAt && r.job===job);
        if (!current) {
          retries.delete(row);
          feedback.show(errors.changed,true);
        } else {
          if (row.job===job && row.status===current.status) continue;
          Object.assign(row,current);
          if (row.status==='ready') kept.delete(row);
          if (!progress[row.status]) retries.delete(row);
        }
        visible.get(row)?.();
      }
    }
    function showStatus(el,row) {
      el.setAttribute('role','status');
      if (retries.has(row)) el.textContent = progress[row.status] || 'Retrying…';
      else if (row.status==='failed') {
        el.textContent = errors[row.error] || errors.api;
        const action = button(el,'Retry',()=>retry(row),'minor inline-retry');
        action.disabled = marked.has(row);
        action.title = action.disabled ? 'Remove the deletion mark before retrying' : 'Retry summary · Uses API credits';
      } else el.textContent = 'Summary ready';
    }

    // Record only explicit decisions. A saved summary keeps its place through
    // an insights refresh, but a newly generated summary gets a fresh review.
    function remember(row, value) {
      if (previouslyKept(row) === value) return;
      const version = value ? MVSLunaInsights.version(row) : null;
      const prior = row.reviewedVersion;
      row.reviewedVersion = version;
      const save = send('reviewed',{pageUrl:row.videoUrl, job:row.job, value}).then(result=>{
        saves.delete(save);
        if (!result.ok && row.reviewedVersion === version) {
          row.reviewedVersion = prior;
          feedback.show('Couldn’t remember the review for “' + row.title + '”.',true);
        }
      });
      saves.add(save);
    }

    function clearVideo() {
      visible.clear();
      releasePicker?.();
      releasePicker = null;
      videoTools.close();
      player?.stop();
      player = null;
      thumbnail?.destroy();
      actions?.destroy();
      actions = thumbnail = null;
      tools.replaceChildren();
      body.replaceChildren();
      body.scrollTop = 0;
    }
    function updateCount() {
      const n = marked.size;
      check.hidden = !n || confirming;
      view.hidden = n > 0 || !kept.size || !(confirming || atBreak());
      view.textContent = 'View kept (' + kept.size + ')';
      check.textContent = 'Review marked (' + n + ')';
      finish.textContent = n ? 'Delete ' + n + (n === 1 ? ' summary' : ' summaries') : 'Done';
      finish.classList.toggle('destructive', Boolean(n));
    }
    function showVideo(row) {
      const fragment = $('video').content.cloneNode(true);
      const find = selector => fragment.querySelector(selector);
      thumbnail = videoMedia(find('.review-details'), row);
      const title = find('.review-title');
      title.href = row.videoUrl;
      const channels = find('.review-channels'), published = find('.published'), topics = find('.review-topics');
      showDate(find('.saved'), row.savedAt, 'Saved');
      playQueue.attach(topics,row,{id:'review-queue',shortcut:'Q'});
      const topic = add(topics,'span','');
      // Like list changes, archiving saves immediately without advancing Review.
      const archive = $('archive');
      releasePicker = reviewPicker(topics,row,dialog,current=>{
        archive.disabled = !current || marked.has(row);
        const item = current || row;
        const label = MVSSummaryClient.archiveControl(archive,item,async (action,target,fields)=>{
          const result = await send(action,{pageUrl:target.videoUrl,job:target.job,...fields});
          if (!result.ok) feedback.show('Couldn’t change the archive status. Check the latest entry.',true);
          await load();
        });
        archive.querySelector('span').textContent = label;
        const key = item.archived ? 'R' : 'A';
        archive.querySelector('kbd').textContent = key;
        archive.setAttribute('aria-keyshortcuts',key);
        archive.title += ' (' + key + ')';
        if (marked.has(row)) archive.title = 'Remove the deletion mark before changing archive status';
      });
      const collection = add(topics,'span','');
      const state = find('.review-state');
      const idea = find('#review-idea');
      idea.onclick = () => keepIdea(row, undefined, () => { idea.textContent = '✓ Idea kept'; });
      const text = find('.summary-text'), status = find('.review-message'), summaryHeading = find('.review-label h3');
      const verdict = find('.decision');
      function refresh(initial = false) {
        const pending = retries.has(row), failed = row.status==='failed' && !pending;
        $('keep').disabled = $('trash').disabled = pending;
        state.textContent = marked.has(row) ? 'Marked for deletion' : kept.has(row) ? 'Kept' : skipped.has(row) ? 'Skipped' :
          previouslyKept(row) ? 'Previously reviewed' : '';
        state.classList.toggle('marked',marked.has(row));
        summaryHeading.textContent = (failed || pending) && row.summary ? 'Previous summary' : failed ? 'Summary failed' : 'Summary';
        status.hidden = !pending && !failed;
        status.classList.toggle('failed',failed);
        showStatus(status,row);
        if (pending && !initial) return;
        title.textContent = row.title;
        channels.replaceChildren();
        for (const channel of MVSLunaInsights.creators(row)) {
          const name = channel.url ? link(channels,channel.name,channel.url) : add(channels,'span',channel.name);
          if (channel.handle) add(name,'small',channel.handle);
        }
        showDate(published,row.publishedAt,'Published');
        topic.hidden = !row.topic;
        topic.textContent = row.topic && label(row.topic);
        collection.textContent = MVSLunaInsights.collection(row);
        collection.hidden = !collection.textContent;
        thumbnail.update(row);
        idea.hidden = text.hidden = !row.summary;
        verdict.replaceChildren();
        decision(verdict,row);
        MVSLunaPoints.render(text, row.videoUrl, row.summary, row.insights?.times);
        player?.update(row);
      }
      visible.set(row,refresh);
      refresh(true);
      videoTools.chat.selection(text,row);
      body.append(fragment);
      player = MVSSummaryPlayer.attach(body, row, feedback,{onTimestamp:()=>videoTools.timestamp()});
      videoTools.review(row,body,player);
      actions = destinations.attach(tools, row.videoUrl, row);
      actions.update(row.title, true);
      $('status').textContent = [heading.textContent, row.title, state.textContent].filter(Boolean).join(' · ');
    }
    function offerSkipped() {
      const remaining = items.map(item=>item.row).filter(row=>!marked.has(row) && !kept.has(row));
      revisit.hidden = index < items.length || !remaining.length;
      revisit.textContent = 'Review skipped (' + remaining.length + ')';
      revisit.onclick = () => start(remaining);
      return remaining.length;
    }
    function showBreak() {
      const group = upcoming[0], count = group.rows.length;
      const box = add(body,'div','','review-break');
      const title = count + ' ' + (count === 1 ? group.singular : group.plural);
      add(box,'h3',title);
      add(box,'p',group.description);
      if (group.id === 'failed') {
        const list = add(box,'ul','','review-failures');
        for (const row of group.rows) {
          const entry = add(list,'li','');
          const name = add(entry,'strong',row.title);
          const status = add(entry,'span','');
          visible.set(row,()=>{
            name.textContent = row.title;
            showStatus(status,row);
          });
          showStatus(status,row);
        }
      }
      const buttons = add(box,'div','','review-break-actions');
      function proceed(rows,label) {
        upcoming.shift();
        append(rows,label);
        show();
      }
      button(buttons,group.action,()=>proceed(group.rows,group.label),'');
      if (group.id==='reviewed') {
        const failures = group.rows.filter(row=>row.status==='failed' && !retries.has(row));
        if (failures.length) button(buttons,'Review failures (' + failures.length + ')',()=>proceed(failures,'Failed'),'');
      }
      if (upcoming.length > 1) {
        const skip = add(buttons,'button',upcoming[1].id === 'failed' ? 'Skip to failures' : 'Skip to reviewed');
        skip.onclick = () => { upcoming.shift(); show(); };
      }
      const done = add(buttons,'button',marked.size ? 'Review marked (' + marked.size + ')' : 'Done','primary');
      done.onclick = () => {
        if (marked.size) { confirming = true; show(); }
        else dialog.close();
      };
      offerSkipped();
      check.hidden = true;
      $('status').textContent = title + '. ' + group.description;
    }
    function showChecklist() {
      const list = add(body,'div','','review-list');
      const remaining = offerSkipped();
      if (!marked.size) {
        add(list,'h3',kept.size ? kept.size + (kept.size === 1 ? ' video kept' : ' videos kept') : 'No videos marked for deletion');
        add(list,'p',remaining ? 'Revisit the skipped videos or finish here. All videos stay in Summaries.' : 'All videos will stay in Summaries.');
      } else {
        add(list,'h3','Delete the checked summaries?');
        const outside = marked.size - items.filter(item => marked.has(item.row)).length;
        if (outside) add(list,'p',outside + (outside === 1 ? ' mark is' : ' marks are') + ' from outside this review selection.','dated');
        add(list,'p','Deleting a summary also deletes its chat, captions and scratchpad. Uncheck a video to keep it. Closing cancels all deletions. Watch history, takeaways, Reader and Raindrop saves stay in place.');
        for (const item of marked) {
          const line = add(list,'label',''), box = add(line,'input','');
          box.type = 'checkbox'; box.checked = true;
          box.onchange = () => {
            if (box.checked) { marked.add(item); kept.delete(item); }
            else { marked.delete(item); kept.add(item); }
            updateCount();
          };
          add(line,'span',item.title);
          showDate(add(line,'time',''),item.savedAt,'Saved');
        }
      }
      $('status').textContent = heading.textContent + ' · ' + marked.size + ' marked';
    }
    function show() {
      clearVideo();
      const item = !confirming && items[index];
      const row = item?.row;
      const interstitial = !confirming && atBreak();
      const early = index < items.length;
      heading.textContent = row ? item.label + ' · ' + item.number + ' of ' + item.count :
        interstitial ? 'Review' : early ? 'Review marked videos' : 'Review complete';
      back.querySelector('span').hidden = !confirming;
      back.title = confirming ? 'Resume review (←)' : 'Previous video (←)';
      back.setAttribute('aria-label', back.title);
      back.disabled = !confirming && !index;
      next.title = index + 1 === items.length && !upcoming.length ? 'Finish review (→)' : 'Next video (→)';
      next.setAttribute('aria-label', next.title);
      next.hidden = tools.hidden = $('choices').hidden = !row;
      $('period').hidden = confirming;
      finish.hidden = !confirming;
      revisit.hidden = true;
      $('progress').style.width = (row ? item.number / item.count * 100 : 100) + '%';
      body.classList.toggle('review-grid', Boolean(row));
      body.classList.toggle('review-interstitial', interstitial);
      updateCount();
      if (row) showVideo(row);
      else if (interstitial) showBreak();
      else showChecklist();
      split.refresh();
      // Focus never lands on Delete when pressing a key or clicking repeatedly.
      if (dialog.open) heading.focus({preventScroll:true});
    }
    // Only accepted groups join the history. Back can cross group boundaries
    // and Review skipped never pulls in a group the user passed over.
    function append(rows,label) {
      rows.forEach((row,i)=>items.push({row,label,number:i+1,count:rows.length}));
    }
    function start(queue) {
      items = [];
      append(queue,'Review');
      index = 0;
      confirming = false;
      show();
    }
    function choosePeriod() {
      const period = ranges.find(period => period.id === range.value);
      const fresh = [], watched = [], failed = [], reviewed = [];
      for (const row of all) {
        if (!period.matches(row)) continue;
        if (kept.has(row) || marked.has(row) || previouslyKept(row)) reviewed.push(row);
        else if (row.status === 'failed') failed.push(row);
        else if (MVSLunaInsights.playback(row) === 'watched') watched.push(row);
        else fresh.push(row);
      }
      upcoming = [
        {id:'watched',rows:watched,label:'Watched',singular:'watched video',plural:'watched videos',
          description:'You’ve already watched these videos. Review them now or leave them for later.',action:'Review watched'},
        {id:'failed',rows:failed,label:'Failed',singular:'summary failed',plural:'summaries failed',
          description:'Review these videos or retry individual summaries. Retrying uses API credits.',action:'Review failures'},
        {id:'reviewed',rows:reviewed,label:'Review again',singular:'video already reviewed',plural:'videos already reviewed',
          description:'Revisit your earlier choices or finish here.',action:'Review again'}
      ].filter(group=>group.rows.length);
      start(fresh);
    }
    function advance(choice) {
      if (committing || confirming || atBreak()) return;
      const {row} = items[index];
      if (choice) {
        for (const group of [marked,kept,skipped]) group.delete(row);
        choice.add(row);
        if (!retries.has(row) && (choice === kept || choice === skipped)) remember(row,choice === kept);
      }
      index++;
      confirming = index === items.length && !atBreak();
      show();
    }
    range.onchange = () => {
      choosePeriod();
      // The styled picker can restore focus to the select after the change event.
      requestAnimationFrame(() => {
        if (document.activeElement === range && !range.matches(':open')) heading.focus({preventScroll:true});
      });
    };
    $('trash').onclick = () => advance(marked);
    $('keep').onclick = () => advance(kept);
    $('skip').onclick = () => advance(skipped);
    next.onclick = () => advance();
    check.onclick = () => { confirming = true; show(); };
    back.onclick = () => {
      if (committing) return;
      if (!confirming || index === items.length && !atBreak()) index--;
      confirming = false;
      show();
    };
    $('close').onclick = () => { if (!committing) dialog.close(); };
    // Disabling a pending save can move focus to the page, outside the modal's shortcuts.
    tools.addEventListener('focusout', event => {
      if (dialog.open && event.target.disabled && !event.relatedTarget) heading.focus({preventScroll:true});
    });
    dialog.oncancel = e => { if (committing) e.preventDefault(); };
    window.addEventListener('pagehide', () => player?.stop());
    function clearSession() {
      clearVideo();
      all = items = upcoming = null;
      marked.clear(); kept.clear(); skipped.clear();
      retries.clear();
      revisit.onclick = null;
    }
    dialog.onclose = () => {
      // Native close events can arrive after a new session has opened.
      if (dialog.open) return;
      clearSession();
      document.body.append(notifications, live);
      void Promise.all(saves).then(load);
    };
    dialog.onkeydown = e => {
      if (committing || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
          e.target.closest('input,textarea,select,[contenteditable],#video-tools,#membership,.queue-positions')) return;
      const key = e.key.toLowerCase();
      if ((key === 'arrowleft' || key === 'arrowright') && body.querySelector('.video-media iframe')) return;
      if (['arrowdown','arrowup','pagedown','pageup'].includes(key)) {
        // The heading and pinned controls stay focused when stepping between videos.
        const column = e.target.closest('.review-details') || body.querySelector('.review-summary');
        const pane = column && column.scrollHeight > column.clientHeight ? column : body;
        const step = key.startsWith('page') ? pane.clientHeight * 0.85 : 52;
        e.preventDefault();
        pane.scrollTop += key.endsWith('down') ? step : -step;
        return;
      }
      const shortcut = $('archive').getAttribute('aria-keyshortcuts') === key.toUpperCase() ? 'archive' :
        {arrowleft:'back', arrowright:'next', s:'skip', k:'keep', q:'queue', i:'idea', backspace:'trash', delete:'trash'}[key];
      if (shortcut && ((!confirming && !atBreak()) || shortcut === 'back')) {
        e.preventDefault();
        if (!e.repeat && !$(shortcut).hidden) $(shortcut).click();
      }
    };
    async function complete(showKept) {
      if (committing || (!confirming && !atBreak()) || (showKept && marked.size)) return;
      committing = true;
      view.disabled = finish.disabled = back.disabled = revisit.disabled = $('close').disabled = true;
      for (const box of body.querySelectorAll('input')) box.disabled = true;
      // Unchecking a deletion becomes a Keep only on confirmation.
      for (const row of kept) if (!previouslyKept(row)) remember(row,true);
      await Promise.all(saves);
      const choices = [...kept].filter(previouslyKept);
      const decisions = [...choices,...skipped];
      const count = marked.size;
      let removed = 0;
      for (const row of marked) {
        const action = MVSLunaInsights.relevance(row).dated ? 'delete-dated' : 'delete';
        const result = await send(action, {pageUrl:row.videoUrl,job:row.job});
        if (result.ok) removed++;
      }
      committing = false;
      view.disabled = finish.disabled = revisit.disabled = $('close').disabled = false;
      dialog.close();
      if (showKept && choices.length) viewKept(decisions);
      if (count) {
        feedback.show(removed === count ? 'Deleted ' + removed + (removed === 1 ? ' summary.' : ' summaries.') :
          'Deleted ' + removed + ' of ' + count + '. Some entries changed or were unavailable.', removed !== count);
        if (choices.length) {
          const message = document.querySelector(removed === count ? '#toast p' : '#error-toast p');
          const link = add(message,'button','View kept','view-kept');
          link.onclick = ()=>{ viewKept(decisions); link.remove(); };
        }
      }
    }
    finish.onclick = event => { if (confirming && event.detail <= 1) void complete(false); };
    view.onclick = () => complete(true);
    function open(rows) {
      if (!rows.length || dialog.open) return;
      if (all) clearSession();
      all = rows;
      ranges = periods();
      range.replaceChildren();
      for (const period of ranges) {
        const count = rows.filter(period.matches).length;
        const option = new Option(period.name + ' (' + count + ')', period.id);
        option.disabled = !count;
        range.add(option);
      }
      choosePeriod();
      dialog.querySelector('.review-actions').append(notifications, live);
      dialog.showModal();
      split.refresh();
    }
    return {open,sync};
  }
  if (typeof module !== 'undefined') module.exports = {periods};
  else globalThis.MVSSummaryReview = {create};
})();

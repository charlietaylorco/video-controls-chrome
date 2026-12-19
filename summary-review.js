// Stage deletions across the filtered set. Explicitly saved takeaways are independent.
(() => {
  function create({send, load, showDate, decision, feedback, keep}) {
    const $ = id => document.getElementById('review-' + id);
    const dialog = document.getElementById('reviewer'), body = $('body');
    const back = $('back'), skip = $('skip'), trash = $('trash'), finish = $('finish');
    const check = $('check'), idea = $('keep');
    let items, steps, datedOnly, early, committing = false;
    function updateCount() {
      const n = steps.filter(Boolean).length;
      $('count').textContent = n + ' marked';
      finish.textContent = n ? 'Delete ' + n + (n === 1 ? ' summary' : ' summaries') : 'Done';
      finish.classList.toggle('destructive',Boolean(n));
    }
    function show() {
      const row = !early && items[steps.length];
      const marked = steps.some(Boolean);
      updateCount();
      $('heading').textContent = row ? 'Review · ' + (steps.length + 1) + ' of ' + items.length :
        early ? 'Review marked videos' : 'Review complete';
      back.textContent = early ? 'Resume' : 'Undo';
      back.disabled = !steps.length;
      skip.hidden = trash.hidden = !row;
      check.hidden = !row || !marked;
      idea.hidden = !row || !row.summary;
      idea.textContent = 'Keep idea';
      idea.onclick = () => keep(row,undefined,() => { idea.textContent = '✓ Idea kept'; });
      finish.hidden = Boolean(row);
      body.replaceChildren();
      if (row) {
        const title = document.createElement('a'), meta = document.createElement('p'), date = document.createElement('time');
        title.href = row.videoUrl; title.target = '_blank'; title.rel = 'noreferrer'; title.textContent = row.title;
        title.className = 'review-title';
        showDate(date, row.publishedAt || row.savedAt, row.publishedAt ? 'Published' : 'Saved');
        meta.append(row.author ? row.author + ' · ' : '', date);
        const why = document.createElement('div'), text = document.createElement('p');
        why.className = 'decision'; decision(why,row);
        text.className = 'summary-text';
        MVSLunaPoints.render(text, row.videoUrl, row.summary, row.insights?.times);
        body.append(title, meta, why, text);
        $('note').textContent = '→ Skip · Delete to mark · ← Undo · Esc to cancel deletions';
      } else {
        const label = document.createElement('p');
        label.textContent = marked ? 'Delete the checked summaries? Takeaways, Reader and Raindrop are unaffected.' : 'No videos marked for deletion.';
        body.append(label);
        steps.forEach((item,index) => {
          if (!item) return;
          const line = document.createElement('label'), box = document.createElement('input');
          box.type = 'checkbox'; box.checked = true;
          box.onchange = () => { steps[index] = box.checked ? item : null; updateCount(); };
          line.append(box,item.title);
          body.append(line);
        });
        $('note').textContent = marked ? 'Uncheck any video to keep it. Close to cancel all deletions.' : '';
        // Repeated keys or clicks on the previous button cannot confirm deletion.
        back.focus();
      }
      body.scrollTop = 0;
    }
    function next(remove) {
      if (committing || early || steps.length === items.length) return;
      steps.push(remove ? items[steps.length] : null);
      show();
    }
    trash.onclick = () => next(true);
    skip.onclick = () => next(false);
    check.onclick = () => { early = true; show(); };
    back.onclick = () => {
      if (committing || !steps.length) return;
      if (early) early = false;
      else steps.pop();
      show();
    };
    $('close').onclick = () => { if (!committing) dialog.close(); };
    dialog.oncancel = e => { if (committing) e.preventDefault(); };
    dialog.onkeydown = e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      if (['ArrowRight','ArrowLeft','Backspace','Delete'].includes(e.key)) {
        e.preventDefault();
        if (e.key === 'ArrowLeft') back.click();
        else next(e.key !== 'ArrowRight');
      }
    };
    finish.onclick = async () => {
      if (committing || (!early && steps.length !== items.length)) return;
      committing = true;
      finish.disabled = back.disabled = $('close').disabled = true;
      for (const box of body.querySelectorAll('input')) box.disabled = true;
      const marked = steps.filter(Boolean);
      let removed = 0;
      for (const row of marked) {
        const result = await send(datedOnly ? 'delete-dated' : 'delete', {pageUrl:row.videoUrl,job:row.job});
        if (result.ok) removed++;
      }
      committing = false;
      finish.disabled = $('close').disabled = false;
      dialog.close();
      if (marked.length) {
        await load();
        feedback.show(removed === marked.length ? 'Deleted ' + removed + (removed === 1 ? ' summary.' : ' summaries.') :
          'Deleted ' + removed + ' of ' + marked.length + '. Some entries changed or were unavailable.', removed !== marked.length);
      }
    };
    return (rows,dated) => {
      if (!rows.length || dialog.open) return;
      items = rows; steps = []; early = false; datedOnly = dated;
      show(); dialog.showModal();
    };
  }
  globalThis.MVSSummaryReview = {create};
})();

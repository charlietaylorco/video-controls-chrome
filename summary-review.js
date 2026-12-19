// A reversible pass over the current filtered set. No writes until confirmation.
(() => {
  function create({send, load, showDate, decision, feedback}) {
    const $ = id => document.getElementById('review-' + id);
    const dialog = document.getElementById('reviewer'), body = $('body');
    const back = $('back'), skip = $('skip'), trash = $('trash'), finish = $('finish');
    let items, steps, committing = false;
    function show() {
      const row = items[steps.length];
      const marked = steps.filter(Boolean);
      $('count').textContent = marked.length + ' marked';
      $('heading').textContent = row ? 'Review · ' + (steps.length + 1) + ' of ' + items.length : 'Review complete';
      back.disabled = !steps.length;
      skip.hidden = trash.hidden = !row;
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
        $('note').textContent = '→ Skip · Delete to mark · ← Undo · Esc to cancel';
      } else {
        const label = document.createElement('p');
        label.textContent = marked.length ? 'Delete these local summaries? Takeaways, Reader and Raindrop are unaffected.' : 'No videos marked for deletion.';
        body.append(label);
        for (const item of marked) {
          const line = document.createElement('p'); line.textContent = item.title; body.append(line);
        }
        finish.textContent = marked.length ? 'Delete ' + marked.length + (marked.length === 1 ? ' summary' : ' summaries') : 'Done';
        finish.classList.toggle('destructive',Boolean(marked.length));
        $('note').textContent = marked.length ? 'Undo to revise your choices or close to cancel.' : '';
        // Repeated keys or clicks on the previous button cannot confirm deletion.
        back.focus();
      }
      body.scrollTop = 0;
    }
    function next(remove) {
      if (committing || steps.length === items.length) return;
      steps.push(remove ? items[steps.length] : null);
      show();
    }
    trash.onclick = () => next(true);
    skip.onclick = () => next(false);
    back.onclick = () => { if (!committing && steps.length) { steps.pop(); show(); } };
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
      if (committing || steps.length !== items.length) return;
      committing = true;
      finish.disabled = back.disabled = $('close').disabled = true;
      const marked = steps.filter(Boolean);
      let removed = 0;
      for (const row of marked) {
        const result = await send('delete-dated', {pageUrl:row.videoUrl,job:row.job});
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
    return rows => {
      if (!rows.length || dialog.open) return;
      items = rows; steps = []; show(); dialog.showModal();
    };
  }
  globalThis.MVSSummaryReview = {create};
})();

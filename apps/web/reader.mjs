import {action,dialog,node} from './ui.mjs';

// Reader notes belong to Reader. Keep the draft in the open dialog only. The
// shared Reader service checks both the document ID and original note again
// before issuing a note-only PATCH.
export function readerDocument(app,{videoUrl,title,readerId}) {
  const core=globalThis.MVSReaderCore;
  const pageUrl=core.canonical(videoUrl);
  if (!pageUrl) return;
  const d=dialog('Reader document',title||pageUrl);
  const area=node('div',undefined,'wl-stack');
  d.body.append(area);
  const scope=crypto.randomUUID();
  const context={scope,isCurrent:()=>d.root.open};
  const send=(type,extra={})=>app.provider.document({type,pageUrl,...extra},context);
  let doc,edit;
  const dirty=()=>edit && edit.value!==doc.notes;
  const dismiss=()=>{
    if (!dirty()||confirm('Discard your unsaved Reader note?')) d.root.close();
  };
  d.root.querySelector('.wl-close').onclick=dismiss;
  d.root.addEventListener('cancel',event=>{
    if (!event.defaultPrevented && dirty()) {event.preventDefault();dismiss();}
  });
  d.root.addEventListener('close',()=>{
    if (edit) edit.value='';
    area.replaceChildren();
  },{once:true});
  function message(result) {
    if (result.code==='rate_limited') return core.rateLimitMessage(result);
    return ({
      missing_token:'Add your Reader token in Settings → Connections.',
      unauthorized:'Check your Reader token in Settings → Connections.',
      auth_changed:'Reader credentials changed. Reopen this document.',
      not_found:'The original Reader document is no longer available.',
      ambiguous:'Reader has more than one copy. Open Reader and choose the right document there.',
      save_uncertain:'Couldn’t verify the update. Check Reader before trying again.',
      invalid_sender:'This document changed. Reopen it before editing.'
    })[result.code]||'Couldn’t reach Reader. Check the connection and retry.';
  }
  function show(value) {
    doc=value;
    const link=node('a','Open in Reader ↗','wl-link');
    link.href=doc.url;
    link.target='_blank';
    link.rel='noopener noreferrer';
    const info=[core.locationLabel(doc.location),...(doc.tags||[]).map(name=>'#'+name)].filter(Boolean);
    area.replaceChildren(link,node('p',info.join(' · '),'wl-muted'),
      node('strong','Reader summary'),node('p',doc.summary||'No summary yet.','wl-diff'));
    const label=node('label','Document Note');
    edit=node('textarea');
    edit.value=doc.notes;
    edit.maxLength=500000;
    edit.rows=6;
    edit.dir='auto';
    edit.placeholder='Write a note in Reader…';
    label.append(edit);
    const conflict=node('div',undefined,'wl-stack');
    const hint=node('p','This updates your Reader document. The Watchlater Scratchpad stays separate.','wl-hint');
    area.append(label,hint,conflict);
    d.setAction('Save to Reader',async()=>{
      if (!dirty()) return d.root.close();
      const notes=edit.value;
      const reply=await send('reader-panel-save-note',{id:doc.id,baseNotes:doc.notes,notes});
      if (!reply.ok) {
        if (reply.code==='conflict' && reply.document?.id===doc.id) {
          const next=reply.document;
          conflict.replaceChildren(node('strong','Current note in Reader'),
            node('p',next.notes||'Empty note','wl-diff wl-callout'),
            action('Use Reader’s version',()=>{if (confirm('Replace this draft with Reader’s current note?')) show(next);}),
            action('Keep editing my draft',()=>{
              doc=next;
              conflict.replaceChildren();
              d.message.textContent='Your next save will replace the version you just reviewed.';
              edit.focus();
            }));
          d.message.textContent='This note changed in Reader. Compare the two versions before saving.';
        } else d.message.textContent=message(reply);
        return;
      }
      d.root.close();
      app.toast('Document Note saved in Reader.');
    });
    d.footer.firstElementChild.onclick=dismiss;
    edit.onkeydown=event=>{
      if ((event.metaKey||event.ctrlKey)&&event.key==='Enter') {event.preventDefault();d.form.requestSubmit();}
    };
  }
  async function load(cursor) {
    area.replaceChildren(node('p','Checking Reader…','wl-muted'));
    const reply=readerId?await send('reader-watch-get',{id:readerId}):await send('reader-panel-get',{cursor});
    if (!d.root.open) return;
    if (reply.ok&&reply.document) return show(reply.document);
    if (!reply.ok) {
      area.replaceChildren(node('p',message(reply),'wl-muted'),action('Try again',()=>d.run(()=>load(cursor))));
      if (['unauthorized','missing_token'].includes(reply.code)) {
        const link=node('a','Open Settings','wl-link');
        link.href='/options.html#connections';
        area.append(link);
      }
      return;
    }
    if (reply.nextCursor) {
      area.replaceChildren(node('p','No match on this page of Reader saves.','wl-muted'),
        action('Check older saves',()=>d.run(()=>load(reply.nextCursor))));
    } else area.replaceChildren(node('p','No matching Reader save. Use the bookmark on this video to save it first.','wl-muted'));
  }
  d.show();
  void d.run(()=>load());
}

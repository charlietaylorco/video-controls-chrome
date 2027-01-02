// Executed only in the app-bound account document, with a native argument.
// Use the installed service APIs so updating the phone doesn't require a
// simultaneous deployment or moving the user's encrypted working copy.
const input = JSON.parse(payload);
const reply = fields => JSON.stringify({ok:true,...fields});
const fail = message => reply({ok:false,message});
const {identity} = await import('/store.mjs');
const currentAccount = await identity();
if (currentAccount?.id !== input.account) return fail('Your account changed. Reopen the library.');
const {runtime,storage} = Watchlater.browser;
const send = (type, fields={}) => runtime.sendMessage({...fields,type:'luna-'+type});
const {id,savedAt,op} = input;
const pageUrl = 'https://www.youtube.com/watch?v='+id;
// Install the write-only grant even when the previous offline web shell
// still controls this document. Only the random share key leaves WebKit.
if (op==='shareGrant') {
    const {api}=await import('/api.mjs');
    const {newToken}=await import('/crypto.mjs');
    const token=newToken(),key=crypto.getRandomValues(new Uint8Array(32));
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const additionalData=new TextEncoder().encode('watchlater/share/1/'+input.account+'/key');
    const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},currentAccount.key,key);
    const wrapped=[...iv,...new Uint8Array(sealed)].map(n=>n.toString(16).padStart(2,'0')).join('');
    await api('shares',{action:'register',token,wrapped},currentAccount);
    return reply({key:btoa(String.fromCharCode(...key)),token});
}
if (op==='playback'||op==='viewed') {
    const {account,v,op:type,...event}=input;
    const result=await send(type,{...event,pageUrl});
    return reply({ok:!!result?.ok});
}
if (op==='preferences') {
    const names=['summariesPalette','summariesAppearance','summariesQueueAutoplay','summariesQueueDelay'];
    if (names.includes(input.name)) await storage.local.set({[input.name]:input.value});
    return reply(await storage.local.get(names));
}
if (op==='reorderQueue') {
    const {expected,order}=input;
    const change=async()=>{
        const {summariesQueue=[]}=await storage.local.get('summariesQueue');
        const ids=new Set(expected.map(row=>row.id));
        const visible=summariesQueue.filter(row=>ids.has(row.id));
        if (ids.size!==expected.length || visible.length!==expected.length ||
            order.length!==ids.size || new Set(order).size!==ids.size || order.some(id=>!ids.has(id)) ||
            visible.some((row,i)=>row.playingIn || row.id!==expected[i].id || row.savedAt!==expected[i].savedAt))
            return fail('Your queue changed. Close the editor and try again.');
        // Match web drag behaviour. Keep filtered and in-flight entries in their slots.
        const entries=new Map(visible.map(row=>[row.id,row]));
        let i=0;
        const next=summariesQueue.map(row=>ids.has(row.id)?entries.get(order[i++]):row);
        await storage.local.set({summariesQueue:next});
        return reply();
    };
    return navigator.locks?navigator.locks.request('queue-'+input.account,change):change();
}
if (op==='history') {
    const {visits}=await send('history',{action:'list'});
    return reply({visits:visits.slice(0,500).map(({id,start,title,parts})=>({
        id,start,title:title||id,seconds:parts.reduce((n,p)=>n+(p.end-p.start)/1000,0)
    }))});
}
const {items,takeaways,lists} = await send('list');
if (op==="previews") return reply({previews:Object.fromEntries(items.filter(row=>row.summary).map(row=>[row.id,row.summary.slice(0,240).replace(/^[-*•–—] +/gm,"").replaceAll("**","").trim()]))});
if (op==='takeaways') {
    if (id) {
        const result=await send('takeaway',{id,action:'done',done:input.done});
        if (!result.ok) return fail('This takeaway changed. Refresh and try again.');
        return reply();
    }
    return reply({items:takeaways.map(({id,text,title,videoUrl,done,seconds})=>({
        id,text,title:title||'Saved video',videoUrl,done:!!done,seconds
    }))});
}
if (op==='manageList') {
    const existing=lists.find(l=>l.id===id);
    if (id && (!existing || existing.name!==input.original || existing.hidden!==input.wasHidden))
        return fail('This list changed. Open it again to edit.');
    const result=await send('manage-list',{id,revision:existing?.revision,name:input.name,hidden:input.hidden,
        channels:existing?.channels?.map(c=>c.id),tags:existing?.tags,remove:input.remove});
    return result.ok?reply():fail(result.error==='list_name'?'Choose a unique list name.':'Couldn’t update this list.');
}
if (op==='ask') {
    const sources=input.sources.map(ref=>items.find(row=>row.id===ref.id && row.savedAt===ref.savedAt))
        .filter(Boolean).map(({id,job})=>({id,job}));
    if(sources.length!==input.sources.length) return fail('The selection changed. Choose the videos again.');
    const result=await send('ask',{sources,question:input.question});
    return result.answers?reply({answers:result.answers}):fail('Couldn’t ask these videos. Check Web connections and try again.');
}
const row=items.find(item=>item.id===id && item.savedAt===savedAt);
if (!row) return fail('This save changed. Reopen the video.');
const fields={pageUrl,job:row.job,savedAt};
if (op==='chat') {
    if (input.question) {
        const result=await send('chat',{...fields,action:'send',question:input.question,
            revision:input.revision,summaryOnly:input.summaryOnly});
        if (!result.ok) return fail(result.error==='changed'?'The chat changed. Reopen it before sending.':
            'Couldn’t send your question. Check Web connections and captions.');
    }
    const thread=await send('chat',{...fields,action:'read'});
    if (!thread.turns) return fail('A completed summary is needed to chat about this video.');
    return reply({revision:thread.revision,turns:thread.turns.map(({id,question,plain,answer})=>({id,question,answer:plain||answer}))});
}
if (op==='keep') {
    if(row.summary!==input.summary) return fail('The summary changed. Reopen it before saving.');
    const result=await send('takeaway',{action:'save',videoId:id,job:row.job,text:input.text,point:input.point});
    return result.ok?reply():fail('Couldn’t save this takeaway.');
}
return fail('This action is unavailable.');

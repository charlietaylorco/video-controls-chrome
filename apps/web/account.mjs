import {api,problem,changePassword,deleteAccount} from './api.mjs';
import {identity,forget} from './store.mjs';
import {action,dialog,node,buttonRow,explain,showBytes} from './ui.mjs';
import {backupActions} from './backups.mjs';
import {exportContent} from './exports.mjs';
import {manageRecovery} from './recovery.mjs';

function conflictTitle(item) {
  if (item.name==='videos') return item.local?.title || item.remote?.title || 'Video';
  if (item.name==='library') {
    const [type,id]=item.key.split(':');
    const name=({scratchpad:'Scratchpad',chat:'Chat',transcript:'Transcript',deleted:'Deleted video',lists:'Lists',categories:'Categories'})[type];
    return (typeof name==='string'?name:'Library entry')+(/^[\w-]{11}$/.test(id||'')?' · '+id:'');
  }
  if (['local','sync','personal'].includes(item.name) && /^[a-zA-Z][a-zA-Z0-9]{1,48}$/.test(item.key)) {
    return item.key[0].toUpperCase()+item.key.slice(1).replace(/([a-z])([A-Z])/g,'$1 $2');
  }
  return ({local:'Setting',sync:'Setting',personal:'Connection',items:'Recent save',
    summaries:'Reader summary',history:'Viewing session'})[item.name]||'Library entry';
}
function conflictText(item,value) {
  if (typeof value==='symbol') return 'Removed';
  if (item.name==='library' && item.key.startsWith('scratchpad:')) return value?.text||'Empty note';
  if (item.name==='library' && item.key.startsWith('transcript:')) return value?.content?.slice?.(0,500)||'Empty transcript';
  if (item.name==='library' && item.key.startsWith('chat:')) return (value?.turns?.length||0)+' messages';
  if (item.name==='videos') return [value?.title,value?.rating,value?.watched?'Watched':'Unwatched',value?.archived?'Archived':'',value?.topic].filter(Boolean).join(' · ');
  if (item.name!=='personal' && (typeof value==='number'||typeof value==='boolean')) return String(value);
  // Never render secrets or entire raw records in the conflict viewer.
  return 'Edited';
}
export function accountActions(app) {
  const {account,store,sync}=app;
  const backup=backupActions(app);
  let current;
  async function leave(remove) {
    sync.stop();
    app.channel?.postMessage({kind:'logout'});
    store.close();
    if (remove) await forget(account);
    location.replace('/');
  }
  function logout() {
    const d=dialog('Sign out of @'+account.name+'?','Watchlater will finish syncing, then remove the library from this device. You can download it again by signing in.');
    d.setAction('Sign out',async()=>{
      await sync.sync();
      if ((await store.status()).pending) throw problem('busy');
      await api('logout',{},account);
      await leave(true);
    });
    d.show();
  }
  function remove() {
    const d=dialog('Delete account?','This permanently removes @'+account.name+' and the entire synced library, including notes and chats. This cannot be undone. Other offline copies and provider accounts are separate.');
    d.body.append(action('Export a backup first',backup.exportFile,'wl-link'));
    const user=d.field('Type '+account.name+' to confirm','text');
    user.autocapitalize='off';
    const password=d.field('Current password','password','current-password');
    d.setAction('Delete account',async()=>{
      if (user.value!==account.name) throw problem('confirmation');
      await deleteAccount(account,password.value);
      await leave(true);
    },true);
    d.show();
  }
  function password() {
    const d=dialog('Change password','This signs out other devices, revokes agent access and disables any existing recovery code. Create a fresh code after changing your password.');
    const old=d.field('Current password','password','current-password');
    const next=d.field('New password','password','new-password');
    next.placeholder='At least 12 characters';
    const repeat=d.field('Repeat new password','password','new-password');
    d.setAction('Save password',async()=>{
      if (next.value!==repeat.value) throw problem('repeat');
      await changePassword(account,old.value,next.value);
      await identity(account);
      app.channel?.postMessage({kind:'credential'});
      d.root.close();
      // The server revoked these grants when it rotated the login credential.
      const keys=Object.keys(await store.personal.get(null)).filter(k=>k.startsWith('agent:'));
      if (keys.length) await store.personal.remove(keys);
      app.toast('Password changed. Other devices were signed out.');
    });
    d.show();
  }
  function devices() {
    const d=dialog('Signed-in devices','Remove a device to stop future sync. Its offline copy stays on that device.');
    async function list() {
      const {current,devices}=await api('devices',{},account);
      for (const device of devices) {
        const mine=device.device===current;
        const button=mine?node('span','This device','wl-muted'):action('Remove',()=>d.run(async()=>{
          await api('revoke',{device:device.device},account);
          row.remove();
          d.message.textContent='';
        }));
        const row=buttonRow(d.body,device.label,'Signed in '+new Date(device.created).toLocaleString(),button);
      }
    }
    d.show();
    void d.run(list);
  }
  function connections() {
    const d=dialog('Web connections','Your keys sync in your encrypted library. Each request passes through Watchlater to the provider. You pay for any usage on your own account.');
    const fields=[
      ['openai','OpenAI API key','Summaries, Ask, chat and translation may send video details, captions, prompts, related summaries, notes and messages.'],
      ['youtube','YouTube Data API key','Optional for video details and channel handles.'],
      ['creator','YouTube OAuth access token','Optional for captions on videos you can edit. This token may expire.']
    ];
    const changes=new Map();
    for (const [name,label,note] of fields) {
      const field=d.field(label);
      field.required=false;
      field.autocomplete='off';
      const clear=action('Remove',()=>{
        field.value='';
        field.placeholder='Will remove on save';
        changes.set(name,'');
        clear.hidden=true;
      },'wl-link');
      clear.hidden=true;
      field.oninput=()=>{changes.set(name,field.value.trim());};
      d.body.append(node('p',note,'wl-hint'),clear);
      void store.personal.get(name).then(values=>{
        field.placeholder=values[name]?'Saved · enter a new key to replace':'Optional';
        clear.hidden=!values[name];
      });
    }
    const choice=node('label','Translate captions before summarising','wl-check');
    const translate=node('input');
    translate.type='checkbox';
    choice.prepend(translate);
    translate.onchange=()=>changes.set('translateCaptions',translate.checked);
    void store.personal.get('translateCaptions').then(values=>{
      if (!changes.has('translateCaptions')) translate.checked=values.translateCaptions===true;
    });
    d.body.append(choice,node('p','The summary is requested in English either way. Translation uses extra credits, including when your browser can’t identify the language. Your original transcript stays intact.','wl-muted'),
      node('p','Reader and Raindrop tokens are in Settings under Connections.','wl-muted'));
    d.setAction('Save connections',async()=>{
      await store.personal.set(Object.fromEntries(changes));
      d.root.close();
      app.toast('Saved connections.');
    });
    d.show();
  }
  function review(error,updated=false) {
    const multiple=error.conflicts.length>1;
    const d=dialog(multiple?'Review '+error.conflicts.length+' changes':'Review sync conflict',
      (multiple?'Choose a version for each entry.':'Choose which version to keep.')+' Changes to other entries will be kept.');
    if (updated) d.body.prepend(node('p','Your library changed during review. Check the latest copies before continuing.','wl-callout'));
    const choices=[];
    if (multiple) {
      const fill=choice=>{for(const el of choices) el.value=choice;};
      const all=node('div',undefined,'wl-work');
      all.append(action('All from this device',()=>fill('local')),action('All from cloud',()=>fill('remote')));
      d.body.append(all);
    }
    for (const item of error.conflicts) {
      const block=node('details'),title=node('summary',conflictTitle(item));
      block.append(title);
      for(const [label,key] of [['This device','local'],['Cloud','remote']])
        block.append(node('strong',label),node('p',conflictText(item,item[key]),'wl-diff'));
      const row=node('div',undefined,'wl-resolution');
      row.append(block);
      if (multiple) {
        const select=node('select');
        select.required=true;
        title.id='change-'+choices.length;
        select.setAttribute('aria-labelledby',title.id);
        select.append(new Option('Choose a version',''),new Option('Keep this device','local'),new Option('Use cloud copy','remote'));
        choices.push(select);
        row.append(select);
      }
      d.body.append(row);
      if (item.name==='library' && /^(scratchpad|chat|transcript):[\w-]{11}$/.test(item.key)) {
        void app.db(item.key.split(':')[1]).then(video=>{
          if (video?.title) title.textContent=conflictTitle(item).split(' · ')[0]+' · '+video.title;
        }).catch(()=>{});
      }
    }
    d.body.append(action('Export this device’s copy',backup.exportFile,'wl-link'));
    const resolve=async choice=>{
      try {
        await sync.sync({rev:error.rev,choices:error.conflicts.map((item,i)=>({...item,choice:choice||choices[i].value}))});
      } catch (e) {
        if (e.code!=='conflict') throw e;
        d.root.close();
        return review(e,true);
      }
      d.root.close();
      location.reload();
    };
    if (multiple) d.setAction('Apply choices',()=>resolve());
    else d.footer.append(action('Keep this device',()=>d.run(()=>resolve('local'))),action('Use cloud copy',()=>d.run(()=>resolve('remote')),'wl-primary'));
    d.show();
  }
  function open() {
    if (current?.root.open) return;
    const d=current=dialog('@'+account.name);
    const area=node('div',undefined,'wl-account-info');
    d.body.append(area);
    function update() {
      const {phase,error,status}=app.state;
      const label=phase==='synced'?'Synced · '+showBytes(status.bytes)+' of '+showBytes(status.maxBytes):
        phase==='syncing'?'Syncing…':phase==='uploading'?'Restoring encrypted backup…':
        phase==='pending'?'Changes saved on this device':phase==='offline'?'Offline':explain(error);
      const retry=action(phase==='conflict'?'Review changes':'Sync now',async()=>{
        if (phase==='conflict') return review(error);
        await sync.sync().catch(()=>{});
      });
      area.replaceChildren();
      buttonRow(area,'Encrypted library',label,retry);
    }
    app.statusChanged=update;
    d.root.addEventListener('close',()=>{if(app.statusChanged===update) app.statusChanged=null;});
    update();
    const group=node('div',undefined,'wl-menu');
    for (const [label,handler] of [
      ['Export content',()=>exportContent(app)],['Upload backup',()=>backup.importFile()],['Export backup',backup.exportFile],
      ['Agents & API',()=>app.agents.open()],['Web connections',connections],['Signed-in devices',devices],['Change password',password],
      ['Account recovery',()=>manageRecovery(app)],['Privacy & help',()=>window.open('/privacy.html','_blank','noopener,noreferrer')],
      ['Sign out',logout],['Delete account',remove]
    ]) {
      const button=action(label,handler,label==='Delete account'?'wl-critical':'');
      button.append(node('span','›'));
      group.append(button);
    }
    d.body.append(group);
    d.show();
  }
  return {...backup,open,review,connections,leave,exportContent:id=>exportContent(app,id)};
}

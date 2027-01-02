import {version} from './version.mjs';
import {problem} from './api.mjs';
import {action,node,dialog,showBytes} from './ui.mjs';

import {download} from './downloads.mjs';
import {chooseVideos} from './import-videos.mjs';
export function backupActions(app) {
  const {store,account,sync}=app;
  async function capture(withTokens) {
    return MVSBackup.capture({...store,version},withTokens);
  }
  function exportFile() {
    const d=dialog('Export backup','Create an encrypted file for recovery or for the extension. Use a separate password and keep it with your records.');
    const password=d.field('Backup password','password','new-password');
    password.placeholder='At least 12 characters';
    const repeat=d.field('Repeat backup password','password','new-password');
    const include=node('input');
    include.type='checkbox';
    include.checked=true;
    const label=node('label','Include extension connection tokens','wl-check');
    label.prepend(include);
    const web=node('input');
    web.type='checkbox';
    const webLabel=node('label','Include web provider keys','wl-check');
    webLabel.prepend(web);
    d.body.append(label,webLabel,node('p','Web keys include OpenAI and YouTube credentials. Only Watchlater on the web and iOS can restore them. Account passwords, sessions and agent keys stay separate.','wl-hint'));
    d.setAction('Export backup',async()=>{
      if (password.value!==repeat.value) throw problem('repeat');
      if (password.value.trim().length<12) throw problem('password');
      const data=await capture(include.checked);
      const {translateCaptions,...keys}=await store.personal.get(['translateCaptions',...(web.checked?MVSBackup.webKeys:[])]);
      data.web={translateCaptions:translateCaptions===true,...(web.checked?{keys}:{})};
      const blob=await MVSBackup.encrypt(data,password.value);
      const name='Watchlater-'+new Date(data.createdAt).toISOString().slice(0,10)+'.mvsbackup';
      password.value=repeat.value='';
      d.body.replaceChildren(node('p',name+' · '+showBytes(blob.size)));
      d.heading.textContent='Backup ready';
      const save=()=>download(blob,name);
      d.footer.replaceChildren(action('Save file again',save),action('Done',()=>d.root.close(),'wl-primary'));
      save();
    });
    d.show();
  }
  function importFile(picked) {
    const d=dialog('Upload backup','Choose a .mvsbackup file from Watchlater or the extension. It unlocks here on this device. You’ll see a preview before anything changes.');
    let file;
    if (!picked) {
      file=d.field('Backup file','file');
      file.accept='.mvsbackup,application/octet-stream';
    } else d.body.append(node('strong',picked.name));
    const password=d.field('Backup password');
    password.placeholder='Password used when exporting';
    d.setAction('Preview backup',async()=>{
      const source=picked||file.files[0];
      if (!source) throw problem('file');
      const data=await MVSBackup.decrypt(source,password.value);
      password.value='';
      const status=await sync.sync();
      const info=MVSBackup.describe(data);
      const counts=node('dl',undefined,'wl-counts');
      for(const [key,label] of Object.entries({videos:'Videos',transcripts:'Transcripts',notes:'Scratchpads',
          chats:'Chats',visits:'Viewing sessions',saves:'Reader records'})) {
        counts.append(node('dt',label),node('dd',info[key].toLocaleString()));
      }
      d.heading.textContent='Check your backup';
      d.body.replaceChildren(node('p',new Date(info.createdAt).toLocaleString()+' · v'+info.version,'wl-muted'),counts);
      if (info.videos) d.body.append(action('Choose videos to add…',()=>d.run(()=>chooseVideos(app,data,status.head,d))),
        node('p','Add missing videos without replacing this library, or restore the entire backup below.','wl-hint'));
      let take,web;
      if (info.connections) {
        take=node('input');
        take.type='checkbox';
        take.checked=true;
        const label=node('label','Restore extension connection tokens','wl-check');
        label.prepend(take);
        d.body.append(label);
        take.onchange=()=>{
          if (take.checked) return;
          d.message.textContent='Your new library will have no extension connection tokens.';
        };
        take.addEventListener('change',()=>{if(take.checked) d.message.textContent='';});
      }
      if (info.webConnections) {
        web=node('input');
        web.type='checkbox';
        const label=node('label','Replace web provider keys from this file','wl-check');
        label.prepend(web);
        d.body.append(label,node('p','Leave unchecked to keep your current OpenAI and YouTube credentials.','wl-hint'));
      }
      if (data.web?.translateCaptions) d.body.append(node('p',
        'This file enables caption translation. Future summaries may use extra API credits.','wl-hint'));
      if (info.pendingChanges || info.queued) d.body.append(node('p',
        'Pending Reader actions and summaries stay paused until you choose to run them.','wl-hint'));
      const detail=status.head?'This replaces the videos, settings, lists and history in @'+account.name+
        ' on every device and revokes agent access. Export a copy first to keep the current library.':'Restore this library to @'+account.name+' on every device.';
      d.body.append(node('p',detail,'wl-callout'));
      if (status.head) d.body.append(action('Export current library',exportFile,'wl-link'));
      d.setAction('Restore to account',async()=>{
        if (app.busy?.()) throw problem('interrupted_jobs');
        const snapshot={...data,local:{...data.local}};
        if (data.web && !web?.checked) snapshot.web={translateCaptions:data.web.translateCaptions};
        if (take?.checked===false) {
          for (const key of ['readerToken','raindropToken','recentSavesCloud']) delete snapshot.local[key];
          snapshot.withTokens=false;
        }
        const controller=new AbortController();
        const panel=node('div',undefined,'wl-stack');
        const label=node('p','Preparing encrypted backup…');
        label.setAttribute('role','status');
        const meter=node('progress');
        meter.ariaLabel='Backup transfer';
        const stop=action('Stop upload',()=>{
          controller.abort();
          stop.disabled=true;
          label.textContent='Stopping upload…';
        });
        const progress=({stage,done,total})=>{
          stop.hidden=stage!=='upload';
          if (stage==='commit') {
            label.textContent='Saving encrypted backup…';
            meter.removeAttribute('value');
          } else {
            label.textContent=stage==='upload'?'Uploading · '+showBytes(done)+' of '+showBytes(total):
              'Checking saved backup · '+Math.round(done/total*100)+'%';
            meter.max=total;
            meter.value=done;
          }
        };
        panel.append(label,meter,stop);
        d.heading.textContent='Restoring backup';
        d.body.hidden=d.footer.hidden=true;
        d.form.insertBefore(panel,d.message);
        app.restoring=true;
        try {
          await sync.replace(snapshot,status.head,{progress,signal:controller.signal});
          app.channel?.postMessage({kind:'replace'});
          sessionStorage.setItem('watchlater-restored',String(info.videos));
          location.replace('/summaries.html');
        } finally {
          app.restoring=false;
          d.heading.textContent='Check your backup';
          panel.remove();
          d.body.hidden=d.footer.hidden=false;
        }
      },!!status.head);
      d.submit.focus();
    });
    d.show();
  }
  return {exportFile,importFile,capture};
}

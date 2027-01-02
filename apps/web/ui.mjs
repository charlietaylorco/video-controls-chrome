export const $=(selector,root=document)=>root.querySelector(selector);
export function node(tag,text,style) {
  const el=document.createElement(tag);
  if (text!==undefined) el.textContent=text;
  if (style) el.className=style;
  return el;
}
export function action(text,handler,style='') {
  const el=node('button',text,style);
  el.type='button';
  el.onclick=handler;
  return el;
}
export const showBytes=bytes=>bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':
  bytes>=1024?Math.ceil(bytes/1024)+' KB':bytes+' B';
const messages={
  offline:'You’re offline. Changes on this device will sync when you reconnect.',
  name:'Choose a username with 3–32 letters, numbers, hyphens or underscores. Start with a letter or number.',
  short:'Use a password with at least 12 characters.',
  password:'Use a backup password with at least 12 characters.',
  repeat:'The passwords don’t match. Try again.',
  incorrect:'Check your username and password and try again.',
  recovery_code:'Check the username and recovery code. A used or replaced code can’t be used again.',
  taken:'That username is taken. Choose another one or sign in.',
  signed_out:'This session ended. Sign in again to reconnect your library.',
  other_tabs:'Close the other Watchlater tabs, then try again.',
  conflict:'The same information changed on two devices. Review the changes before syncing.',
  account_changed:'A different account is active. Sign in again before syncing.',
  rate:'Too many attempts. Give it a minute and try again.',
  schema:'This version can’t read the library. Update Watchlater and try again.',
  invalid_backup:'This file isn’t a valid .mvsbackup file. Your library hasn’t changed.',
  unlock:'Check the backup password or try another copy of the file.',
  version:'This backup needs a newer version of Watchlater.',
  changed:'Your account changed during the preview. Open the backup and check the preview again.',
  busy:'There are other changes in progress. Wait for them to finish and try again.',
  interrupted:'The transfer stopped. Reconnect and try again.',
  upload_stopped:'Upload stopped. This backup wasn’t applied.',
  full:'Your encrypted library exceeds the 192 MB storage limit. Export a copy and free up space.',
  verification:'The upload couldn’t be verified. Keep your backup file and reconnect to check your account.',
  format:'Couldn’t verify the encrypted data. Keep your local copy and try reconnecting.',
  storage:'Couldn’t save on this device. Check available space and allow website data.',
  device_storage:'This device can’t store the library key. Allow website data and check available space, or open Watchlater in a current browser.',
  QuotaExceededError:'This device is out of space. Keep your backup, free up space and try again.',
  unavailable:'Couldn’t reach Watchlater. Check your connection and try again.',
  reader_disabled:'Connect Reader in Settings to use this action.',
  file:'Choose a .mvsbackup file.',
  already_reviewed:'This request was reviewed elsewhere. Reopen the inbox to refresh.',
  grant_limit:'Remove an existing key before creating another. Each account can have eight active keys.',
  oauth_request:'The connection request is invalid. Restart the connection from your MCP client with PKCE enabled.',
  oauth_expired:'This approval expired or was already used. Restart the connection from your MCP client.',
  publication_pending:'Wait for your library to finish syncing and try again.',
  index_size:'This selection is too large to publish. Use a smaller list or share fewer sections.',
  no_timing:'Choose a video with timestamped captions.',
  too_many:'Choose fewer videos for a single export.',
  stale_video:'This video changed after the proposal. Decline this request and ask for a new one.',
  stale_list:'This list was renamed or removed. Decline the request and ask for a new one.',
  timestamps:'Check the transcript timestamps. They need to be in playback order.',
  too_long:'This transcript is too long. Use at most one million characters of text.',
  empty_transcript:'Paste text or choose a file with captions.',
  captions_pending:'Wait for the extension to finish reading captions.',
  captions_changed:'These captions are for a different video. Read captions for the new link or clear the text.',
  video_url:'Use a link to a YouTube video, Short or live stream.',
  video_changed:'This video has changed. Open it again from your library.',
  note_changed:'This Scratchpad changed elsewhere. Copy your draft before reloading.',
  open_dialog:'Finish or close the current dialog first.',
  channel_id:'Use a YouTube channel link, a UC channel ID or a valid @handle.',
  duplicate_channel:'This list already includes the channel. Check your lists and try again.',
  channel_key:'Add a YouTube Data API key in Web connections, or paste a /channel/ link.',
  empty_section:'Nothing to show here yet. Add a video or a summary to get started.',
  interrupted_jobs:'Finish your current summary or chat before replacing the library.',
  confirmation:'Enter your username exactly to confirm.'
};
export const explain=error=>messages[error?.name]||messages[error?.code]||messages[error?.message]||
  (navigator.onLine===false?messages.offline:messages.unavailable);
export function dialog(title,text) {
  const root=node('dialog',undefined,'wl-dialog');
  const form=node('form'), head=node('header');
  form.method='post';
  const heading=node('h2',title);
  heading.id='heading-'+crypto.randomUUID();
  root.setAttribute('aria-labelledby',heading.id);
  const close=action('×',()=>root.close(),'wl-close');
  close.ariaLabel='Close';
  head.append(heading,close);
  const body=node('div',undefined,'wl-stack');
  if (text) body.append(node('p',text,'wl-muted'));
  const message=node('p','','wl-error');
  message.setAttribute('role','alert');
  const footer=node('footer');
  form.append(head,body,message,footer);
  root.append(form);
  document.body.append(root);
  root.addEventListener('close',()=>root.remove(),{once:true});
  root.addEventListener('keydown',event=>{
    // A search field filters the preview. Return must never implicitly
    // submit an import or write an unencrypted file to Downloads.
    if (event.key==='Enter' && event.target.type==='search' && !event.isComposing) event.preventDefault();
    event.stopPropagation();
  });
  const submit=node('button',undefined,'wl-primary');
  submit.type='submit';
  let callback,busy=false;
  const setAction=(name,fn,danger=false)=>{
    submit.textContent=name;
    submit.classList.toggle('wl-danger',danger);
    callback=fn;
    footer.replaceChildren(action('Cancel',()=>root.close()),submit);
  };
  const run=async fn=>{
    if (busy) return;
    message.textContent='';
    busy=true;
    const enabled=[...form.querySelectorAll('button:enabled,input:enabled,textarea:enabled,select:enabled')];
    const previous=submit.textContent;
    enabled.forEach(el=>el.disabled=true);
    form.setAttribute('aria-busy','true');
    submit.textContent='Working…';
    try { return await fn(); }
    catch (error) { message.textContent=explain(error); }
    finally {
      if (submit.textContent==='Working…') submit.textContent=previous;
      form.removeAttribute('aria-busy');
      enabled.forEach(el=>el.disabled=false);
      busy=false;
    }
  };
  form.onsubmit=e=>{e.preventDefault(); if (callback && !submit.disabled) void run(callback);};
  root.oncancel=e=>{if(busy) e.preventDefault();};
  const field=(title,type='password',autocomplete='off')=>{
    const label=node('label',title);
    const input=node('input');
    input.required=true;
    input.type=type;
    input.autocomplete=autocomplete;
    if (type==='password') input.maxLength=1024;
    label.append(input);
    body.append(label);
    return input;
  };
  const show=()=>{root.showModal();(body.querySelector('input:enabled')||close).focus();};
  return {root,form,body,message,footer,submit,show,field,setAction,run,heading};
}
export function buttonRow(container,title,note,button) {
  const row=node('div',undefined,'wl-row'), copy=node('div');
  copy.append(node('strong',title),node('p',note,'wl-muted'));
  row.append(copy,button);
  container.append(row);
  return row;
}
export function warn(root,message) {
  root.textContent=message;
  root.setAttribute('role','alert');
}

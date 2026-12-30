import {api,problem} from './api.mjs';
import {action,dialog} from './ui.mjs';

const channelID=/^UC[\w-]{22}$/;
export function channelReference(value) {
  let text=value.trim();
  if (channelID.test(text)) return {id:text};
  if (!text.startsWith('@')) {
    let url;
    try {url=new URL(text);}
    catch {return;}
    if (url.protocol!=='https:'||url.username||url.password||url.port||
        !/^(www\.|m\.)?youtube\.com$/.test(url.hostname)) return;
    const parts=url.pathname.split('/').filter(Boolean);
    if (parts[0]==='channel' && channelID.test(parts[1])) return {id:parts[1]};
    try {text=decodeURIComponent(parts[0]||'');} catch {return;}
  }
  if (/^@[\p{L}\p{N}\p{M}._·-]{1,90}$/u.test(text)) return {handle:text};
}
export function addChannel(app,list,save) {
  const d=dialog('Add channel','Paste a YouTube channel link, channel ID or @handle. Handles need a YouTube Data API key. Channel IDs work without a key.');
  const input=d.field('YouTube channel','text');
  input.placeholder='https://www.youtube.com/channel/UC…';
  input.autocapitalize='off';
  input.maxLength=500;
  const name=d.field('Display name (optional)','text');
  name.required=false;
  name.maxLength=160;
  const set=action('Web connections',app.actions.connections,'wl-link');
  d.body.append(set);
  d.setAction('Add to list',async()=>{
    const ref=channelReference(input.value);
    if (!ref) throw problem('channel_id');
    let {id,handle}=ref, title;
    if (handle) {
      const {youtube:key}=await app.store.personal.get('youtube');
      if (!key) throw problem('channel_key');
      const result=await api('channels',{handle,key},app.account);
      const found=result.items?.[0];
      id=found?.id;
      title=found?.snippet?.title;
    }
    if (!channelID.test(id)) throw problem('channel_id');
    const channel={id,name:name.value.trim()||title||handle||id,url:'https://www.youtube.com/channel/'+id};
    if (handle) channel.handle=handle;
    if (list.channels?.some(entry=>entry.id===id) || !await save(channel)) throw problem('duplicate_channel');
    d.root.close();
    app.toast('Added '+channel.name+' to '+list.name);
  });
  d.show();
}

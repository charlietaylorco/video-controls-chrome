import {operation,validate} from './operations.mjs';
import {publisher} from './publication.mjs';
import {sectionChoices} from './exports.mjs';
import {dialog,node,buttonRow,action,explain} from './ui.mjs';
import {problem,api as accountRequest} from './api.mjs';
import {queueVideo} from './library-edits.mjs';

function describe({name,params,listName}) {
  if (name==='propose_note') return 'Append to Scratchpad\n'+params.text;
  if (name==='propose_save') return 'Save video\n'+(params.title?params.title+'\n':'')+params.url;
  if (name==='propose_update') return [
    params.watched===true?'Mark watched':params.watched===false?'Mark unwatched':'',
    params.archived===true?'Archive':params.archived===false?'Restore from Archive':'',
    params.rating!==undefined?(params.rating?'Set rating to '+params.rating:'Clear rating'):''
  ].filter(Boolean).join(' · ');
  if (name==='propose_queue') return {first:'Move to the front of the queue',last:'Move to the end of the queue',remove:'Remove from the queue'}[params.position];
  if (name==='propose_takeaway') return 'Add takeaway\n'+params.text;
  if (name==='propose_membership') return (params.add?'Add to list':'Remove from list')+'\n'+listName;
  throw problem('invalid');
}
async function apply(app,command) {
  const {name,params,savedAt}=command.data;
  const op=operation(name);
  if (!op?.write) throw problem('invalid');
  validate(op,params);
  if (name==='propose_save') {
    const result=await app.videos.save(params.url,{name:params.title});
    if (!result.ok) throw problem(result.error);
    return;
  }
  const row=await app.db(params.id);
  if (!row || new Date(row.savedAt).toISOString()!==savedAt) throw problem('stale_video');
  const doEdit=async(type,extra)=>{
    const result=await app.library({type:'luna-'+type,pageUrl:row.videoUrl,job:row.job,...extra});
    if (!result.ok) throw problem(result.error||'stale_video');
  };
  if (name==='propose_note') {
    const {text,revision}=await app.db.sidebar(row.id);
    const note=params.text.trim();
    if (text===note||text.endsWith('\n\n'+note)) return;
    await doEdit('scratchpad',{savedAt:row.savedAt,editor:command.id,sequence:1,revision,text:[text,note].filter(Boolean).join('\n\n')});
  } else if (name==='propose_takeaway') {
    await doEdit('takeaway',{action:'save',videoId:row.id,text:params.text,point:-1});
  } else if (name==='propose_update') {
    const {watched,archived,rating}=params;
    await doEdit('update',{savedAt:row.savedAt,watched,archived,rating});
  } else if (name==='propose_queue') {
    await queueVideo(app,row,params.position);
  } else if (name==='propose_membership') {
    const {lists}=await app.db.library();
    const target=lists.find(l=>l.id===params.listId);
    if (!target||target.name!==command.data.listName) throw problem('stale_list');
    await doEdit('membership',{listId:params.listId,add:params.add});
  }
}
function link(text,url,download=false) {
  const el=node('a',text);
  el.href=url;
  el.target='_blank';
  el.rel='noopener';
  if (download) el.download=url.split('/').at(-1);
  return el;
}
function clipboard(d,value) {
  const button=action('Copy',async()=>{
    try {
      await navigator.clipboard.writeText(value);
      button.textContent='Copied';
    } catch {d.message.textContent='Select the full text and copy it manually.';}
  });
  return button;
}
function choice(label,options) {
  const el=node('label',label),input=node('select');
  for (const [value,name] of options) input.add(new Option(name,value));
  el.append(input);
  return {el,input};
}
export function agents(app) {
  const api=publisher(app);
  const indicator=action('Requests',()=>inbox(),'wl-inbox');
  indicator.hidden=true;
  document.querySelector('.wl-sync').before(indicator);
  function observe(status) {
    indicator.hidden=!status?.inbox;
    indicator.textContent=status?.inbox+' to review';
    if (status?.unpublished) void api.update().catch(error=>{
      if (error.code!=='changed') app.toast('Agent updates paused. Open Agents & API to retry.');
    });
  }
  async function review(command,refresh) {
    const {params}=command.data;
    const row=params.id&&await app.db(params.id);
    const d=dialog(command.label,row?.title||params.id||'Proposed save');
    d.body.append(node('p',describe(command.data),'wl-diff wl-callout'),node('p',
      'Sent '+new Date(command.created).toLocaleString()+'. Only approve changes you recognise.','wl-muted'));
    async function decide(approve) {
      if (approve) {
        await app.sync.sync();
        await api.claim(command.id);
        await apply(app,command);
        await app.sync.sync();
        if ((await app.store.status()).pending) throw problem('busy');
      }
      await api.finish(command.id,approve?'accepted':'declined');
      d.root.close();
      await refresh();
      await app.sync.sync();
    }
    d.setAction('Approve change',()=>decide(true));
    d.footer.firstElementChild.replaceWith(action('Decline',()=>d.run(()=>decide(false)),'wl-critical'));
    d.show();
  }
  function inbox() {
    const d=dialog('Agent requests');
    async function refresh() {
      const commands=await api.inbox();
      d.body.replaceChildren();
      if (!commands.length) d.body.append(node('p','No requests to review.','wl-muted'));
      for(const command of commands) {
        const title=command.label+' · '+new Date(command.created).toLocaleDateString();
        buttonRow(d.body,title,describe(command.data).split('\n')[0],action('Review',()=>review(command,refresh)));
      }
    }
    d.show();
    void d.run(refresh);
  }
  const consent=data=>accountRequest('consent',data,app.account);
  async function connect(query) {
    try {
      const [request,{lists}]=await Promise.all([consent({action:'begin',query}),app.db.library()]);
      create(null,lists,request);
    } catch (error) {
      dialog('Can’t connect this app',explain(error)).show();
    }
  }
  function create(refresh,lists,request) {
    const d=dialog(request?'Connect to @'+app.account.name+'?':'New agent key',
      'Choose what the agent can read. Only those sections are published in a separate encrypted copy. Watchlater opens that copy during authorised API calls.');
    d.root.classList.add('wl-export');
    if (request) {
      const info=node('div',undefined,'wl-callout wl-consent');
      // Never turn client-supplied metadata into HTML, a link, or an image.
      const who=node('strong');
      who.append(node('bdi',request.clientName));
      info.append(who,node('p',request.clientDomain?'Published by '+request.clientDomain:
        'This app registered itself. Its name is unverified.'));
      const callback=node('p','Access will go to ');
      callback.append(node('strong',request.redirectHost));
      info.append(callback);
      if (request.redirectIsLoopback) info.append(node('strong','This is a local app. Only continue if you started this connection on this computer.'));
      info.append(node('p','The app can access your selection while you’re away, until the connection expires or you revoke it.'));
      d.body.prepend(info);
    }
    const label=d.field(request?'Connection name':'Key name','text');
    label.maxLength=64;
    label.placeholder='Research assistant';
    if (request) label.value=request.clientName.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,64);
    const target=choice('Library access',[['','All videos'],...lists.filter(l=>/^[\w-]{1,80}$/.test(l.id)).map(l=>[l.id,l.name])]);
    const days=choice('Expires in',[[30,'30 days'],[7,'7 days'],[1,'1 day'],...(request?[]:[[90,'90 days'],[365,'1 year']])]);
    const controls=node('div',undefined,'wl-sections');
    controls.append(target.el,days.el);
    const choices=sectionChoices(request?[]:['summaries'],Boolean(document.body.dataset.ios));
    d.body.append(controls,node('strong','Read with video details'),
      node('p','Video details include titles, links, channels, dates, categories, ratings and watch status. Playback positions and times require viewing history.','wl-muted'),choices.root);
    const changes=node('details');
    changes.append(node('summary','Allow proposals for your review'));
    const enabled=[];
    for (const [name,title] of [['videos:write','Save, rate, archive or mark watched'],['notes:append','Append to Scratchpad'],
          ['queue:write','Update queue'],['takeaways:write','Save takeaways'],
          ['lists:write','Add to or remove from lists (requires Lists & queue)']]) {
      const input=node('input');
      input.type='checkbox';
      input.value=name;
      const row=node('label',title,'wl-check');
      row.prepend(input);
      changes.append(row);
      enabled.push(input);
    }
    changes.append(node('p','You approve each request before anything changes.','wl-muted'));
    const memberships=enabled.find(el=>el.value==='lists:write');
    const listsRead=choices.checks.find(el=>el.value==='lists');
    const allowLists=()=>{
      memberships.disabled=!listsRead.checked;
      if (memberships.disabled) memberships.checked=false;
    };
    listsRead.addEventListener('change',allowLists);
    allowLists();
    target.input.onchange=()=>{changes.hidden=Boolean(target.input.value);};
    d.body.append(changes);
    const password=d.field('Confirm account password','password','current-password');
    let answered=false;
    d.setAction(request?'Allow access':'Create key',async()=>{
      const scopes=['videos:read',...choices.values().map(name=>name+':read'),
        ...(target.input.value?[]:enabled.filter(el=>el.checked).map(el=>el.value))];
      const {token,id}=await api.issue({scopes,label:label.value.trim(),list:target.input.value||null,days:Number(days.input.value),oauth:!!request},password.value);
      password.value='';
      if (request) {
        try {
          await api.prepare(id);
          const {redirectTo}=await consent({action:'approve',handle:request.handle,key:token});
          answered=true;
          location.replace(redirectTo);
        } catch(error) {
          await api.revoke(id).catch(()=>{});
          throw error;
        }
        return;
      }
      d.heading.textContent='Save your agent key';
      const output=node('textarea');
      output.ariaLabel='Agent key';
      output.rows=4;
      output.value=token;
      output.readOnly=true;
      output.spellcheck=false;
      const progress=node('p','Preparing your library…','wl-muted');
      d.body.replaceChildren(node('p','You’ll see this key once. Store it in your agent’s secret manager. Anyone with it has the access you selected.','wl-callout'),output,progress);
      d.footer.replaceChildren(clipboard(d,token),action('Done',()=>d.root.close(),'wl-primary'));
      d.form.onsubmit=e=>e.preventDefault();
      d.root.addEventListener('close',()=>{output.value='';void refresh();});
      try {
        await api.prepare(id);
        progress.textContent='Ready. Use the key as a Bearer token or set WATCHLATER_TOKEN for the local launcher.';
      } catch(error) {progress.textContent='Key created. Reconnect and refresh the agent library. '+explain(error);}
    });
    if (request) {
      d.footer.firstElementChild.textContent='Deny';
      d.root.addEventListener('close',async()=>{
        if (answered) return;
        try {
          const {redirectTo}=await consent({action:'deny',handle:request.handle});
          location.replace(redirectTo);
        } catch { app.toast('No access granted. You can close this tab.'); }
      },{once:true});
    }
    d.show();
  }
  function open() {
    const d=dialog('Agents & API','Connect an assistant or script to a scoped copy of your library. Read-only by default. Revoke keys here at any time.');
    const top=node('div',undefined,'wl-inline');
    const endpoint=node('code',location.origin+'/mcp');
    const base=node('div',undefined,'wl-endpoint');
    base.append(endpoint,clipboard(d,endpoint.textContent));
    const connections=node('div',undefined,'wl-stack');
    const links=node('div',undefined,'wl-inline');
    links.append(link('Setup guide','/agents.html'),link('OpenAPI','/openapi.json'),link('Download CLI','/watchlater.mjs',true),
      link('Download stdio launcher','/watchlater-mcp.mjs',true));
    d.body.append(node('strong','Remote MCP endpoint'),base,links,top,connections);
    async function refresh() {
      const [{grants,head},{lists}]=await Promise.all([api.list(),app.db.library()]);
      top.replaceChildren(action('New agent key',()=>create(refresh,lists),'wl-primary'),action('Review requests',inbox));
      connections.replaceChildren();
      if (!grants.length) connections.append(node('p','No active keys.','wl-muted'));
      for(const grant of grants) {
        const expires=new Date(grant.expires).toLocaleDateString(), last=grant.used?new Date(grant.used).toLocaleString():'Never';
        const active=grant.revision===head;
        const details=node('details');
        details.append(node('summary',grant.label+' · '+(active?grant.count+' videos':'Update pending')),
          node('p',(grant.oauth?'OAuth connection':'Agent key')+' · '+
            (grant.list?'List · '+(lists.find(list=>list.id===grant.list)?.name||'Unavailable'):'All videos'),'wl-muted'),
          node('p','Expires '+expires+' · Last used '+last,'wl-muted'),
          node('p',grant.scopes.join(' · '),'wl-muted'));
        const revoke=action('Revoke',()=>{
          const confirm=dialog('Revoke '+grant.label+'?','This removes the published copy and all pending requests for the key.');
          confirm.setAction('Revoke key',async()=>{
            await api.revoke(grant.id);
            confirm.root.close();
            await refresh();
            await app.sync.sync();
          },true);
          confirm.show();
        },'wl-critical');
        const controls=node('div',undefined,'wl-inline');
        controls.append(revoke);
        if(!active) controls.append(action('Retry update',()=>d.run(async()=>{await app.sync.sync();await api.update();await refresh();})));
        details.append(controls);
        connections.append(details);
      }
    }
    d.show();
    void d.run(refresh);
  }
  return {open,observe,inbox,api,connect};
}

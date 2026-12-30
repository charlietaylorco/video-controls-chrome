(()=>{
  const ext=globalThis.browser||chrome, local=ext.storage.local;
  const $=selector=>document.querySelector(selector);
  const native=async (action,values={})=>{
    const response=await ext.runtime.sendNativeMessage('co.charlietaylor.watchlater',{action,...values});
    if (response?.error) throw Error(response.error);
    if (!response) throw Error('Open Watchlater and try again.');
    return response;
  };
  const note=(text,error=false)=>{
    $('#message').textContent=text;
    $('#message').dataset.error=String(error);
  };
  const save=async values=>{
    try {
      await local.set(values);
      note('Saved in Safari.');
    } catch {note('Couldn’t update Safari settings.',true);}
  };
  function render(data) {
    const options=MVSPlayback.settings(data);
    $('#step').value=options.adjustmentStep;
    $('#hover').checked=options.hoverPreviewEnabled;
    $('#visible').checked=data.showSafariControls!==false;
    $('#focus').checked=data.ytListsHideFeedVideos===true;
    $('#limit').value=data.ytListsFeedRevealDailyLimit??3;
    const minutes=data.ytListsFeedRevealDayEndMinutes??120;
    $('#reset').value=[Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,'0')).join(':');
  }
  function showSpeed(value) {
    $('#no-video').hidden=Number.isFinite(value);
    $('#speeds').hidden=!Number.isFinite(value);
    if (!Number.isFinite(value)) return;
    $('output').textContent='Current speed '+Number(value.toFixed(2))+'×';
    for (const button of document.querySelectorAll('[data-rate]'))
      button.setAttribute('aria-pressed',String(+button.dataset.rate===value));
  }
  function video(url) {
    const match=MVSReaderCore.canonical(url)||MVSReaderCore.youtubeEmbed(url);
    const id=match && new URL(match).searchParams.get('v');
    return /^[\w-]{11}$/.test(id||'')?id:null;
  }
  const changed='The video changed. Reopen Watchlater in Safari.';
  function transcript(tab,id,checkTab) {
    const section=$('#transcript'), info=$('#transcript-info'), text=$('#preview'), copy=$('#copy-text');
    let revision=0;
    section.ontoggle=async()=>{
      const current=++revision;
      text.hidden=copy.hidden=true;
      text.value='';
      if (!section.open) return;
      info.textContent='Reading the open transcript…';
      try {
        await checkTab();
        const reply=await ext.tabs.sendMessage(tab.id,{type:'watchlater-transcript',video:id},{frameId:0});
        await checkTab();
        if (revision!==current) return;
        if (reply?.error==='changed') return info.textContent=changed;
        if (reply?.error==='large') return info.textContent='This transcript is too long. Import a shorter selection in Watchlater.';
        if (reply?.id!==id || typeof reply.text!=='string' || !reply.text)
          return info.textContent='Open Show transcript on YouTube, then reopen this preview. Only loaded captions can be copied.';
        text.value=reply.text;
        info.textContent=reply.count.toLocaleString()+' loaded lines. Check the first and last timestamps before copying.';
        text.hidden=copy.hidden=false;
      } catch(error) {
        if (revision===current) info.textContent=error.message===changed?changed:
          'Allow Watchlater on YouTube and reload the video, then open its transcript.';
      }
    };
    copy.onclick=async()=>{
      try {
        await navigator.clipboard.writeText(text.value);
        info.textContent='Copied. Paste into Add video or Edit transcript in Watchlater.';
      } catch {
        text.focus();
        text.select();
        info.textContent='Choose Copy, then paste the text into Watchlater.';
      }
    };
  }
  async function init() {
    const [tab]=await ext.tabs.query({active:true,currentWindow:true});
    render(await local.get(null));
    for (const [selector,field] of [['#hover','hoverPreviewEnabled'],['#focus','ytListsHideFeedVideos'],['#visible','showSafariControls']])
      $(selector).onchange=event=>save({[field]:event.target.checked});
    $('#step').onchange=event=>{
      const value=MVSPlayback.normalize('adjustmentStep',event.target.valueAsNumber);
      event.target.value=value;
      void save({adjustmentStep:value});
    };
    $('#limit').onchange=event=>{
      const value=Math.round(Math.max(0,Math.min(100,event.target.valueAsNumber||0)));
      event.target.value=value;
      void save({ytListsFeedRevealDailyLimit:value});
    };
    $('#reset').onchange=event=>{
      if (event.target.value) void save({ytListsFeedRevealDayEndMinutes:Math.floor(event.target.valueAsNumber/60000)});
    };
    const command=async message=>{
      try {
        const response=await ext.tabs.sendMessage(tab.id,{type:'watchlater-speed',...message},{frameId:0});
        showSpeed(response?.speed);
        if (response?.blocked) note('This player did not accept the speed.',true);
      } catch {showSpeed();}
    };
    if (tab?.id!=null) void command({});
    $('#speeds').onclick=event=>{
      const {step,rate}=event.target.dataset;
      if (step||rate) void command(rate?{rate:+rate}:{step:+step});
    };
    const id=video(tab?.url);
    const checkTab=async()=>{
      const [active]=await ext.tabs.query({active:true,currentWindow:true});
      if (tab.id!==active?.id||video(active?.url)!==id) throw Error(changed);
    };
    if (id) {
      $('#current').hidden=false;
      $('#title').textContent=tab.title||'YouTube video';
      transcript(tab,id,checkTab);
    }
    let user;
    try {user=await native('destination');}
    catch {
      if (id) $('#save-info').textContent='Open Watchlater and sign in to save this video.';
      return note('Sign in to Watchlater to copy your playback settings.');
    }
    if (!user?.id||!user?.name) return;
    if (id) {
      $('#save').textContent='Save to @'+user.name;
      $('#save').disabled=false;
      $('#save').onclick=async()=>{
        $('#save').disabled=true;
        try {
          await checkTab();
          const receipt=await native('save',{account:user.id,video:id});
          if (receipt.saved!==id) throw Error('Couldn’t queue this video.');
          $('#save').textContent='Queued for @'+user.name;
          $('#save-info').textContent='The next time you open Watchlater, this link will be saved without a summary.';
        } catch(error) {
          $('#save').disabled=false;
          $('#save-info').textContent=error.message;
        }
      };
    }
    $('#copy').disabled=false;
    $('#copy').onclick=async()=>{
      try {
        const response=await native('preferences',{account:user.id});
        const data=JSON.parse(response.preferences);
        const playback=MVSPlayback.settings(data);
        const values={hoverPreviewEnabled:playback.hoverPreviewEnabled,ytListsHideFeedVideos:data.ytListsHideFeedVideos===true,
          ytListsFeedRevealDailyLimit:data.ytListsFeedRevealDailyLimit??3,ytListsFeedRevealDayEndMinutes:data.ytListsFeedRevealDayEndMinutes??120};
        for (const key of Object.keys(MVSPlayback.numeric)) values[key]=playback[key];
        await local.set(values);
        render(await local.get(null));
        note('Copied playback and Focus settings from @'+user.name+'.');
      } catch {note('Open Watchlater to refresh your settings, then try again.',true);}
    };
  }
  init().catch(()=>note('Open Safari on a website and try again.',true));
})();

// Playback stays on the page. This script has no native messaging, account
// access or network activity, and never forwards a site's messages.
(()=>{
  const ext=globalThis.browser||chrome;
  const playback=MVSPlayback.createController();
  let raw={},settings=MVSPlayback.settings(),bands=MVSPlayback.bands(settings);
  let video,hide,layout,expanded=false,visible=false;
  const host=document.createElement('div');
  const root=host.attachShadow({mode:'closed'});
  const style=document.createElement('style');
  style.textContent=[
    ':host {all:initial!important;position:fixed!important;z-index:2147483646!important;max-width:calc(100vw - 12px)!important;',
    'top:var(--wl-y,6px)!important;left:var(--wl-x,6px)!important;',
    'color:#f8f9fb!important;font:600 14px/1.2 system-ui,sans-serif!important;color-scheme:dark!important}',
    'section{display:flex;align-items:center;gap:2px;flex-wrap:wrap;background:#141517f0;padding:4px;border-radius:14px;',
    'box-shadow:0 3px 20px #0004;border:1px solid #ffffff30;backdrop-filter:blur(20px)}',
    'button{font:inherit;color:inherit;min-height:38px;min-width:37px;border:0;border-radius:10px;background:transparent;',
    'padding:4px 8px;touch-action:manipulation;cursor:pointer;font-variant-numeric:tabular-nums}',
    'button:hover,button:focus-visible,button[aria-pressed=true]{color:white;background:#ffffff30}',
    'button:disabled{opacity:.5} button[data-command=display]{min-width:47px}',
    'button[data-command=decrease],button[data-command=increase]{font-size:18px}',
    'section:not(.open)>button:not([data-command=display]),[hidden]{display:none!important}',
    'output{position:absolute;inset:auto auto -32px 0;white-space:nowrap;font-size:12px;padding:5px 9px;background:#141517f0;border-radius:9px}',
    '@media (pointer:coarse){button{min-height:42px;min-width:40px}}'
  ].join('');
  const panel=document.createElement('section');
  panel.setAttribute('role','group');
  panel.setAttribute('aria-label','Watchlater video controls');
  const buttons={};
  for (const [command,text,label] of [['display','1×','Playback speed'],['decrease','−','Slower'],
      ['1','1×'],['2','2×'],['3','3×'],['increase','+','Faster'],['pip','PiP','Picture in Picture']]) {
    const button=buttons[command]=document.createElement('button');
    button.type='button';
    button.dataset.command=command;
    button.textContent=text;
    if (label) button.setAttribute('aria-label',label);
    panel.append(button);
  }
  const alert=document.createElement('output');
  alert.hidden=true;
  panel.append(alert);
  root.append(style,panel);
  function settingsChanged() {
    settings=MVSPlayback.settings(raw);
    bands=MVSPlayback.bands(settings);
    if (!settings.hoverPreviewEnabled) playback.stop();
    if (raw.showSafariControls===false) hidePlayer();
    else if (visible) draw();
  }
  ext.storage.local.get([...MVSPlayback.keys,'showSafariControls']).then(data=>{raw=data;settingsChanged();}).catch(()=>{});
  ext.storage.onChanged.addListener((changes,area)=>{
    if (area!=='local') return;
    for (const [key,entry] of Object.entries(changes)) raw[key]=entry.newValue;
    settingsChanged();
  });
  function usable(v) {
    if (!(v instanceof HTMLVideoElement)||!v.isConnected) return false;
    const r=v.getBoundingClientRect();
    return r.width>=130 && r.height>=70 && r.bottom>0 && r.right>0 && r.top<innerHeight && r.left<innerWidth;
  }
  function best() {
    if (usable(video)) return video;
    const size=v=>v.clientWidth*v.clientHeight;
    return [...document.querySelectorAll('video')].filter(usable).sort((a,b)=>Number(a.paused)-Number(b.paused)||size(b)-size(a))[0];
  }
  function place() {
    layout=undefined;
    if (!visible) return;
    if (!usable(video)||document.fullscreenElement===video||document.hidden) return hidePlayer();
    const r=video.getBoundingClientRect();
    const y=Math.max(6,Math.min(innerHeight-host.offsetHeight-6,r.top+9));
    const x=Math.max(6,Math.min(innerWidth-host.offsetWidth-6,r.left+9));
    host.style.setProperty('--wl-y',Math.floor(y)+'px','important');
    host.style.setProperty('--wl-x',Math.floor(x)+'px','important');
  }
  function resize() {if (visible&&!layout) layout=requestAnimationFrame(place);}
  const observer=new ResizeObserver(resize);
  function idle() {
    clearTimeout(hide);
    if (settings.overlayIdleHideDelay>0) hide=setTimeout(()=>{
      if (root.activeElement?.matches(':focus-visible')||panel.matches(':hover')&&matchMedia('(hover:hover)').matches) return;
      hidePlayer();
    },settings.overlayIdleHideDelay*1000);
  }
  function hidePlayer() {
    clearTimeout(hide);
    playback.stop();
    host.remove();
    observer.disconnect();
    visible=expanded=false;
    alert.hidden=true;
  }
  function draw() {
    if (!video) return;
    const rate=playback.base(video);
    buttons.display.textContent=Number(rate.toFixed(2))+'×';
    buttons.display.setAttribute('aria-label','Playback speed '+buttons.display.textContent);
    buttons.display.setAttribute('aria-expanded',String(expanded));
    panel.classList.toggle('open',expanded);
    for (const speed of [1,2,3]) buttons[speed].setAttribute('aria-pressed',String(rate===speed));
    buttons.decrease.disabled=rate<=.01;
    buttons.increase.disabled=rate>=16;
    buttons.pip.hidden=!(document.pictureInPictureEnabled&&video.requestPictureInPicture&&!video.disablePictureInPicture ||
      video.webkitSupportsPresentationMode?.('picture-in-picture'));
    resize();
  }
  function show(next) {
    if (video!==next) {
      hidePlayer();
      video=next;
    }
    if (!usable(video)||raw.showSafariControls===false) return;
    const parent=document.fullscreenElement||document.documentElement;
    if (parent===video) return;
    if (host.parentElement!==parent) parent.append(host);
    visible=true;
    observer.observe(video);
    draw();
    place();
    idle();
  }
  function feedback(value) {
    alert.hidden=!value;
    alert.textContent=value||'';
  }
  function setSpeed(next,value) {
    const success=playback.apply(next,value);
    show(next);
    feedback(success?'':'Speed unavailable');
    return {speed:playback.base(next),blocked:!success};
  }
  async function picture() {
    try {
      if (document.pictureInPictureElement===video) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled && video.requestPictureInPicture && !video.disablePictureInPicture)
        await video.requestPictureInPicture();
      else video.webkitSetPresentationMode(video.webkitPresentationMode==='picture-in-picture'?'inline':'picture-in-picture');
      hidePlayer();
    } catch {feedback('Picture in Picture unavailable');}
  }
  panel.addEventListener('click',event=>{
    const command=event.target.dataset.command;
    if (!video||!command||!event.isTrusted) return;
    event.stopPropagation();
    if (command==='display') {expanded=!expanded;draw();idle();return;}
    if (command==='pip') {void picture();return;}
    const direction=command==='increase'?1:command==='decrease'?-1:0;
    setSpeed(video,direction?playback.base(video)+direction*settings.adjustmentStep:Number(command));
  });
  panel.addEventListener('pointerenter',()=>{playback.stop();feedback('');draw();});
  panel.addEventListener('pointerleave',idle);
  panel.addEventListener('focusout',idle);
  ext.runtime.onMessage.addListener((message,sender,respond)=>{
    if (sender.id!==ext.runtime.id||message?.type!=='watchlater-speed') return;
    const next=best();
    if (!next) return respond({});
    const current=playback.base(next);
    if ([1,2,3].includes(message.rate)) return respond(setSpeed(next,message.rate));
    if ([1,-1].includes(message.step)) return respond(setSpeed(next,current+settings.adjustmentStep*message.step));
    respond({speed:current});
  });
  function under(event) {
    const direct=event.composedPath().find(node=>node instanceof HTMLVideoElement);
    if (direct) return direct;
    if (!video || event.target===host || !usable(video)) return;
    const r=video.getBoundingClientRect();
    if (event.clientX>=r.left&&event.clientX<=r.right&&event.clientY>=r.top&&event.clientY<=r.bottom) return video;
  }
  document.addEventListener('pointermove',event=>{
    if (event.pointerType!=='mouse'||event.buttons||event.target===host) return;
    const next=under(event);
    if (!next) {playback.stop();feedback('');return;}
    show(next);
    if (!settings.hoverPreviewEnabled || raw.showSafariControls===false || !usable(next)) return;
    const rect=next.getBoundingClientRect();
    const speed=MVSPlayback.rateAt(bands,(event.clientX-rect.left)/rect.width);
    if (speed && event.clientY<rect.bottom-48) playback.start(next,speed);
    else playback.stop();
    feedback(playback.current(next)?'Preview '+next.playbackRate+'×':'');
    draw();
  },true);
  document.addEventListener('pointerup',event=>{
    if (event.target===host) return;
    const target=under(event);
    if (target) show(target);
    else hidePlayer();
  },true);
  for(const type of ['playing','play','loadedmetadata']) document.addEventListener(type,event=>{
    if (usable(event.target)&&(type!=='loadedmetadata'||!video)) show(event.target);
  },true);
  document.addEventListener('ratechange',event=>{
    if (event.target===video && visible) draw();
  },true);
  document.addEventListener('keydown',event=>{
    if (event.key==='Escape' && visible) {hidePlayer();return;}
    if (event.metaKey||event.ctrlKey||event.altKey||!event.shiftKey ||
      event.composedPath().some(n=>n instanceof Element && (n.isContentEditable||n.matches('input,select,textarea,[role=textbox]')))) return;
    const direction=event.code==='Period'?1:event.code==='Comma'?-1:0;
    const target=direction&&best();
    if (!target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setSpeed(target,playback.base(target)+direction*.25);
  },true);
  addEventListener('scroll',resize,true);
  addEventListener('resize',resize);
  document.addEventListener('fullscreenchange',()=>{if (usable(video)) show(video);});
  document.addEventListener('visibilitychange',()=>{if (document.hidden) hidePlayer();});
  document.addEventListener('pointerleave',()=>{playback.stop();feedback('');});
  addEventListener('blur',hidePlayer);
  addEventListener('pagehide',hidePlayer);
  const active=best();
  if (active) show(active);
})();

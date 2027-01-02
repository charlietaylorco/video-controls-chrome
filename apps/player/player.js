// All control messages are scoped to this one iframe and its expected parent.
// No YouTube script runs on the account origin.
(()=>{
  const app=location.hostname==='127.0.0.1'||location.hostname==='localhost'?
    (location.protocol==='https:'?'https://127.0.0.1:8799':'http://127.0.0.1:8797'):
    location.origin.replace('watchlater-player.','watchlater-library.');
  const query=new URL(location.href).searchParams;
  const videoId=query.get('video');
  if (!/^[\w-]{11}$/.test(videoId||'') || parent===window || new URL(document.referrer||location.href).origin!==app) return;
  const start=Math.max(0,Math.min(864000,Math.floor(Number(query.get('start'))||0)));
  const autoplay=query.get('autoplay')==='1';
  const instance=crypto.randomUUID();
  const send=(type,data={})=>parent.postMessage({type,instance,...data},app);
  const video={currentTime:start,playbackRate:1,duration:0,paused:true,ended:false,seeking:false};
  const history=MVSWatchSessionTracker(()=>video,(part,flush)=>send('summary-viewed',{part,flush}));
  const observe=type=>history.observe({target:video,type});
  let player,ready=false,played=false,state=-1,pendingRate,latest,cancelSeek,seek,started=false;
  let failed=false,tick,pip=false;
  const startup=setTimeout(fail,16000);
  const rates=()=>ready?player.getAvailablePlaybackRates()||[]:[];
  const status=(detail={})=>send('summary-playback',{playing:state===1,pip,rate:video.playbackRate,rates:rates(),duration:video.duration,...detail});
  function fail() {
    if (failed) return;
    failed=true;
    clearTimeout(startup);
    clearInterval(tick);
    cancelSeek?.('unavailable');
    if (ready && !video.ended) {
      observe('pause');
      position(true);
      history.flush();
    }
    ready=false;
    state=-1;
    status({unavailable:true});
    const seconds=played?Math.floor(video.currentTime):start;
    document.getElementById('player')?.remove();
    document.querySelector('a').href='https://www.youtube.com/watch?v='+videoId+'&t='+seconds+'s';
    document.querySelector('p').hidden=false;
    send('summary-buffering',{seconds});
  }
  function position(flush=false) {
    if (!played || video.ended || video.seeking || !(video.duration>video.currentTime)) return;
    const seconds=Math.floor(video.currentTime),fraction=video.currentTime/video.duration;
    const nearEnd=fraction>=.95,inProgress=fraction>=.05;
    if (!flush && seconds===latest?.resumeSeconds && nearEnd===latest.nearEnd && inProgress===latest.inProgress) return;
    flush=flush || (nearEnd && !latest?.nearEnd) || (inProgress && !latest?.inProgress);
    latest={resumeSeconds:seconds,resumeDuration:Math.ceil(video.duration),nearEnd,inProgress};
    send('summary-position',{...latest,flush});
  }
  function sample() {
    if (!ready) return;
    const seconds=player.getCurrentTime(),duration=player.getDuration();
    if (Number.isFinite(duration)&&duration>0) video.duration=duration;
    if (Number.isFinite(seconds)&&seconds>=0) video.currentTime=seconds;
    if (seek) seek();
    if (state===1 && !video.seeking) {
      observe('timeupdate');
      position();
    }
  }
  function rate(value) {
    if (!Number.isFinite(value)||value<.01||value>16) return;
    pendingRate=value;
    if (!ready) return;
    const values=rates();
    if (!values.length) return;
    const supported=values.reduce((a,b)=>Math.abs(a-value)<=Math.abs(b-value)?a:b);
    if (supported!==video.playbackRate) player.setPlaybackRate(supported);
    if (values.length>1) pendingRate=undefined;
  }
  function transition(next) {
    if (!ready||next===state) return;
    const previous=state;
    sample();
    state=next;
    video.paused=next!==1;
    video.ended=next===0;
    if (next===1) {
      played=true;
      started=true;
      observe('playing');
      if (pendingRate!==undefined) rate(pendingRate);
      status({watching:true,started:true});
      send('summary-buffering',{seconds:null});
      position();
    } else if (next===0 && started) {
      observe('ended');
      status({watching:false});
      started=played=false;
      latest=null;
    } else {
      observe(next===3?'waiting':'pause');
      if (previous===1||next===2) position(true);
      status({paused:next===2});
    }
  }
  function jump(seconds,play,respond) {
    if (!Number.isSafeInteger(seconds)||seconds<0) return respond('unavailable');
    if (!ready) return respond('unloaded');
    cancelSeek?.('cancelled');
    observe('seeking');
    video.seeking=true;
    const finish=result=>{
      clearTimeout(timeout);
      seek=cancelSeek=null;
      video.seeking=false;
      observe('seeked');
      if (result==='sought') position(true);
      respond(result);
    };
    const timeout=setTimeout(()=>finish('stalled'),7700);
    cancelSeek=finish;
    seek=()=>{
      if ((!play||state===1) && Math.abs(video.currentTime-seconds)<2) finish('sought');
    };
    player.seekTo(seconds,true);
    if (play) player.playVideo();
  }
  const jumps={rewind:-5,forward:5,'rewind-ten':-10,'forward-ten':10};
  const youtube='https://www.youtube.com';
  addEventListener('message',event=>{
    if (event.origin===youtube && event.data?.type==='watchlater-pip' &&
        event.source===player?.getIframe?.()?.contentWindow && typeof event.data.pip==='boolean') {
      pip=event.data.pip;
      status();
      return;
    }
    if (event.source!==parent||event.origin!==app) return;
    if (event.data?.type==='summary-queue-rate') return rate(event.data.rate);
    if (event.data?.type!=='summary-pip') return;
    const {action,digit,seconds}=event.data;
    if (['leave','return','restore'].includes(action)) {
      player?.getIframe?.()?.contentWindow?.postMessage({type:'watchlater-pip',action},youtube);
      return;
    }
    const reply=value=>event.ports[0]?.postMessage(value);
    if (action==='position') {
      if (!ready) return reply(null);
      if (!event.data.precise) return reply(Math.floor(video.currentTime));
      if (video.ended) return reply(null);
      return reply({seconds:player.getCurrentTime(),rate:state===1 && !video.seeking ? video.playbackRate : 0});
    }
    if (action==='seek'||action==='play-at') return jump(seconds,action==='play-at',reply);
    if (!ready) return;
    if (action==='pause') player.pauseVideo();
    if (action==='play') player.playVideo();
    if (action==='toggle-playback') state===1?player.pauseVideo():player.playVideo();
    if (action==='toggle-mute') player.isMuted()?player.unMute():player.mute();
    if (Object.hasOwn(jumps,action)) jump(Math.max(0,Math.floor(video.currentTime+jumps[action])),false,reply);
    if (action==='percentage'&&Number.isInteger(digit)&&digit>=0&&digit<10)
      jump(Math.floor(video.duration*digit/10),false,reply);
    if (action==='faster'||action==='slower') {
      const direction=action==='faster'?1:-1;
      const values=rates().filter(value=>direction*(value-video.playbackRate)>0);
      if (values.length) rate(direction===1?Math.min(...values):Math.max(...values));
    }
  });
  addEventListener('focus',()=>send('summary-player-focus'));
  document.addEventListener('pointerenter',()=>send('summary-player-enter'));
  document.addEventListener('visibilitychange',()=>{if(document.hidden){sample();position(true);history.flush();}});
  addEventListener('pagehide',()=>{sample();position(true);history.leave();});
  window.onYouTubeIframeAPIReady=()=>{
    if (failed) return;
    player=new YT.Player('player',{width:'100%',height:'100%',videoId,playerVars:{
      playsinline:1,rel:0,autoplay:autoplay?1:0,start,origin:location.origin,widget_referrer:app
    },events:{
      onReady(){
        if (failed) return;
        clearTimeout(startup);
        ready=true;
        sample();
        status();
        if (pendingRate!==undefined) rate(pendingRate);
        transition(player.getPlayerState());
        tick=setInterval(()=>{if(state===1||seek) sample();},400);
      },
      onStateChange:event=>transition(event.data),
      onPlaybackRateChange:event=>{
        if (!ready||!Number.isFinite(event.data)||event.data<=0) return;
        sample();
        video.playbackRate=event.data;
        observe('ratechange');
        status();
      },
      onError:fail,onAutoplayBlocked:()=>send('summary-buffering',{seconds:start})
    }});
  };
  const api=document.createElement('script');
  api.src='https://www.youtube.com/iframe_api';
  api.onerror=fail;
  document.head.append(api);
})();

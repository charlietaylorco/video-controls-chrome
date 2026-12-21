const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const positions = fs.readFileSync(path.join(root, 'summary-position.js'), 'utf8');
const speedInput = fs.readFileSync(path.join(root, 'youtube-speed-input.js'), 'utf8');
const source = fs.readFileSync(path.join(root, 'content.js'), 'utf8');
const { createController } = require('../playback-core.js');
function fixture() {
  const listeners = new Map();
  class Element {
    closest() { return this.editable ? this : null; }
    contains(node) { return node === this || node === video; }
  }
  class HTMLVideoElement extends Element {
    playbackRate = 1; isConnected = true;
    getClientRects() { return this.hidden ? [] : [{}]; }
  }
  const video = new HTMLVideoElement();
  const player = new Element(); player.querySelector = () => video;
  const document = { activeElement: null, fullscreenElement: null,
    getElementById: () => player, addEventListener(type, fn) { listeners.set(type, fn); } };
  const window = { location: new URL('https://www.youtube.com/watch?v=alpha'),
    addEventListener(type, fn, capture) { listeners.set(type, fn); if (type === 'keydown') assert.equal(capture, true); } };
  window.top = window;
  const chrome = {runtime:{id:'test',getURL:file=>'chrome-extension://test/'+file,
    onMessage:{addListener:fn=>listeners.set('message',fn)}}};
  const context = { chrome, window, document, Element, HTMLVideoElement, URL, Set, DOMException, crypto,
    playback: createController(), activeVideo: video, updateUi() {}, panel: { dataset: {} } };
  vm.runInNewContext(positions, context);
  vm.runInNewContext(speedInput, context);
  vm.runInNewContext(fs.readFileSync(path.join(root, 'youtube-speed-keys.js'), 'utf8'), context);
  const controller = source.slice(source.indexOf('  const applyRate ='), source.indexOf('  const isPointInsideRect'));
  vm.runInNewContext('const getBaseRate = playback.base;\n' + controller, context);
  return { video, player, window, document, context,
    message(message,from='summary-sidebar.html') {
      let response;
      listeners.get('message')(message,{id:'test',url:chrome.runtime.getURL(from)},result=>response=result);
      return response;
    },
    position(videoId='alpha',from) {
      return this.message({type:'summary-position',videoId},from)?.seconds;
    },
    seek(seconds,videoId='alpha',from) {
      return this.message({type:'summary-seek',seconds,videoId},from)?.ok;
    },
    fire(type = 'keydown', overrides = {}) {
      const event = { key: '>', code: 'Period', keyCode: 190, shiftKey: true,
        composedPath: () => [video], preventDefault() { this.prevented = true; },
        stopImmediatePropagation() { this.stopped = true; }, ...overrides };
      listeners.get(type)?.(event); return event;
    } };
}

test('real rate helpers cross 2x in both directions and repeat in quarter steps to existing bounds', () => {
  const f = fixture(); f.video.playbackRate = 1.75;
  for (const expected of [2, 2.25, 2.5, 2.75, 3]) {
    assert.equal(f.fire('keydown', { repeat: true }).stopped, true);
    assert.equal(f.video.playbackRate, expected);
  }
  for (const expected of [2.75, 2.5, 2.25, 2, 1.75]) {
    f.fire('keydown', { key: '<', code: 'Comma' }); assert.equal(f.video.playbackRate, expected);
  }
  for (let i = 0; i < 100; i++) f.fire();
  assert.equal(f.video.playbackRate, 16); assert.equal(f.fire().stopped, true);
  for (let i = 0; i < 100; i++) f.fire('keydown', { key: '<' });
  assert.equal(f.video.playbackRate, 0.01); assert.equal(f.video.defaultPlaybackRate, 0.01);
});

test('keyboard uses saved hover rate, live menu rate and existing clamp/rounding without overlay settings', () => {
  const f = fixture(); f.video.playbackRate = 3; f.context.playback.start(f.video, 1);
  assert.equal(f.video.playbackRate, 1); f.fire(); assert.equal(f.video.playbackRate, 3.25);
  f.context.playback.stop(); assert.equal(f.video.playbackRate, 3.25); f.video.playbackRate = 1.33;
  f.fire(); assert.equal(f.video.playbackRate, 1.58);
  assert.equal(f.context.playback.base(f.video), 1.58);
});

test('a browser-rejected rate retains the saved rate and still suppresses native fallback', () => {
  const f = fixture();
  Object.defineProperty(f.video, 'playbackRate', { get: () => .0625,
    set() { throw new DOMException('Rate is unsupported', 'NotSupportedError'); } });
  assert.equal(f.fire('keydown', {key:'<'}).stopped, true);
  assert.equal(f.context.playback.base(f.video), .0625);
});

test('punctuation variants work while unrelated keys/modifiers/composition stay untouched', () => {
  const f = fixture();
  for (const event of [{key:'.'}, {key:'>',code:''}, {key:'Unidentified'}, {key:'',code:'',keyCode:190}]) {
    assert.equal(f.fire('keydown', event).stopped, true);
  }
  for (const event of [{key:','}, {key:'<',code:''}, {key:'Unidentified',code:'Comma'}, {key:'',code:'',keyCode:188}]) {
    assert.equal(f.fire('keydown', event).stopped, true);
  }
  for (const event of [{shiftKey:false}, {ctrlKey:true}, {metaKey:true}, {altKey:true},
    {getModifierState: () => true}, {isComposing:true}, {keyCode:229}, {defaultPrevented:true},
    {key:'k'}, {key:'/'}, {key:':'}, {key:'。'}, {key:'Dead'}]) {
    const before = f.video.playbackRate;
    assert.equal(f.fire('keydown', event).stopped, undefined, JSON.stringify(event));
    assert.equal(f.video.playbackRate, before);
  }
});

test('editable composed targets, active fields, design mode and related key sequences are safe', () => {
  const f = fixture(), field = new f.video.constructor(); field.editable = true;
  assert.equal(f.fire('keydown', {composedPath: () => [field]}).stopped, undefined);
  f.document.activeElement = field; assert.equal(f.fire().stopped, undefined);
  f.document.activeElement = null; f.document.designMode = 'on'; assert.equal(f.fire().stopped, undefined);
  f.document.designMode = 'off';
  assert.equal(f.fire('keyup').stopped, undefined, 'unowned keyup passes');
  f.fire(); assert.equal(f.fire('keypress').stopped, true);
  assert.equal(f.fire('keyup', {key:'.',shiftKey:false}).stopped, true);
  assert.equal(f.fire('keyup').stopped, undefined);
  f.fire(); f.fire('blur'); assert.equal(f.fire('keyup').stopped, undefined);
});

test('route checks and player lookup are fresh and fail closed during navigation/no video/fullscreen elsewhere', () => {
  const f = fixture();
  for (const url of ['https://example.com/watch?v=a', 'https://music.youtube.com/watch?v=a',
    'https://www.youtube.com/', 'https://www.youtube.com/shorts/a', 'https://www.youtube.com/live/a',
    'https://www.youtube.com/embed/a', 'https://www.youtube.com/watch']) {
    f.window.location = new URL(url); assert.equal(f.fire().stopped, undefined, url);
  }
  f.window.location = new URL('https://www.youtube.com/watch?v=beta');
  f.fire('yt-navigate-start'); assert.equal(f.fire().stopped, undefined);
  f.fire('yt-page-data-updated'); assert.equal(f.fire().stopped, undefined);
  f.fire('yt-navigate-finish'); assert.equal(f.fire().stopped, true);
  f.video.isConnected = false; assert.equal(f.fire().stopped, undefined);
  f.video.isConnected = true; f.video.hidden = true; assert.equal(f.fire().stopped, undefined);
  f.video.hidden = false; f.document.getElementById = () => null; assert.equal(f.fire().stopped, undefined);
  f.document.getElementById = () => f.player;
  f.document.fullscreenElement = {contains: () => false}; assert.equal(f.fire().stopped, undefined);
  f.document.fullscreenElement = f.player; assert.equal(f.fire().stopped, true);
});

test('watch and embed scripts load speed input early and keep separate entry points', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const script = manifest.content_scripts.find(s => s.js.includes('youtube-speed-keys.js'));
  const embed = manifest.content_scripts.find(s => s.js.includes('summary-pip.js'));
  for (const [entry,consumer] of [[script,'youtube-speed-keys.js'],[embed,'summary-pip.js']]) {
    assert.equal(entry.run_at, 'document_start');
    assert.ok(entry.js.slice(0,entry.js.indexOf(consumer)).includes('youtube-speed-input.js'));
  }
  assert.ok(embed.all_frames);
  assert.deepEqual(embed.matches, ['https://www.youtube.com/embed/*']);
  assert.ok(!script.all_frames);
  assert.deepEqual(script.matches, ['https://www.youtube.com/*','https://youtube.com/*','https://m.youtube.com/*']);
  assert.match(source, /applyRate\(activeVideo, getBaseRate\(activeVideo\) - settings.adjustmentStep\)/);
  assert.match(source, /applyRate\(activeVideo, getBaseRate\(activeVideo\) \+ settings.adjustmentStep\)/);
  let registered = 0;
  const bootstrap = fs.readFileSync(path.join(root, 'youtube-speed-keys.js'), 'utf8');
  const window = { addEventListener() { registered++; } }; window.top = window;
  const context = {window, document:{addEventListener() {}},chrome:{runtime:{onMessage:{addListener(){}}}}};
  vm.runInNewContext(positions, context);
  vm.runInNewContext(speedInput, context);
  vm.runInNewContext(bootstrap, context); const first = registered;
  vm.runInNewContext(bootstrap, context); assert.equal(registered, first);
  const iframe = {top:window, addEventListener() { assert.fail('iframe must not register'); }};
  vm.runInNewContext(bootstrap, {window:iframe}); assert.equal(iframe.MVSYouTubeSpeedKeys, undefined);
});


test('resume tracks only active content and flushes paused and backward seeks',()=>{
  const handlers = {};
  const listen = (type,fn)=>{handlers[type]=fn;};
  const window = {addEventListener:listen}, document = {addEventListener:listen};
  vm.runInNewContext(positions,{window,document});
  const video = {currentTime:4.5,duration:60};
  const fire = type=>handlers[type]({target:video,isTrusted:true});
  const reports = [];
  let main = video;
  window.MVSSummaryPosition(()=>main,(point,flush)=>reports.push([point.resumeSeconds,flush,point.resumeDuration]),true);
  fire('seeked');
  fire('playing');
  fire('timeupdate');
  video.currentTime = 4.9;
  fire('timeupdate');
  video.paused = true;
  fire('pause');
  video.currentTime = 1;
  fire('seeked');
  main = null; // Ad or different player.
  fire('pause');
  main = video;
  video.duration = Infinity;
  fire('seeked');
  fire('emptied');
  video.duration = 60;
  fire('seeked');
  assert.deepEqual(reports,[[4,true,60],[4,true,60],[1,true,60]]);
});

test('watch tabs and embeds flush at 5% before rounding, then wait for the 95% threshold',()=>{
  for (const sample of [false,true]) {
    const handlers = {}, listen = (type,fn)=>{handlers[type]=fn;};
    const window = {addEventListener:listen}, document = {addEventListener:listen};
    vm.runInNewContext(positions,{window,document});
    const video = {duration:90,currentTime:0};
    const fire = type=>handlers[type]({target:video,isTrusted:true});
    const reports = [];
    window.MVSSummaryPosition(()=>video,(point,flush)=>{
      if (flush) reports.push([video.currentTime,point.inProgress,point.nearEnd]);
    },sample);
    fire('playing');
    for (const time of [4.49,4.5,4.8,20,85.49,85.5,86]) {
      video.currentTime = time;
      fire('timeupdate');
    }
    assert.deepEqual(reports,[[4.5,true,false],[85.5,true,true]]);
  }
});

test('sidebar reads the matching watch position without changing the player',()=>{
  const f = fixture();
  Object.assign(f.video,{duration:80,readyState:4,currentTime:42.9,paused:true});
  assert.equal(f.position(),42);
  assert.equal(f.video.currentTime,42.9);
  assert.equal(f.video.paused,true);
  assert.equal(f.position('alpha','summaries.html'),undefined);
  assert.equal(f.position('other'),undefined);
  f.video.currentTime = 0;
  assert.equal(f.position(),0);
  for (const time of [-1,NaN,80,Infinity]) {
    f.video.currentTime = time;
    assert.equal(f.position(),undefined);
  }
  f.video.currentTime = 10;
  f.document.hidden = true;
  assert.equal(f.position(),undefined);
  f.document.hidden = false;
  f.video.closest = selector=>selector.includes('.ad-showing') ? f.player : null;
  assert.equal(f.position(),undefined);
});

test('only the current transfer can pause the watch tab and returning to it cancels the move',()=>{
  const f = fixture();
  let pauses = 0;
  Object.assign(f.video,{duration:80,readyState:4,currentTime:10,pause:()=>pauses++});
  const start = ()=>f.message({type:'summary-position',videoId:'alpha'}).token;
  const finish = (token,from='summaries.html')=>f.message({type:'summary-transfer',token,finish:true},from)?.ok;
  const first = start(), second = start();
  assert.equal(finish(first),false);
  assert.equal(finish(second,'summary-sidebar.html'),undefined);
  f.fire('visibilitychange');
  assert.equal(finish(second),false);
  const third = start();
  f.fire('yt-navigate-start');
  f.fire('yt-navigate-finish');
  assert.equal(finish(third),false);
  assert.equal(pauses,0);
  const last = start();
  assert.equal(finish(last),true);
  assert.equal(finish(last),false);
  assert.equal(pauses,1);
});

test('sidebar seeking checks the current player, sender, time, navigation and ads',()=>{
  const f = fixture();
  Object.assign(f.video,{duration:80,readyState:4,currentTime:1});
  assert.equal(f.seek(12,'alpha','summaries.html'),undefined);
  assert.equal(f.seek(12,'other'),false);
  for (const time of [-1,NaN,80,1.5,'7']) assert.equal(f.seek(time),false);
  f.fire('yt-navigate-start');
  assert.equal(f.seek(12),false);
  f.fire('yt-navigate-finish');
  f.video.closest = selector => selector.includes('.ad-showing') ? f.player : null;
  assert.equal(f.seek(12),false);
  f.video.closest = ()=>null;
  f.document.hidden = true;
  assert.equal(f.seek(12),false);
  assert.equal(f.video.currentTime,1);
  f.document.hidden = false;
  assert.equal(f.seek(0),true);
  assert.equal(f.video.currentTime,0);
});

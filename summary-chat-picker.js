// Shared by the Summaries pane, Review and the native sidebar.
(() => {
  const {chatModels,defaultChatModel,validChatModel,chatEfforts,defaultChatEffort,validChatEffort} = MVSLunaInsights;
  const {add} = MVSSummaryViews;
  const marks = {
    Luna: ['Quick questions and lookups','M20.6 14.2A9 9 0 0 1 9.8 3.4a9 9 0 1 0 10.8 10.8ZM16 3v5m-2.5-2.5h5'],
    Terra: ['Practical explanations','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c-6 5-6 13 0 18 6-5 6-13 0-18Z'],
    Sol: ['Everyday analysis','M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5'],
    Astra: ['Complex, multi-step questions','M10 3c1.3 6.4 2.6 7.7 9 9-6.4 1.3-7.7 2.6-9 9-1.3-6.4-2.6-7.7-9-9 6.4-1.3 7.7-2.6 9-9ZM19 2v5m-2.5-2.5h5M20 17v4m-2-2h4']
  };
  const version = id => id.split('-').slice(0,2).join('-').toUpperCase();
  function describe(model,effort = defaultChatEffort) {
    if (!validChatModel(model)) return '';
    return version(model) + ' ' + chatModels[model] + ' · ' + chatEfforts[effort];
  }
  function create(button,menu,input,status) {
    const models = menu.querySelector('.chat-models'), efforts = menu.querySelector('.chat-efforts');
    const badge = button.querySelector('.model-mark');
    const current = {model:defaultChatModel,effort:defaultChatEffort};
    function radio(parent,name,value,label) {
      const option = add(parent,'label','');
      const control = add(option,'input','');
      Object.assign(control,{type:'radio',name,value});
      control.ariaLabel = label;
      return option;
    }
    for (const [id,name] of Object.entries(chatModels)) {
      const option = radio(models,'model',id,version(id)+' '+name);
      const mark = add(option,'span','','model-mark');
      mark.dataset.model = name;
      mark.innerHTML = '<svg viewBox="0 0 24 24" width="19" aria-hidden="true"><path d="'+marks[name][1]+'"/></svg>';
      const caption = add(option,'span','','model-caption');
      add(caption,'strong',name);
      add(caption,'span',version(id));
      add(caption,'small',marks[name][0]);
      const tick = add(option,'span','','model-tick');
      tick.innerHTML = '<svg width="16" viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8"/></svg>';
    }
    for (const [value,name] of Object.entries(chatEfforts))
      add(radio(efforts,'effort',value,name),'span',name);
    function paint() {
      const {model,effort} = current;
      models.querySelector('[value="'+model+'"]').checked = true;
      efforts.querySelector('[value="'+effort+'"]').checked = true;
      efforts.style.setProperty('--step',Object.keys(chatEfforts).indexOf(effort));
      badge.dataset.model = chatModels[model];
      badge.innerHTML = models.querySelector('input:checked + .model-mark').innerHTML;
      button.querySelector('.model-name').textContent = version(model)+' '+chatModels[model];
      button.querySelector('.model-effort').textContent = chatEfforts[effort];
      button.ariaLabel = 'Chat model and reasoning · '+describe(model,effort);
      button.title = model+' · '+chatEfforts[effort]+' reasoning';
    }
    function restore(prefs) {
      if ('videoChatModel' in prefs) current.model = validChatModel(prefs.videoChatModel) ? prefs.videoChatModel : defaultChatModel;
      if ('videoChatEffort' in prefs) current.effort = validChatEffort(prefs.videoChatEffort) ? prefs.videoChatEffort : defaultChatEffort;
      paint();
    }
    paint();
    chrome.storage.local.get(['videoChatModel','videoChatEffort'],prefs=>{
      if (!chrome.runtime.lastError) restore(prefs);
    });
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area !== 'local' || !(changes.videoChatModel || changes.videoChatEffort)) return;
      const prefs = {};
      for (const key of ['videoChatModel','videoChatEffort']) if (changes[key]) prefs[key] = changes[key].newValue;
      restore(prefs);
    });
    menu.onchange = event => {
      const {name,value} = event.target;
      const key = name === 'model' ? 'videoChatModel' : 'videoChatEffort';
      restore({[key]:value});
      chrome.storage.local.set({[key]:value}).catch(()=>{
        status.textContent = 'Couldn’t remember this choice for next time.';
      });
    };
    function done() {
      menu.hidePopover();
      input.focus({preventScroll:true});
    }
    button.popoverTargetElement = menu;
    menu.querySelector('.picker-done').onclick = done;
    menu.onbeforetoggle = event => {
      const open = event.newState === 'open';
      button.setAttribute('aria-expanded',String(open));
      if (open) {
        const bounds = button.closest('.chat-form').getBoundingClientRect();
        menu.style.maxHeight = Math.max(120,bounds.top-18)+'px';
        menu.scrollTop = 0;
      }
    };
    menu.ontoggle = () => {
      if (menu.matches(':popover-open')) models.querySelector(':checked').focus({preventScroll:true});
    };
    menu.onkeydown = event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        done();
      }
    };
    return current;
  }
  globalThis.MVSSummaryChatPicker = {create,describe};
})();

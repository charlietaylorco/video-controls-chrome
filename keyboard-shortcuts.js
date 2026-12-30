// Both Settings and the Summaries view menu open the same read-only guide.
(() => {
  const button = document.getElementById('keyboard-shortcuts');
  button.setAttribute('aria-keyshortcuts','?');
  button.title = 'Keyboard shortcuts (?)';
  const mac = navigator.platform.startsWith('Mac');
  const mod = mac ? '⌘' : 'Ctrl';
  const dialog = document.createElement('dialog');
  dialog.id = 'shortcut-guide';
  dialog.setAttribute('aria-labelledby','shortcut-title');
  function add(parent,tag,text) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  const header = add(dialog,'header');
  add(header,'h2','Keyboard shortcuts').id = 'shortcut-title';
  const close = add(header,'button','×');
  close.ariaLabel = 'Close keyboard shortcuts';
  close.onclick = ()=>dialog.close();
  const filter = add(header,'input');
  filter.type = 'search';
  filter.placeholder = filter.ariaLabel = 'Find a key or action';
  filter.autofocus = true;
  const content = add(dialog,'div');
  content.tabIndex = 0;
  const empty = add(content,'p','No matching shortcuts');
  const groups = [];
  function group(name,note,items) {
    const section = add(content,'section');
    add(section,'h3',name);
    if (note) add(section,'p',note);
    const list = add(section,'dl');
    for (const [keys,action] of items) {
      const row = add(list,'div');
      const term = add(row,'dt');
      for (const key of keys.split(' / ')) add(term,'kbd',key);
      add(row,'dd',action);
    }
    groups.push({name,section,rows:[...list.children]});
    return list;
  }
  group('Summaries player','Control the last selected video. In the library, E and T also work inside the video. Text fields keep their usual keys.',[
    ['?','Show keyboard shortcuts in Summaries or Settings'],
    ['Space','Start from YouTube’s Play button, play or pause'],
    ['E','Expand the video or return to the grid'],
    ['T','Enter or leave Theatre mode'],
    [mod+' + Enter','Open Scratchpad with a timestamp or insert one at the cursor'],
    ['M','Mute or unmute'],
    ['← / →','Seek back or forward 5 seconds'],
    ['J / L','Seek back or forward 10 seconds'],
    ['1–9 / 0','Jump to 10–90% or the start'],
    ['Shift + , / Shift + .','Slow down or speed up by 0.25×'],
    ['O','Pause and open YouTube at the playhead without the sidebar'],
    ['Esc','Close the current panel or leave the view']
  ]);
  group('Review','Click the summary to use Review keys after interacting with a video.',[
    ['K','Keep and mark as reviewed'],
    ['S','Skip and leave unreviewed'],
    ['Q','Add to or remove from the queue'],
    ['I','Keep an idea in Takeaways'],
    ['A / R','Archive or restore'],
    ['Delete / Backspace','Mark for deletion and advance. Confirm at the end.'],
    ['← / →','Previous or next video. With a player loaded, seek instead.'],
    ['↑ / ↓','Scroll the summary or details'],
    ['Page Up / Page Down','Scroll by a page'],
    ['Esc','Close Review and cancel pending deletions']
  ]);
  group('Queue, lists and layout','Focus a handle with Tab to adjust it.',[
    ['↓','Choose top or bottom when Add to queue has focus'],
    ['↑ / ↓','Reorder a queued video or toolbar item'],
    ['Home / End','Move a queued video to the top or bottom'],
    ['← / →','Reorder a list in Edit lists'],
    ['↑ / ↓ / ← / →','Move the floating player by its title bar or resize it by its grip. Hold Shift for smaller steps.'],
    ['← / →','Resize columns or a side panel. Hold Shift for larger column steps.'],
    ['↑ / ↓','Adjust player or tool height'],
    ['Home / End','Move a divider to its minimum or maximum'],
    ['Enter','Reset the focused divider or floating player grip'],
    ['Esc','Cancel a drag or dismiss a menu']
  ]);
  group('Library and writing','',[
    [mod+' + click','Open a title in YouTube with the sidebar, or a timestamp without it'],
    [mod+' + click','Open a channel on YouTube'],
    ['↑ / ↓','Navigate Status or Lists. Type a name to find a list.'],
    ['Enter','Send a chat message'],
    ['Shift + Enter','Start a new line in chat'],
    [mod+' + Enter','Save a prompt in Settings'],
    ['Tab','Accept a Scratchpad suggestion'],
    ['Esc','Dismiss a suggestion or close Chat, Scratchpad or Transcript'],
    ...(mac ? [['⌘ + click','Use on Trash to delete without confirmation']] : [])
  ]);
  const browser = chrome.commands && group('Browser and YouTube','',[
    [mod+' + Shift + Y','Open Summaries or return to its tab'],
    ['Shift + , / Shift + .','Change YouTube playback speed by 0.25×'],
    ['↓','Open a preview on a saved sparkle or Reader button'],
    ['← / →','Switch between Summary and Note in Reader'],
    ['Esc','Dismiss a preview or the Reader panel']
  ]);
  group('Menus and settings','',[
    ['↑ / ↓','Open or navigate Reader menus'],
    ['Home / End','First or last menu item or Reader tab'],
    ['↓','Open the viewing timer'],
    ['Esc','Close a menu'],
    ['← / → / ↑ / ↓','Try a speed in Hover preview. Home and End jump to the edges.'],
    ['Tab / Shift + Tab','Focus the next or previous control']
  ]);
  function search() {
    const query = filter.value.trim().toLowerCase();
    const singleKey = /^[a-z0-9]$/.test(query);
    for (const {name,section,rows} of groups) {
      for (const row of rows) {
        const keys = [...row.querySelectorAll('kbd')].map(key=>key.textContent.toLowerCase());
        row.hidden = singleKey ? !keys.includes(query) && !(keys.includes('1–9') && /^[1-9]$/.test(query)) :
          ![name,...keys,row.lastElementChild.textContent].some(text=>text.toLowerCase().includes(query));
      }
      section.hidden = rows.every(row=>row.hidden);
    }
    empty.hidden = groups.some(group=>!group.section.hidden);
    content.scrollTop = 0;
  }
  filter.oninput = search;
  document.addEventListener('keydown',event=>{
    if (MVSSummaryShortcut(event) !== 'help' || document.fullscreenElement ||
        document.querySelector('dialog[open]:not(#reviewer),:popover-open') ||
        event.composedPath().some(node=>node instanceof Element && (node.isContentEditable ||
          node.matches('input,textarea,select,[role=textbox],[role=searchbox],[role=combobox]')))) return;
    event.preventDefault();
    if (!event.repeat) button.click();
  });
  button.onclick = ()=>{
    const menu = button.closest(':popover-open');
    if (menu) {
      menu.hidePopover();
      document.getElementById('view-toggle').focus({preventScroll:true});
    }
    if (!dialog.isConnected) document.body.append(dialog);
    filter.value = '';
    search();
    dialog.showModal();
    // Chrome can override or unassign the extension's suggested command.
    chrome.commands?.getAll().then(commands=>{
      const command = commands.find(item=>item.name==='open-summaries');
      if (command) browser.querySelector('kbd').textContent = command.shortcut || 'Unassigned';
    }).catch(()=>{});
  };
})();

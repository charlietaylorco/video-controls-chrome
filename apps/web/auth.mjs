import {nativeClient} from './ios.mjs';
import {api,signIn,problem} from './api.mjs';
import {validName,normalizeName} from './crypto.mjs';
import {identity,forget,openStore,checkDeviceStorage} from './store.mjs';
import {$,action,dialog,explain} from './ui.mjs';
import {resetPassword} from './recovery.mjs';

export function destination() {
  const url=new URL(location.href);
  const next=url.searchParams.get('next');
  if (nativeClient && /^\/(watch|feed)\.html([?#].*)?$/.test(next||'')) return next;
  return /^\/(summaries|options)\.html([?#].*)?$/.test(next||'')?next:'/summaries.html';
}
export function loginPage(next=location.pathname+location.search+location.hash) {
  location.replace('/?'+new URLSearchParams({next}));
}
export async function login(existing) {
  const form=$('#wl-login'), message=$('#wl-login-message'), button=$('[type="submit"]',form);
  const {username,password,repeat}=form.elements;
  if (existing && !new URL(location.href).searchParams.has('unlock')) {
    location.replace(destination());
    return;
  }
  let create=false;
  function mode(next) {
    create=next;
    for (const field of form.querySelectorAll('[data-new]')) field.hidden=!create;
    $('#wl-signin').setAttribute('aria-pressed',!create);
    $('#wl-signup').setAttribute('aria-pressed',create);
    $('#wl-welcome').hidden=create;
    $('#wl-recover').hidden=create;
    password.autocomplete=create?'new-password':'current-password';
    password.placeholder=create?'12 characters or more':'Your password';
    repeat.disabled=!create;
    repeat.required=create;
    button.textContent=create?'Create account':'Sign in';
    message.textContent='';
  }
  $('#wl-signin').onclick=()=>mode(false);
  $('#wl-recover').onclick=()=>resetPassword(form,existing);
  $('#wl-signup').onclick=$('#wl-new').onclick=()=>mode(true);
  mode(false);
  if (existing) {
    username.value=existing.name;
    username.readOnly=true;
    $('.wl-modes').hidden=true;
    message.textContent='Sign in again to sync this device’s library.';
    const welcome=$('#wl-welcome');
    welcome.replaceChildren(action('Remove this account from this device',async()=>{
      const store=await openStore(existing);
      const {pending}=await store.status();
      store.close();
      const prompt=dialog('Remove local copy?',pending?
        'You have unsynced changes on this device. Removing the local copy will lose them. Sign in to save them first.':
        'You can sign in again to download the library.');
      prompt.setAction('Remove local copy',async()=>{
        await api('logout',{},existing).catch(()=>{});
        await forget(existing);
        location.replace('/');
      },true);
      prompt.show();
    },'wl-link'));
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    const name=normalizeName(username.value), pass=password.value;
    const enabled=[...form.querySelectorAll('button:enabled,input:enabled')];
    try {
      if (!validName(name)) throw problem('name');
      if (create && pass.trim().length<12) throw problem('short');
      if (create && repeat.value!==pass) throw problem('repeat');
      enabled.forEach(el=>el.disabled=true);
      button.textContent=create?'Creating account…':'Unlocking…';
      message.textContent='';
      await checkDeviceStorage();
      const account=await signIn(name,pass,create);
      if (existing && existing.id!==account.id) throw problem('account_changed');
      await identity(account);
      password.value=repeat.value='';
      location.replace(destination());
    } catch (error) {
      enabled.forEach(el=>el.disabled=false);
      mode(create);
      if (existing) $('#wl-welcome').hidden=false;
      message.textContent=explain(error);
    }
  };
  form.parentElement.hidden=false;
  form.parentElement.inert=false;
  document.body.removeAttribute('data-loading');
}

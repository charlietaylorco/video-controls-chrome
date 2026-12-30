import {api,problem} from './api.mjs';
import {credentials,normalizeName,validName,unwrap,registration,recoveryCredentials,recoveryKit,openRecovery} from './crypto.mjs';
import {dialog,action,node} from './ui.mjs';

function present(d,code,name,recovered) {
  d.heading.textContent=recovered?'Password reset':'Save your recovery code';
  const display=node('textarea');
  display.rows=2;
  display.value=code;
  display.readOnly=true;
  display.spellcheck=false;
  display.ariaLabel='New recovery code';
  display.className='wl-code';
  const copy=action('Copy code',async()=>{
    try {
      await navigator.clipboard.writeText(display.value);
      copy.textContent='Copied';
    } catch {
      display.focus();
      display.select();
      d.message.textContent='Choose Copy to save this code.';
    }
  });
  const note=recovered?'Your old code is invalid. Save this replacement and sign in with your new password.':
    'Save this code separately from your password. A new code replaces the previous one.';
  d.body.replaceChildren(node('p',note),node('strong','@'+name),display,
    node('p','Anyone with this code and username can take over your account. Keep it private. You won’t see it again.','wl-callout'));
  d.footer.replaceChildren(copy,action('Done',()=>d.root.close(),'wl-primary'));
  d.root.addEventListener('close',()=>{display.value='';},{once:true});
  // Never let Enter resubmit a form that used to contain a password.
  d.form.onsubmit=event=>event.preventDefault();
  copy.focus();
}

export function manageRecovery(app) {
  const {account}=app;
  const d=dialog('Account recovery','Use a one-time code to set a new password and keep your encrypted library. Store it somewhere safe, away from this device.');
  const status=node('p','Checking recovery settings…','wl-muted');
  d.body.append(status);
  d.show();
  void d.run(async()=>{
    const {created}=await api('recovery',{action:'status'},account);
    if (!d.root.open) return;
    status.textContent=created?'Your current code was created '+new Date(created).toLocaleString()+'.':'No recovery code is active.';
    const pass=d.field('Current password','password','current-password');
    async function verify() {
      const {name,wrapped}=account;
      const {salt}=await api('start',{name});
      const c=await credentials(name,pass.value,salt);
      const raw=await unwrap(c,wrapped).catch(()=>{throw problem('incorrect');});
      return {current:c.proof,raw};
    }
    d.setAction(created?'Replace code':'Create code',async()=>{
      const {current,raw}=await verify();
      const {code,record}=await recoveryKit(account.name,raw);
      await api('recovery',{action:'create',current,...record},account);
      pass.value='';
      present(d,code,account.name,false);
    });
    if (created) {
      d.body.append(action('Disable recovery code',()=>pass.reportValidity() && d.run(async()=>{
        if (!confirm('Disable your existing recovery code? You’ll need your password to sign in.')) return;
        const {current}=await verify();
        await api('recovery',{action:'remove',current},account);
        d.root.close();
        app.toast('Recovery code disabled.');
      }),'wl-link'));
    }
    pass.focus();
  });
}

export function resetPassword(form,existing) {
  const d=dialog('Recover your account','Use the one-time code you saved in Account. Without a password or code, you can create another account and import an encrypted backup.');
  const user=d.field('Username','text','username');
  user.autocapitalize='off';
  user.spellcheck=false;
  user.value=existing?.name||form.elements.username.value;
  user.readOnly=!!existing;
  const secret=d.field('Recovery code','password','off');
  secret.placeholder='8 groups of 4 characters';
  secret.maxLength=80;
  const pass=d.field('New password','password','new-password');
  pass.placeholder='At least 12 characters';
  const repeat=d.field('Repeat new password','password','new-password');
  d.body.append(node('p','Resetting signs out all devices, revokes agent access and issues a new recovery code.','wl-callout'));
  d.setAction('Reset password',async()=>{
    const name=normalizeName(user.value);
    if (!validName(name)) throw problem('name');
    if (pass.value.trim().length<12) throw problem('short');
    if (pass.value!==repeat.value) throw problem('repeat');
    const {salt}=await api('start',{name,recovery:true});
    const c=await recoveryCredentials(name,secret.value,salt);
    const {id,wrapped}=await api('open-recovery',{name,current:c.proof});
    if (existing && id!==existing.id) throw problem('account_changed');
    const key=await openRecovery(c,wrapped).catch(()=>{throw problem('recovery_code');});
    const {proof,salt:nextSalt,wrapped:nextWrapped}=await registration(name,pass.value,key);
    const {code,record}=await recoveryKit(name,key);
    await api('recover',{id,name,current:c.proof,proof,salt:nextSalt,wrapped:nextWrapped,renewal:record});
    form.elements.username.value=name;
    form.elements.password.value=secret.value=pass.value=repeat.value='';
    present(d,code,name,true);
  });
  d.show();
  if (user.value) secret.focus();
}

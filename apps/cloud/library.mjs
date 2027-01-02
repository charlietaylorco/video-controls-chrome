import { DurableObject } from 'cloudflare:workers';
import { grants } from './grants.mjs';
import { retireConnection } from './oauth.mjs';
import { age, chunkBytes, cookie, fail, hash, isToken, maxBytes, random, readBytes,
         readJSON, result, secureEqual, session } from './http.mjs';

const number = value => /^(0|[1-9]\d{0,9})$/.test(value || '') ? Number(value) : -1;
const validKey = data => isToken(data?.proof) && isToken(data?.salt) &&
  typeof data?.wrapped === 'string' && /^[a-f0-9]{120}$/.test(data.wrapped);
const label = value => typeof value === 'string' && /^[a-zA-Z0-9 ._-]{1,40}$/.test(value) ? value : 'Browser';

// One SQLite database per account. Authentication, revision checks and the
// commit point run on the same object. A partial upload is never visible.
export class Library extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.db = ctx.storage.sql;
    // An invalid token or a typo at sign-in should not allocate a persistent
    // database full of tables for a nonexistent username.
    if (this.row("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account'")) this.initialize();
  }
  initialize() {
    if (this.agents) return;
    this.agents=grants(this);
    this.db.exec('CREATE TABLE IF NOT EXISTS account (id TEXT PRIMARY KEY, name TEXT UNIQUE, salt TEXT, verifier TEXT, wrapped TEXT, head INTEGER, first INTEGER, bytes INTEGER, updated INTEGER)');
    this.db.exec('CREATE TABLE IF NOT EXISTS recovery (account TEXT PRIMARY KEY, salt TEXT, verifier TEXT, wrapped TEXT, created INTEGER)');
    this.db.exec('CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, device TEXT UNIQUE, label TEXT, created INTEGER, expires INTEGER)');
    this.db.exec('CREATE TABLE IF NOT EXISTS share_keys (device TEXT PRIMARY KEY, digest TEXT UNIQUE, wrapped TEXT)');
    this.db.exec('CREATE TABLE IF NOT EXISTS shares (box TEXT PRIMARY KEY, wrapped TEXT, lease TEXT, until_ms INTEGER)');
    this.db.exec('CREATE TABLE IF NOT EXISTS frames (rev INTEGER PRIMARY KEY, upload TEXT UNIQUE, kind TEXT, parts INTEGER, bytes INTEGER, created INTEGER)');
    this.db.exec('CREATE TABLE IF NOT EXISTS pieces (upload TEXT, part INTEGER, data BLOB NOT NULL, PRIMARY KEY (upload, part))');
    this.db.exec('CREATE TABLE IF NOT EXISTS pending (upload TEXT PRIMARY KEY, base INTEGER, kind TEXT, parts INTEGER, received INTEGER, bytes INTEGER, touched INTEGER, device TEXT)');
  }
  row(sql,...params) {
    return this.db.exec(sql,...params).toArray()[0];
  }
  account() { return this.agents && this.row('SELECT * FROM account LIMIT 1'); }
  retire(id) {
    const account=this.account();
    if (account) this.ctx.waitUntil(retireConnection(this.env,account.id+id).catch(()=>{}));
  }
  summary(a) {
    const shares=!!this.row('SELECT 1 FROM shares WHERE until_ms<=? LIMIT 1',Date.now());
    return {shares,id:a.id,name:a.name,head:a.head,first:a.first,bytes:a.bytes,updated:a.updated,chunkBytes,maxBytes,...this.agents.status(a.head)};
  }
  async deposit(data) {
    if (!isToken(data?.token) || typeof data.box!=='string' || !/^[a-zA-Z0-9+/]{71}=$/.test(data.box))
      return fail('invalid');
    const digest=await hash(data.token);
    const a=this.account();
    const grant=this.row('SELECT wrapped FROM share_keys JOIN sessions USING(device) WHERE share_keys.digest=? AND expires>?',
      digest,Date.now());
    if (!grant || data.account!==a?.id || data.name!==a?.name) return fail('signed_out',401);
    if (this.row('SELECT COUNT(*) AS n FROM shares').n>=500) return fail('full',413);
    this.db.exec('INSERT OR IGNORE INTO shares VALUES(?,?,NULL,0)',data.box,grant.wrapped);
    return result({ok:true},201);
  }
  shares(a,s,data,digest) {
    if (data?.action==='register' && digest && typeof data.wrapped==='string' && /^[a-f0-9]{120}$/.test(data.wrapped)) {
      this.db.exec('DELETE FROM share_keys WHERE device NOT IN (SELECT device FROM sessions)');
      this.db.exec('INSERT OR REPLACE INTO share_keys VALUES(?,?,?)',s.device,digest,data.wrapped);
      return result({ok:true});
    }
    // Only one up-to-date client imports at a time. A closed tab leaves
    // its work available for retry. Never acknowledge until sync commits.
    if (data?.action==='claim') {
      const now=Date.now(),lease=random();
      if (a.head!==data.head || this.row('SELECT 1 FROM shares WHERE until_ms>? LIMIT 1',now)) return result({items:[]});
      this.db.exec('UPDATE shares SET lease=?,until_ms=? WHERE rowid IN (SELECT rowid FROM shares ORDER BY rowid LIMIT 5)',
        lease,now+120000);
      return result({lease,items:this.db.exec('SELECT box,wrapped FROM shares WHERE lease=? ORDER BY rowid',lease).toArray()});
    }
    if (data?.action==='finish' && isToken(data.lease) && Array.isArray(data.done) && data.done.length<=5 &&
        data.done.every(box=>typeof box==='string')) {
      for (const box of data.done) this.db.exec('DELETE FROM shares WHERE lease=? AND box=?',data.lease,box);
      this.db.exec('UPDATE shares SET lease=NULL,until_ms=0 WHERE lease=?',data.lease);
      return result({ok:true});
    }
    return fail('invalid');
  }
  async authenticate(op,data) {
    if (!data) return fail('invalid');
    if (op === 'start') {
      const a=this.account();
      const salt=data.recovery ? a && this.row('SELECT salt FROM recovery WHERE account=?',a.id)?.salt : a?.salt;
      return result({salt:salt||random()});
    }
    if (op==='open-recovery'||op==='recover') return this.recover(op,data);
    if (!isToken(data.proof)) return fail('invalid');
    if (op==='create' && !validKey(data)) return fail('invalid');
    const token = random();
    const [verifier,digest] = await Promise.all([hash(data.proof),hash(token)]);
    const now = Date.now();
    if (op==='create') this.initialize();
    if (!this.agents) return fail('incorrect',401);
    return this.ctx.storage.transactionSync(()=>{
      let a = this.account();
      if (op === 'create') {
        if (a) return fail('taken',409);
        this.db.exec('INSERT INTO account VALUES(?,?,?,?,?,0,0,0,?)',random(16),data.name,data.salt,verifier,data.wrapped,now);
        a = this.account();
      } else if (!a || !secureEqual(a.verifier,verifier)) return fail('incorrect',401);
      this.db.exec('DELETE FROM sessions WHERE expires<=?',now);
      this.db.exec('DELETE FROM sessions WHERE digest IN (SELECT digest FROM sessions ORDER BY created DESC LIMIT -1 OFFSET 11)');
      const device = random(16);
      this.db.exec('INSERT INTO sessions VALUES(?,?,?,?,?)',digest,device,label(data.device),now,now+age*1000);
      return result({...this.summary(a),wrapped:a.wrapped,device},200,{'Set-Cookie':cookie(a.name+'.'+token)});
    });
  }
  setRecovery(id,record,verifier) {
    this.db.exec('INSERT OR REPLACE INTO recovery VALUES(?,?,?,?,?)',id,record.salt,verifier,record.wrapped,Date.now());
  }
  rotate(data,verifier,keepDevice=null) {
    this.agents.clear();
    this.db.exec('DELETE FROM recovery');
    this.db.exec('UPDATE account SET salt=?,verifier=?,wrapped=?',data.salt,verifier,data.wrapped);
    this.db.exec('DELETE FROM sessions WHERE device IS NOT ?',keepDevice);
    for (const {upload} of this.db.exec('SELECT upload FROM pending WHERE device IS NOT ?',keepDevice).toArray())
      this.cancel(upload);
  }
  async recover(op,data) {
    const reset=op==='recover';
    if (!isToken(data.current) || (reset && (!validKey(data)||!validKey(data.renewal)))) return fail('invalid');
    const [current,next,renew]=await Promise.all([hash(data.current),reset&&hash(data.proof),reset&&hash(data.renewal.proof)]);
    if (!this.agents) return fail('recovery_code',401);
    // Check again at the commit point. Two attempts with the same code
    // cannot both replace the password, even from different devices.
    return this.ctx.storage.transactionSync(()=>{
      const a=this.account();
      const record=a && this.row('SELECT * FROM recovery WHERE account=?',a.id);
      if (!record || a.name!==data.name || !secureEqual(record.verifier,current)) return fail('recovery_code',401);
      if (!reset) return result({id:a.id,wrapped:record.wrapped});
      if (a.id!==data.id || secureEqual(current,renew) || secureEqual(current,next) || secureEqual(renew,next))
        return fail('invalid');
      this.rotate(data,next);
      this.setRecovery(a.id,data.renewal,renew);
      return result({ok:true},200,{'Set-Cookie':cookie('')});
    });
  }
  cancel(upload) {
    this.db.exec('DELETE FROM pending WHERE upload=?',upload);
    this.db.exec('DELETE FROM pieces WHERE upload=?',upload);
  }
  prune(now) {
    for (const row of this.db.exec(`SELECT upload FROM pending WHERE touched<?
        OR device NOT IN (SELECT device FROM sessions WHERE expires>?)`,now-30*60000,now).toArray())
      this.cancel(row.upload);
  }
  async schedulePrune() {
    const prior=await this.ctx.storage.getAlarm();
    const next=this.row(`SELECT MIN(at) AS next FROM (
      SELECT MIN(touched)+1860000 AS at FROM pending
      UNION ALL SELECT MIN(expires) FROM grants
      UNION ALL SELECT MIN(updated)+2592000000 FROM inbox WHERE state!='pending'
    )`).next;
    if (next && (!prior || next<prior)) await this.ctx.storage.setAlarm(Math.max(next,Date.now()+1000));
  }
  async alarm() {
    if (!this.agents) return;
    this.prune(Date.now());
    this.agents.prune(Date.now());
    await this.schedulePrune();
  }
  commit(a,s,query,bytes) {
    const base=number(query.get('base')), part=number(query.get('part')), parts=number(query.get('parts'));
    const kind=query.get('kind'), upload=query.get('upload');
    if (!isToken(upload) || !bytes?.byteLength || part<0 || part>=parts ||
        parts>Math.ceil(maxBytes/chunkBytes) || (part+1<parts && bytes.byteLength!==chunkBytes) ||
        !['patch','checkpoint','replace'].includes(kind)) return fail('invalid');
    const now = Date.now();
    const known = this.row('SELECT rev FROM frames WHERE upload=?',upload);
    if (known) return result(known.rev===a.head ? {...this.summary(a),complete:true} : {head:known.rev,complete:true});
    if (base !== a.head) return fail('changed',409);
    this.prune(now);
    let p = this.row('SELECT * FROM pending WHERE upload=?',upload);
    if (!p) {
      if (part !== 0) return fail('restart',409);
      // An interrupted transfer may leave a partial frame behind. A fresh
      // upload from that same device can reclaim its own oldest slot. Never
      // cancel another device's active upload to make room. Single chunks
      // commit inside this transaction and don't need a persistent slot.
      if (parts>1 && this.row('SELECT COUNT(*) AS n FROM pending').n >= 3) {
        const stale=this.row('SELECT upload FROM pending WHERE device=? ORDER BY touched,rowid LIMIT 1',s.device);
        if (!stale) return fail('busy',409);
        this.cancel(stale.upload);
      }
      this.db.exec('INSERT INTO pending VALUES(?,?,?,?,0,0,?,?)',upload,base,kind,parts,now,s.device);
      p={base,kind,parts,received:0,bytes:0,device:s.device};
    }
    if (p.device!==s.device || p.base!==base || p.kind!==kind || p.parts!==parts || part>p.received)
      return fail('invalid');
    if (part<p.received) return result({next:p.received});
    const total = p.bytes + bytes.byteLength;
    if ((kind==='patch' ? a.bytes : 0)+total>maxBytes) {
      this.cancel(upload);
      return fail('full',413);
    }
    this.db.exec('INSERT INTO pieces VALUES(?,?,?)',upload,part,bytes);
    if (part+1<parts) {
      this.db.exec('UPDATE pending SET bytes=?,received=?,touched=? WHERE upload=?',total,part+1,now,upload);
      return result({next:part+1});
    }
    const rev = base+1, snapshot = kind!=='patch';
    if (kind==='replace') { this.agents.clear(); this.db.exec('DELETE FROM shares'); }
    this.db.exec('DELETE FROM pending WHERE upload=?',upload);
    if (snapshot) {
      this.db.exec('DELETE FROM pieces WHERE upload IN (SELECT upload FROM frames)');
      this.db.exec('DELETE FROM frames');
    }
    this.db.exec('INSERT INTO frames VALUES(?,?,?,?,?,?)',rev,upload,kind,parts,total,now);
    this.db.exec('UPDATE account SET head=?,first=?,bytes=?,updated=?',rev,snapshot||!base ? rev : a.first,
      (snapshot?0:a.bytes)+total,now);
    for (const other of this.db.exec('SELECT upload FROM pending WHERE base<?',rev).toArray()) this.cancel(other.upload);
    return result({...this.summary(this.account()),complete:true});
  }
  read(a,query) {
    const rev=number(query.get('rev')),part=number(query.get('part'));
    if (rev<a.first || rev>a.head || part<0) return fail('changed',409);
    const frame=this.row('SELECT * FROM frames WHERE rev=?',rev);
    const piece=frame && this.row('SELECT data FROM pieces WHERE upload=? AND part=?',frame.upload,part);
    if (!piece) return fail('missing',404);
    return new Response(piece.data,{headers:{
      'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
      'X-Parts':String(frame.parts),'X-Upload':frame.upload,'X-Kind':frame.kind,'X-Head':String(a.head)
    }});
  }
  async fetch(request) {
    const url=new URL(request.url), op=url.pathname.slice(5);
    if (url.pathname.startsWith('/v1/') || url.pathname==='/mcp')
      return this.agents?this.agents.access(request):result({error:'invalid_token'},401,{'WWW-Authenticate':'Bearer realm="Watchlater"'});
    if (['start','create','login','open-recovery','recover'].includes(op)) return this.authenticate(op,await readJSON(request));
    if (!this.agents) return fail('signed_out',401);
    if (op==='quick-save') return this.deposit(await readJSON(request));
    const identity=session(request);
    if (!identity) return fail('signed_out',401);
    const digest=await hash(identity.token);
    const data=op==='agents' ? await readJSON(request,7800000) :
      ['password','recovery','delete','revoke','cancel','shares'].includes(op) ? await readJSON(request) : null;
    const shareDigest=op==='shares' && isToken(data?.token) ? await hash(data.token) : null;
    const proof=isToken(data?.current) ? await hash(data.current) : null;
    const verifier=['password','recovery'].includes(op) && validKey(data) ? await hash(data.proof) : null;
    const bytes=op==='write' ? await readBytes(request,chunkBytes) : null;
    // Check the session after reading the entire body, immediately before use.
    const a=this.account();
    const s=this.row('SELECT * FROM sessions WHERE digest=? AND expires>?',digest,Date.now());
    if (!a || !s || identity.name!==a.name) return fail('signed_out',401);
    if (request.headers.get('X-Vault')!==a.id) return fail('account_changed',403);
    if (op==='shares') return this.ctx.storage.transactionSync(()=>this.shares(a,s,data,shareDigest));
    if (op==='status') return result({...this.summary(a),device:s.device});
    if (op==='confirm') return result({ok:true});
    if (op==='recovery' && data?.action==='status')
      return result({created:this.row('SELECT created FROM recovery WHERE account=?',a.id)?.created||null});
    if (op==='agents') {
      const response=this.ctx.storage.transactionSync(()=>this.agents.manage(a,data,proof,s.device));
      if (response.ok && ['create','finish'].includes(data?.action)) await this.schedulePrune();
      return response;
    }
    if (op==='read') return this.read(a,url.searchParams);
    if (op==='write') {
      const response=this.ctx.storage.transactionSync(()=>this.commit(a,s,url.searchParams,bytes));
      if (response.ok && url.searchParams.get('part')==='0' && number(url.searchParams.get('parts'))>1)
        await this.schedulePrune();
      return response;
    }
    if (op==='cancel' && isToken(data?.upload)) {
      if (this.row('SELECT upload FROM pending WHERE upload=? AND device=?',data.upload,s.device)) this.cancel(data.upload);
      return result({ok:true});
    }
    if (op==='devices') return result({current:s.device,
      devices:this.db.exec('SELECT device,label,created,expires FROM sessions WHERE expires>? ORDER BY created DESC',Date.now()).toArray()});
    if (op==='logout') {
      this.db.exec('DELETE FROM sessions WHERE digest=?',digest);
      return result({ok:true},200,{'Set-Cookie':cookie('')});
    }
    if (op==='revoke' && typeof data?.device==='string' && data.device!==s.device) {
      this.db.exec('DELETE FROM sessions WHERE device=?',data.device);
      return result({ok:true});
    }
    if (!secureEqual(proof,a.verifier)) return fail('incorrect',403);
    if (op==='recovery' && data.action==='remove') {
      this.db.exec('DELETE FROM recovery');
      return result({ok:true});
    }
    if (op==='recovery' && data.action==='create' && verifier && !secureEqual(proof,verifier)) {
      this.setRecovery(a.id,data,verifier);
      return result({ok:true});
    }
    if (op==='password' && verifier) {
      this.ctx.storage.transactionSync(()=>this.rotate(data,verifier,s.device));
      return result({ok:true});
    }
    if (op==='delete') {
      this.ctx.storage.transactionSync(()=>{
        this.agents.clear();
        for (const table of ['share_keys','shares','pieces','pending','frames','sessions','recovery','account']) this.db.exec('DELETE FROM '+table);
      });
      return result({ok:true},200,{'Set-Cookie':cookie('')});
    }
    return fail('invalid');
  }
}

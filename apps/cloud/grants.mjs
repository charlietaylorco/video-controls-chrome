import {digest,grantId,parseToken,sha,grantCipher,scopes,writes,permittedSections} from '../web/access.mjs';
import {selectSections} from '../web/records.mjs';
import {secureEqual,result,fail,maxBytes} from './http.mjs';
import {serve} from './rest.mjs';
import {mcp} from './mcp.mjs';

const validTags=tags=>Array.isArray(tags)&&tags.length<=60000&&tags.every(digest)&&tags.length===new Set(tags).size;
const day=86400000;
function validGrant(g) {
  return g && grantId(g.id) && digest(g.verifier) && typeof g.label==='string' && g.label.trim().length>=1 &&
    g.label.length<=64 && !/[\x00-\x1f]/.test(g.label) && [1,7,30,90,365].includes(g.days) &&
    Array.isArray(g.scopes) && g.scopes.includes('videos:read') && g.scopes.every(s=>scopes.includes(s)) &&
    (!g.scopes.includes('lists:write') || g.scopes.includes('lists:read')) &&
    (!g.list || typeof g.list==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(g.list) && !g.scopes.some(s=>writes.includes(s)));
}
export function grants(library) {
  const db=library.db, one=(sql,...args)=>library.row(sql,...args);
  db.exec('CREATE TABLE IF NOT EXISTS grants (id TEXT PRIMARY KEY, verifier TEXT, label TEXT, scopes TEXT, list TEXT, created INTEGER, expires INTEGER, used INTEGER, revision INTEGER, count INTEGER)');
  if (!one("SELECT sql FROM sqlite_master WHERE name='grants'").sql.includes('oauth'))
    db.exec('ALTER TABLE grants ADD COLUMN oauth INTEGER DEFAULT 0');
  db.exec('CREATE TABLE IF NOT EXISTS published (grantId TEXT, tag TEXT, video TEXT, content TEXT, position INTEGER, PRIMARY KEY(grantId,tag))');
  db.exec('CREATE INDEX IF NOT EXISTS grant_position ON published(grantId,position)');
  db.exec('CREATE INDEX IF NOT EXISTS grant_video ON published(grantId,video)');
  db.exec('CREATE TABLE IF NOT EXISTS queue_order (grantId TEXT, ordinal INTEGER, position INTEGER, PRIMARY KEY(grantId,ordinal))');
  if (!one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='list_catalog'")) {
    db.exec('CREATE TABLE list_catalog (grantId TEXT PRIMARY KEY, content TEXT NOT NULL)');
    // Older publications carried memberships, but omitted empty lists.
    db.exec("UPDATE grants SET revision=-1 WHERE scopes LIKE '%\"lists:read\"%'");
  }
  db.exec('CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, grantId TEXT, body TEXT, state TEXT, created INTEGER, updated INTEGER, receipt TEXT, signature TEXT, UNIQUE(grantId,receipt))');
  if (!one("SELECT sql FROM sqlite_master WHERE name='inbox'").sql.includes('signature'))
    db.exec('ALTER TABLE inbox ADD COLUMN signature TEXT');
  db.exec('CREATE TABLE IF NOT EXISTS decisions (id TEXT PRIMARY KEY, device TEXT, expires INTEGER)');
  function remove(id) {
    if (one('SELECT oauth FROM grants WHERE id=?',id)?.oauth) library.retire(id);
    db.exec('DELETE FROM published WHERE grantId=?',id);
    db.exec('DELETE FROM queue_order WHERE grantId=?',id);
    db.exec('DELETE FROM list_catalog WHERE grantId=?',id);
    db.exec('DELETE FROM decisions WHERE id IN (SELECT id FROM inbox WHERE grantId=?)',id);
    db.exec('DELETE FROM inbox WHERE grantId=?',id);
    db.exec('DELETE FROM grants WHERE id=?',id);
  }
  function clear() {
    for (const {id} of db.exec('SELECT id FROM grants WHERE oauth=1').toArray()) library.retire(id);
    for (const table of ['published','queue_order','list_catalog','inbox','decisions','grants']) db.exec('DELETE FROM '+table);
  }
  function prune(now) {
    for (const {id} of db.exec('SELECT id FROM grants WHERE expires<=?',now).toArray()) remove(id);
    db.exec("DELETE FROM inbox WHERE state!='pending' AND updated<?",now-30*day);
  }
  function status(head) {
    const {total,due}=one('SELECT COUNT(*) AS total,SUM(revision!=?) AS due FROM grants WHERE expires>?',head,Date.now());
    return {agents:total,unpublished:due||0,inbox:total?one("SELECT COUNT(*) AS n FROM inbox INNER JOIN grants ON grants.id=inbox.grantId WHERE state='pending' AND expires>?",Date.now()).n:0};
  }
  function manage(account,data,proof,device) {
    const now=Date.now(),{id,action,head}=data||{};
    if (action==='list') {
      const grants=db.exec('SELECT id,label,scopes,list,created,expires,used,revision,count,oauth FROM grants WHERE expires>? ORDER BY created DESC',now)
        .toArray().map(g=>({...g,scopes:JSON.parse(g.scopes)}));
      return result({head:account.head,grants});
    }
    if (action==='create') {
      if (!secureEqual(account.verifier,proof)) return fail('incorrect',403);
      const g=data.grant;
      if (!validGrant(g)) return fail('invalid');
      prune(now);
      if (one('SELECT COUNT(*) AS n FROM grants').n>=8) return fail('grant_limit',409);
      if (one('SELECT id FROM grants WHERE id=?',g.id)) return fail('changed',409);
      db.exec('INSERT INTO grants VALUES(?,?,?,?,?,?,?,?,?,?,?)',g.id,g.verifier,g.label.trim(),JSON.stringify([...new Set(g.scopes)]),g.list||null,now,now+g.days*day,null,-1,0,g.oauth===true?1:0);
      return result({id:g.id});
    }
    if (action==='inbox') {
      const commands=db.exec("SELECT inbox.id,grantId AS 'grant',label,body,inbox.created FROM inbox JOIN grants ON grants.id=grantId WHERE state='pending' AND expires>? ORDER BY inbox.created LIMIT 50",now).toArray();
      return result({commands});
    }
    if (!grantId(id)) return fail('invalid');
    if (['claim','finish'].includes(action)) {
      const request=one("SELECT inbox.id FROM inbox JOIN grants ON grants.id=grantId WHERE inbox.id=? AND state='pending' AND expires>?",id,now);
      if (!request) return fail('already_reviewed',409);
      const lease=one('SELECT device FROM decisions WHERE id=? AND expires>?',id,now);
      if (lease && lease.device!==device) return fail('busy',409);
      if (action==='claim') {
        db.exec('INSERT OR REPLACE INTO decisions VALUES(?,?,?)',id,device,now+90000);
        return result({ok:true});
      }
      if (!lease&&data.state==='accepted') return fail('changed',409);
    }
    if (action==='finish' && ['accepted','declined'].includes(data.state)) {
      db.exec("UPDATE inbox SET body='',state=?,updated=? WHERE id=? AND state='pending'",data.state,now,id);
      db.exec('DELETE FROM decisions WHERE id=?',id);
      return result({ok:true});
    }
    if (action==='revoke') {remove(id);return result({ok:true});}
    if (head!==account.head || !one('SELECT id FROM grants WHERE id=? AND expires>?',id,now)) return fail('changed',409);
    const {tags,items}=data;
    if (action==='prepare' && validTags(tags)) {
      const present=new Set(db.exec('SELECT tag FROM published WHERE grantId=?',id).toArray().map(x=>x.tag));
      return result({missing:tags.filter(tag=>!present.has(tag))});
    }
    if (action==='stage' && Array.isArray(items) && items.length<=100 && items.every(item=>
        digest(item?.tag)&&digest(item?.key)&&typeof item.body==='string'&&item.body.length<=6800000&&
        item.body.length>=40&&/^[A-Za-z0-9+/=]+$/.test(item.body))) {
      const size=one('SELECT COALESCE(SUM(length(content)),0) AS size FROM published WHERE grantId=?',id).size;
      if (size+items.reduce((sum,item)=>sum+item.body.length,0)>maxBytes*2) return fail('index_size',413);
      for (const item of items) db.exec('INSERT OR IGNORE INTO published VALUES(?,?,?,?,NULL)',id,item.tag,item.key,item.body);
      return result({ok:true});
    }
    if (action==='commit' && validTags(tags)) {
      const {queue=[],catalog}=data;
      if (catalog!==undefined && (typeof catalog!=='string'||catalog.length>500000||catalog.length<40||
          !/^[A-Za-z0-9+/=]+$/.test(catalog)||!JSON.parse(one('SELECT scopes FROM grants WHERE id=?',id).scopes).includes('lists:read')))
        return fail('invalid');
      if (!Array.isArray(queue)||queue.length>tags.length||queue.length!==new Set(queue).size||
          queue.some(i=>!Number.isSafeInteger(i)||i<0||i>=tags.length)) return fail('invalid');
      const json=JSON.stringify(tags);
      const missing=one('SELECT 1 AS found FROM json_each(?) AS t WHERE NOT EXISTS (SELECT 1 FROM published WHERE grantId=? AND tag=t.value) LIMIT 1',json,id);
      if (missing) return fail('changed',409);
      // Switch the set and order together, once all encrypted rows exist.
      db.exec('DELETE FROM published WHERE grantId=? AND tag NOT IN (SELECT value FROM json_each(?))',id,json);
      db.exec('UPDATE published SET position=t.key FROM json_each(?) AS t WHERE published.grantId=? AND published.tag=t.value AND published.position IS NOT t.key',json,id);
      // Keep the queue's ordering independent of save order and page size.
      db.exec('DELETE FROM queue_order WHERE grantId=?',id);
      if (queue.length) db.exec('INSERT INTO queue_order SELECT ?,key,value FROM json_each(?)',id,JSON.stringify(queue));
      db.exec('DELETE FROM list_catalog WHERE grantId=?',id);
      if (catalog) db.exec('INSERT INTO list_catalog VALUES(?,?)',id,catalog);
      db.exec('UPDATE grants SET revision=?,count=? WHERE id=?',head,tags.length,id);
      return result({ok:true,head,count:tags.length});
    }
    return fail('invalid');
  }
  async function access(request) {
    const header=request.headers.get('Authorization'),token=parseToken(header);
    const reject=()=>result({error:'invalid_token'},401,{'WWW-Authenticate':'Bearer realm="Watchlater"'});
    if (!token) return reject();
    const verifier=await sha(header.slice(7));
    const get=()=>one('SELECT * FROM grants WHERE id=? AND expires>?',token.id,Date.now());
    const grant=get(),account=library.account();
    if (!account || account.name!==token.name || !grant || !secureEqual(verifier,grant.verifier)) return reject();
    const now=Date.now();
    if (!grant.used||now-grant.used>60000) db.exec('UPDATE grants SET used=? WHERE id=?',now,grant.id);
    grant.scopes=JSON.parse(grant.scopes);
    const cipher=await grantCipher(grant.id,token.secret);
    const checked=()=>{
      const g=get();
      if (!g || !secureEqual(verifier,g.verifier)) throw Object.assign(Error('invalid_token'),{status:401});
      if (g.revision!==grant.revision || library.account()?.head!==grant.revision)
        throw Object.assign(Error('publication_pending'),{status:409});
    };
    const sections=permittedSections(grant);
    async function unpack(entry) {
      // Enforce permissions again before any matching or snippet extraction.
      // Old publishing clients may carry fields the current grant omits.
      const data=await cipher.decrypt('item/'+entry.tag,entry.content);
      const row=selectSections(data,sections);
      if (grant.list && row?.lists) {
        const memberships=row.lists.memberships.filter(l=>l.id===grant.list);
        if (!memberships.length) return null;
        row.lists={memberships,queuePosition:null};
      }
      return row;
    }
    const view={
      grant,head:account.head,checked,
      async catalog() {
        checked();
        if (!sections.includes('lists')) throw Object.assign(Error('insufficient_scope'),{status:403});
        const entry=one('SELECT content FROM list_catalog WHERE grantId=?',grant.id);
        if (!entry) throw Object.assign(Error('catalog_unavailable'),{status:409});
        const lists=await cipher.decrypt('catalog/'+grant.revision,entry.content);
        checked();
        return lists.filter(list=>!grant.list||list.id===grant.list).map(({id,name,hidden})=>({id,name,hidden:!!hidden}));
      },
      async get(id) {
        const key=await cipher.tag('video/'+id);
        checked();
        const record=one('SELECT tag,content FROM published WHERE grantId=? AND video=? AND position IS NOT NULL',grant.id,key);
        if (!record) return null;
        const item=await unpack(record);
        checked();
        return item?.id===id?item:null;
      },
      async page(start,count,predicate,ordered=false) {
        const rows=[];
        checked();
        const total=ordered?one('SELECT COUNT(*) AS n FROM queue_order WHERE grantId=?',grant.id).n:grant.count;
        let next=start,size=0,scanned=0;
        while (next<total && next-start<400 && rows.length<count && size<5300000 && scanned<12000000) {
          const position=ordered?one('SELECT position FROM queue_order WHERE grantId=? AND ordinal=?',grant.id,next)?.position:next;
          next++;
          const entry=one('SELECT tag,content FROM published WHERE grantId=? AND position=?',grant.id,position??-1);
          if (!entry) throw Object.assign(Error('publication_pending'),{status:409});
          const item=await unpack(entry);
          if (!item) continue;
          const length=JSON.stringify(item).length;
          scanned+=length;
          if (predicate(item)) {
            rows.push(item);
            size+=length;
          }
        }
        checked();
        return {rows,next:next<total?next:null};
      },
      receipt(id) {
        return one('SELECT id,state,created,updated FROM inbox WHERE grantId=? AND id=?',grant.id,id);
      },
      async propose(change,key) {
        const id=crypto.randomUUID().replaceAll('-','');
        const body=await cipher.encrypt('command/'+id,JSON.stringify(change));
        const receipt=await cipher.tag('request/'+key);
        const fields=Object.keys(change.params).sort().map(key=>[key,change.params[key]]);
        const signature=await cipher.tag('change/'+JSON.stringify([change.name,fields]));
        checked();
        const prior=one('SELECT id,signature FROM inbox WHERE grantId=? AND receipt=?',grant.id,receipt);
        if (prior) {
          if (prior.signature!==signature) throw Object.assign(Error('request_key_reused'),{status:409});
          return view.receipt(prior.id);
        }
        if (one("SELECT COUNT(*) AS n FROM inbox WHERE state='pending'").n>=100) throw Object.assign(Error('inbox_full'),{status:429});
        db.exec("INSERT INTO inbox VALUES(?,?,?,'pending',?,?,?,?)",id,grant.id,body,now,now,receipt,signature);
        return view.receipt(id);
      }
    };
    return new URL(request.url).pathname==='/mcp'?mcp(request,view):serve(request,view);
  }
  return {status,manage,access,prune,clear};
}

#!/usr/bin/env node
// apps/build.mjs embeds the operation catalogue so the download is one
// portable file. Only a scoped agent key is ever sent to the REST API.
import {operations} from '../web/operations.mjs';
import {open,link,unlink} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';

const origin=process.env.WATCHLATER_BASE_URL||'DEFAULT_ORIGIN';
const help=[
  'Watchlater for scripts and agents',
  '',
  '  node watchlater.mjs operations',
  '  node watchlater.mjs describe <operation>',
  '  node watchlater.mjs <operation> [--field value ...] [--stdin] [--all] [--output file]',
  '',
  'Set WATCHLATER_TOKEN in the environment. Use comma-separated lists and true or false.',
  'Use --stdin for one JSON object, especially when supplying private text.',
  'Use --all to follow cursors. --output creates a new private file after the last page succeeds.',
  'A proposal needs a requestKey. Reuse it for identical retries. Check get_request for approval.',
  '',
  'Examples',
  '  node watchlater.mjs get_access',
  '  node watchlater.mjs search_library --query architecture --status unwatched',
  '  node watchlater.mjs export_content --include summaries,notes --format md --all --output library.md',
  '  node watchlater.mjs get_transcript --id M7lc1UVf-VE --start 20 --end 140 --all'
].join('\n');
const json=value=>JSON.stringify(value,null,2)+'\n';
const stop=message=>{throw Object.assign(Error(),{display:message});};
async function parameters(op,args) {
  const {properties,required}=op.schema;
  const params=Object.create(null),flags=Object.create(null);
  function put(key,value) {
    if (!Object.hasOwn(properties,key)) stop('Unknown input. Use describe to check the operation.');
    if (Object.hasOwn(params,key)) stop('Repeated input --'+key);
    params[key]=value;
  }
  while (args.length) {
    const flag=args.shift();
    if (!flag.startsWith('--')) stop('Expected an option beginning with --.');
    const key=flag.slice(2);
    if (['stdin','all','output'].includes(key)) {
      if (flags[key]) stop('Repeated option --'+key);
      flags[key]=key==='output'?args.shift():true;
      if (!flags[key]) stop('A filename is required after --output.');
      continue;
    }
    if (!Object.hasOwn(properties,key)) stop('Unknown option. Use describe to check the operation.');
    const raw=args.shift();
    if (raw===undefined) stop('Expected a value after --'+key);
    const {type}=properties[key];
    if (type==='integer' && !/^\d+$/.test(raw)) stop('Expected an integer for --'+key);
    if (type==='boolean' && !['true','false'].includes(raw)) stop('Expected true or false for --'+key);
    put(key,type==='integer'?Number(raw):type==='boolean'?raw==='true':type==='array'?raw?raw.split(','):[]:raw);
  }
  if (flags.stdin) {
    let text='';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      text+=chunk;
      if (text.length>128000) stop('Input exceeds 128,000 characters.');
    }
    let body;
    try {body=JSON.parse(text);} catch {stop('Expected one JSON object on standard input.');}
    if (!body||Array.isArray(body)||typeof body!=='object') stop('Expected one JSON object on standard input.');
    for (const [key,value] of Object.entries(body)) put(key,value);
  }
  for (const key of required) if (!Object.hasOwn(params,key)) stop('Missing --'+key);
  if (flags.all && !properties.cursor) stop('This operation returns a single result. Omit --all.');
  return {params,flags};
}
async function request(op,input,token) {
  const params={...input};
  const path=op.path.replace(/\{(\w+)\}/g,(_,key)=>{
    const value=params[key];
    if (typeof value!=='string'||!/^[\w-]+$/.test(value)) stop('Invalid path parameter.');
    delete params[key];
    return value;
  });
  const url=new URL(path,origin);
  const headers={Authorization:'Bearer '+token};
  let body;
  if (op.method==='GET') {
    for (const [key,value] of Object.entries(params)) url.searchParams.set(key,String(value));
  } else {
    headers['Content-Type']='application/json';
    body=JSON.stringify(params);
  }
  const response=await fetch(url,{method:op.method,headers,body,redirect:'error',signal:AbortSignal.timeout(90000)});
  if (!response.ok) {
    const problem=await response.json().catch(()=>({}));
    const detail=/^[a-z_]{1,64}$/.test(problem?.error)?' '+problem.error:'';
    stop('Watchlater returned HTTP '+response.status+detail+(response.status===409?
      '. Check the request key or let the library sync and restart the query.':''));
  }
  if (op.name==='export_content') return {
    text:await response.text(),next:response.headers.get('X-Next-Cursor'),
    revision:Number(response.headers.get('X-Revision')),count:Number(response.headers.get('X-Record-Count'))
  };
  return response.json();
}
async function* run(op,params,all,token) {
  const exporting=op.name==='export_content',format=params.format||'md';
  const groups=['list_lists','list_channels','list_categories'].includes(op.name)?new Map():null;
  let revision,header,previous=false,result;
  const seen=new Set();
  if (exporting && all && format==='json') yield '[';
  for (;;) {
    const page=await request(op,params,token);
    if (!all) {
      if (exporting && page.next) console.error('More available. Pass --cursor '+page.next+' or use --all.');
      yield exporting?page.text:json(page);
      return;
    }
    revision??=page.revision;
    if (!Number.isSafeInteger(revision)||page.revision!==revision) stop('The library changed. Restart the export.');
    if (exporting) {
      if (format==='csv') {
        const index=page.text.indexOf('\r\n')+2;
        const first=page.text.slice(0,index);
        if (index<2||header&&header!==first) stop('The CSV columns changed. Restart the export.');
        yield header?page.text.slice(index):page.text;
        header=first;
      } else if (page.count) {
        if (format==='json') {
          const inner=page.text.trim().slice(1,-1);
          yield (previous?',':'')+inner;
        } else {
          if (previous && format==='md') yield '\n---\n\n';
          if (previous && format==='txt') yield '\n\n';
          yield page.text;
        }
        previous=true;
      }
    } else {
      const field=op.name==='get_transcript'?'lines':'items';
      result??={...page,next:null,[field]:[]};
      for (const row of page[field]) {
        // A server page covers videos. Reassemble each group in library
        // order across pages, keeping same-named lists distinct by ID.
        if (groups) {
          const key=row.id??row.name;
          const prior=groups.get(key);
          if (prior) {
            prior.videoIds.push(...row.videoIds);
            continue;
          }
          groups.set(key,row);
        }
        result[field].push(row);
      }
    }
    if (!page.next) break;
    if (seen.has(page.next)||!/^\d+-\d+$/.test(page.next)) stop('Invalid pagination cursor.');
    seen.add(page.next);
    params.cursor=page.next;
  }
  if (!exporting) yield json(result);
  else if (format==='json') yield ']\n';
}
async function write(stream,path) {
  if (!path) {
    for await (const chunk of stream) if (!process.stdout.write(chunk)) await once(process.stdout,'drain');
    return;
  }
  // Publish the complete file atomically. Never truncate an existing export
  // or leave a partial export behind if the revision changes.
  const temp=join(dirname(path),'.watchlater-'+randomUUID()+'.tmp');
  const file=await open(temp,'wx',0o600);
  try {
    try {
      for await (const chunk of stream) await file.writeFile(chunk);
      await file.sync();
    } finally {await file.close();}
    await link(temp,path);
  } finally {await unlink(temp);}
}
async function main() {
  const [name,...args]=process.argv.slice(2);
  if (!name||['--help','-h','help'].includes(name)) return console.log(help);
  if (name==='operations') return console.log(JSON.stringify(operations.map(({name,scope,description})=>
    ({name,scope,description})),null,2));
  const op=operations.find(item=>item.name===(name==='describe'?args[0]:name));
  if (!op) stop('Unknown operation. Use operations for the complete list.');
  if (name==='describe') return console.log(JSON.stringify(op,null,2));
  const {params,flags}=await parameters(op,args);
  const token=process.env.WATCHLATER_TOKEN;
  if (!/^wl1\.[a-z0-9][a-z0-9_-]{2,31}\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token||''))
    stop('Set WATCHLATER_TOKEN to a scoped agent key.');
  if (!/^https:\/\/watchlater-library\.[a-z0-9-]+\.workers\.dev$/.test(origin) &&
      !/^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(origin)) stop('Set WATCHLATER_BASE_URL to the Watchlater server origin.');
  await write(run(op,params,flags.all,token),flags.output);
}
process.stdout.on('error',error=>{process.exit(error.code==='EPIPE'?0:1);});
main().catch(error=>{
  console.error(error.display||({EEXIST:'Output already exists. Choose a new filename.',
    ENOENT:'Output directory not found.',EACCES:'Cannot write to that directory.'})[error.code]||
    'Unable to finish. Check the connection and output location.');
  process.exitCode=1;
});

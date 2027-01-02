#!/usr/bin/env node
// Standard input/output transport for MCP clients without custom HTTP headers.
// Credentials stay in the launching environment. Logs never go to stdout.
import {createInterface} from 'node:readline';
const token=process.env.WATCHLATER_TOKEN;
const endpoint=process.env.WATCHLATER_MCP_URL||'DEFAULT_ENDPOINT';
if (!/^wl1\.[a-z0-9_-]{3,32}\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token||'') ||
    !/^https:\/\/watchlater-library\.[a-z0-9-]+\.workers\.dev\/mcp$/.test(endpoint) &&
    !/^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}\/mcp$/.test(endpoint)) {
  console.error('Set WATCHLATER_TOKEN and WATCHLATER_MCP_URL for your Watchlater server.');
  process.exit(1);
}
const pending=new Map(),lines=createInterface({input:process.stdin,crlfDelay:Infinity});
const reply=message=>process.stdout.write(JSON.stringify(message)+'\n');
let negotiated='2025-11-25';
async function send(line) {
  let message;
  try {message=JSON.parse(line);}
  catch {reply({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}});return;}
  const {method,params,id}=message||{};
  if (method==='notifications/cancelled') {pending.get(params?.requestId)?.abort();return;}
  const version=params?._meta?.['io.modelcontextprotocol/protocolVersion']||negotiated;
  const controller=new AbortController();
  if (id!==undefined) pending.set(id,controller);
  try {
    const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream',
      Authorization:'Bearer '+token,'MCP-Protocol-Version':version,'Mcp-Method':method};
    if (['tools/call','prompts/get','resources/read'].includes(method)) headers['Mcp-Name']=params?.name||params?.uri;
    const response=await fetch(endpoint,{method:'POST',headers,body:line,redirect:'error',
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])});
    if (id===undefined) return;
    const packet=await response.json();
    if (packet.jsonrpc!=='2.0'||packet.id!==id) throw Error('Invalid response');
    if (method==='initialize'&&packet.result?.protocolVersion) negotiated=packet.result.protocolVersion;
    reply(packet);
  } catch {
    if (id!==undefined&&!controller.signal.aborted)
      reply({jsonrpc:'2.0',id,error:{code:-32603,message:'Check the Watchlater connection, token and expiry.'}});
  } finally {if (id!==undefined) pending.delete(id);}
}
lines.on('line',line=>{
  if (!line.trim()) return;
  if (line.length>128000||pending.size>=32) {
    reply({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Message too large or too many requests.'}});
    return;
  }
  void send(line);
});

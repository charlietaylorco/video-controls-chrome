// Provider requests are only possible after authentication. Each request uses
// the caller's own credentials. None are persisted in Worker configuration.
import { generate } from '../../scripts/luna-generation.mjs';
import { chat } from '../../scripts/luna-stream.mjs';
import summaryPrompt from '../../scripts/youtube-summary.txt';
import chatPrompt from '../../scripts/youtube-chat.txt';
import { fail, result, readJSON } from './http.mjs';

// The pinned Workers runtime rejects redirect:"error" before sending even
// a valid request. Use manual mode and reject every redirect ourselves.
async function providerFetch(url,options) {
  const response=await fetch(url,{...options,redirect:'manual'});
  if (response.status>=300 && response.status<400) {
    await response.body?.cancel();
    throw Error('Provider redirected');
  }
  return response;
}

const providers = {
  reader: {
    origin:'https://readwise.io',
    methods:[
      /^GET \/api\/v2\/auth\/$/, /^GET \/api\/v3\/list\/$/,
      /^POST \/api\/v3\/save\/$/, /^PATCH \/api\/v3\/update\/[\w-]+\/$/, /^DELETE \/api\/v3\/delete\/[\w-]+\/$/
    ],
    scheme:'Token '
  },
  raindrop: {
    origin:'https://api.raindrop.io',
    methods:[/^GET \/rest\/v1\/collections(\/childrens)?$/, /^POST \/rest\/v1\/raindrop$/],
    scheme:'Bearer '
  }
};
function forward(response,type='application/json') {
  const headers = new Headers({'Content-Type':type, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
  if (response.headers.has('Retry-After')) headers.set('Retry-After',response.headers.get('Retry-After'));
  return new Response(response.body,{status:response.status,headers});
}
async function integration(op,{path,method,body,key}) {
  const p=providers[op];
  if (!validToken(key) || typeof path!=='string' || path.length>3000 || !path.startsWith('/')) return fail('invalid');
  const url=new URL(path,p.origin);
  if (url.origin!==p.origin || url.username || url.password || url.hash ||
      !p.methods.some(pattern=>pattern.test(method+' '+url.pathname))) return fail('invalid');
  const limit=op==='reader'&&method==='PATCH'?3100000:150000;
  if (method==='GET' && body || body && (typeof body!=='string' || body.length>limit)) return fail('invalid');
  return forward(await providerFetch(url,{method,signal:AbortSignal.timeout(16000),
    headers:{Authorization:p.scheme+key,'Content-Type':'application/json'},body:body||undefined}));
}
const validToken = value=>typeof value==='string' && /^[\x21-\x7e]{1,1024}$/.test(value);
async function youtube(op,{id,key,handle}) {
  const request = (url,headers={})=>providerFetch(url,{headers,signal:AbortSignal.timeout(12000)});
  if (op==='channels') {
    if (typeof id==='string' && /^UC[\w-]{22}$/.test(id))
      return forward(await request('https://www.youtube.com/feeds/videos.xml?channel_id='+id),'application/xml');
    if (typeof handle!=='string' || handle.length>100 || !validToken(key)) return fail('channel_id');
    const url = new URL('https://www.googleapis.com/youtube/v3/channels');
    url.search = new URLSearchParams({part:'snippet',forHandle:handle});
    return forward(await request(url,{'X-Goog-Api-Key':key}));
  }
  if (typeof id!=='string' || !/^[\w-]{11}$/.test(id)) return fail('invalid');
  if (op==='metadata') {
    if (validToken(key)) {
      const response=await request('https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id='+id,{'X-Goog-Api-Key':key});
      const video=response.ok && (await response.json()).items?.[0];
      if (video?.snippet) {
        const {title,channelTitle:author,publishedAt,channelId,description}=video.snippet;
        const duration=video.contentDetails?.duration?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
        return result({id,title,author,publishedAt,description,channels:[{id:channelId,name:author,url:'https://www.youtube.com/channel/'+channelId}],
          duration:duration ? (+duration[1]||0)*3600+(+duration[2]||0)*60+(+duration[3]||0) : null});
      }
    }
    const url=new URL('https://www.youtube.com/oembed');
    url.search=new URLSearchParams({url:'https://www.youtube.com/watch?v='+id,format:'json'});
    const response=await request(url);
    if (!response.ok) return fail('metadata',404);
    const body=await response.json();
    const channel = /^https:\/\/www\.youtube\.com\/(@[\w.-]+|channel\/[\w-]+)$/.exec(body.author_url);
    return result({id,title:body.title,author:body.author_name,channels:channel?[{name:body.author_name,
      id:channel[1].replace('channel/',''),url:channel[0],handle:channel[1].startsWith('@') ? channel[1] : ''}]:[]});
  }
  // Creator-authorised caption downloads only. Never use browser cookies.
  if (!validToken(key)) return fail('no_captions');
  const headers={Authorization:'Bearer '+key};
  const list=await request('https://www.googleapis.com/youtube/v3/captions?part=snippet&videoId='+id,headers);
  if (!list.ok) return fail('no_captions',403);
  const tracks=(await list.json()).items?.filter(t=>t.snippet?.videoId===id&&!t.snippet?.isDraft)||[];
  const track=tracks.find(t=>t.snippet.language==='en') || tracks[0];
  if (!track?.id) return fail('no_captions',404);
  const response=await request('https://www.googleapis.com/youtube/v3/captions/'+encodeURIComponent(track.id)+'?tfmt=vtt',headers);
  return response.ok ? forward(response,'text/vtt') : fail('no_captions',403);
}
export async function providerRequest(op,request) {
  const input=await readJSON(request,op==='generate'||op==='reader'?4500000:512000);
  if (!input) return fail('invalid');
  if (Object.hasOwn(providers,op)) return integration(op,input);
  if (['metadata','channels','captions'].includes(op)) return youtube(op,input);
  if (!validToken(input.key)) return result({error:'missing_key'});
  if (op==='generate') return result(await generate(input.data,input.key,providerFetch,summaryPrompt.trim()));
  if (op!=='chat') return fail('invalid');
  const controller=new AbortController();
  const encoder=new TextEncoder();
  const stream=new ReadableStream({
    async start(sink) {
      const send=data=>{ if (!controller.signal.aborted) sink.enqueue(encoder.encode(JSON.stringify(data)+'\n')); };
      try { send(await chat(input.data,input.key,providerFetch,send,controller.signal,chatPrompt.trim())); }
      catch { send({error:'api'}); }
      finally { if (!controller.signal.aborted) sink.close(); }
    },
    cancel(){controller.abort();}
  });
  return new Response(stream,{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}

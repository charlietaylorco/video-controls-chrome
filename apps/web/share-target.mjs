import {externalId} from './records.mjs';

// A share is a navigation to the Add video form. Never accept account
// commands, a destination URL, credentials, or a generation flag here.
export async function shareTarget(request) {
  const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
  const failed=status=>new Response(null,{headers,status});
  if (request.method!=='POST') return failed(405);
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/x-www-form-urlencoded')
    return failed(415);
  const max=24576;
  if (Number(request.headers.get('Content-Length'))>max || !request.body) return failed(413);
  const buffer=new Uint8Array(max);
  let length=0;
  const reader=request.body.getReader();
  try {
    for(;;) {
      const {value,done}=await reader.read();
      if (done) break;
      if (length+value.byteLength>max) {
        void reader.cancel().catch(()=>{});
        return failed(413);
      }
      buffer.set(value,length);
      length+=value.byteLength;
    }
  } catch {return failed(400);}
  const form=new URLSearchParams(new TextDecoder().decode(buffer.subarray(0,length)));
  const ids=new Set();
  // Some senders put the URL in text. A pasted tracking suffix, private
  // comment and original title never enter the redirect or library.
  for (const field of [...form.getAll('url'),...form.getAll('text')]) {
    for (const link of field.match(/https?:\/\/[^\s<>"']+/gi)||[]) {
      const id=externalId(link.replace(/[),.!?;:\]]+$/,''));
      if (id) ids.add(id);
    }
  }
  const id=ids.size===1?[...ids][0]:'invalid';
  return new Response(null,{status:303,headers:{...headers,
    Location:new URL('/summaries.html#add='+id,request.url).href}});
}

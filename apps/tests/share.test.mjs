import test from 'node:test';
import assert from 'node:assert/strict';
import {shareTarget} from '../web/share-target.mjs';
const origin='http://127.0.0.1:8797';
const id='abcdefghijk';
function post(fields) {
  return new Request(origin+'/share',{method:'POST',body:new URLSearchParams(fields)});
}
test('share accepts one public YouTube identifier and drops text, tracking data and commands',async()=>{
  const link='https://youtu.be/'+id+'?si=private';
  for(const body of [{url:link},{text:'Private message with a video ('+link+').'},
    {text:link,url:'https://m.youtube.com/shorts/'+id,generate:'true',next:'https://external.invalid'}]) {
    const res=await shareTarget(post(body));
    assert.equal(res.status,303);
    assert.equal(res.headers.get('Location'),origin+'/summaries.html#add='+id);
    assert.equal(res.headers.get('Cache-Control'),'no-store');
  }
  for (const body of [{url:'https://youtube.com.example/watch?v='+id},{text:link+' https://youtu.be/ABCDEFGHIJK'},
    {url:'javascript:alert(1)'},{url:'https://bad@www.youtube.com/watch?v='+id}]) {
    assert.equal((await shareTarget(post(body))).headers.get('Location'),origin+'/summaries.html#add=invalid');
  }
  assert.equal((await shareTarget(new Request(origin+'/share'))).status,405);
  assert.equal((await shareTarget(new Request(origin+'/share',{method:'POST',body:'abc'}))).status,415);
  assert.equal((await shareTarget(post({text:'x'.repeat(24577)}))).status,413);
});
test('the local Worker handles a share without a signed-in session',async()=>{
  const res=await fetch(post({url:'https://youtu.be/'+id}),{redirect:'manual'});
  assert.equal(res.status,303);
  assert.equal(res.headers.get('Location'),origin+'/summaries.html#add='+id);
  assert.equal(res.headers.get('Set-Cookie'),null);
});

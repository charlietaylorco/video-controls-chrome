const {test} = require('node:test');
const assert = require('node:assert/strict');
require('../summary-history-core.js');
const {calculate,range,midnight,dateKey} = MVSHistoryCore;

const now = new Date(2026,11,19,12).getTime();
const today = midnight(now);
function session(id,start,seconds,rate=1) {
  const end = start+seconds*1000;
  return {id,start,end,parts:[{start,end,rate,from:0,to:seconds*rate}],source:'Queue',category:'art',channel:'Studio'};
}
test('Watching unions simultaneous streams while preserving actual content, rates and repeat sessions',()=>{
  const visits = [session('a',today+60000,60,2),session('b',today+20000,30),session('a',today,90,1.5)];
  visits[0].finished = true;
  const s = calculate(visits,range(visits,7,now));
  assert.equal(s.watch,120);
  assert.equal(s.played,180);
  assert.equal(s.media,285);
  assert.equal(s.days.get(today),120);
  assert.equal(s.videos.get('a'),150);
  assert.equal(s.rates.get(1.5),90);
  assert.equal(s.sessions.length,3);
  assert.equal(s.finished,1);
  assert.equal(s.channels.get('Studio'),180);
  assert.equal(s.sources.get('Queue'),180);
  assert.equal(s.calendar.length,7);
});
test('Watching splits a session across midnight, clips it to date filters and leaves gaps out',()=>{
  const visit = session('a',today-30000,60,2);
  const after = session('a',today+3600000,120);
  visit.parts.push(...after.parts);
  visit.end = after.end;
  visit.finished = true;
  const all = calculate([visit],range([visit],0,now));
  assert.deepEqual(all.calendar.map(d=>[dateKey(d.time),d.value]),[['2026-12-18',30],['2026-12-19',150]]);
  assert.deepEqual([all.hours[23],all.hours[0],all.hours[1]],[30,30,120]);
  const day = calculate([visit],range([visit],1,now));
  assert.equal(day.watch,150);
  assert.equal(day.media,180);
  assert.equal(day.finished,1);
  assert.equal(calculate([visit],{start:midnight(today,-1),end:today}).finished,0);
});

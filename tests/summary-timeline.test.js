const {test} = require('node:test');
const assert = require('node:assert/strict');
require('../luna-metadata.js');
require('../summary-timeline.js');
const {parse, tile} = MVSSummaryTimeline;
const id = 'review00001';
const base = 'https://i.ytimg.com/sb/'+id+'/storyboard3_L$L/$N.jpg?sqp=example';
const spec = base+'|48#27#100#10#10#0#default#rs$small|80#45#52#10#10#5000#M$M#rs$medium|160#90#52#5#5#5000#M$M#rs$large';

test('timeline uses the supplied interval and level, including sheet boundaries and the partial last sheet',()=>{
  const [small,medium,level] = parse(id,spec);
  assert.equal(medium.width,80);
  const url = n=>base.replace('$L','2').replace('$N','M'+n)+'&sigh=rs$large';
  assert.deepEqual(tile(level,0,257),{url:url(0),x:0,y:0});
  assert.deepEqual(tile(level,124.99,257),{url:url(0),x:640,y:360});
  assert.deepEqual(tile(level,125,257),{url:url(1),x:0,y:0});
  assert.deepEqual(tile(level,257,257),{url:url(2),x:160,y:0});
  assert.deepEqual(tile(small,257,257),{
    url:base.replace('$L','0').replace('$N','default')+'&sigh=rs$small',x:432,y:243
  });
});

test('timeline skips invalid levels without renumbering and only accepts YouTube sheets for this video',()=>{
  const [level] = parse(id,base+'|bad|160#90#1#1#1#1000#M$M#rs$test');
  assert.ok(tile(level,0,1).url.includes('/storyboard3_L1/M0.jpg?'));
  for (const bad of [null, {}, '',spec.replace(id,'otherCard02'), spec.replace('https:','http:'),
    spec.replace('i.ytimg.com','i.ytimg.com.example.com'), spec.replace('i.ytimg.com','user@i.ytimg.com'),
    spec.replace('/sb/','/vi/'),base+'|160#90#100#0#1#250#M$M#rs$s',
    base+'|160#90#2#1#1#5000#../foo#rs$s',base+'|160#90#2#1#1#5000#M$M#sig&extra=2'])
    assert.deepEqual(parse(id,bad),[]);
});

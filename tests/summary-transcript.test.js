const {test} = require('node:test');
const assert = require('node:assert/strict');
require('../summary-transcript.js');
const {prepare,wordAt} = MVSSummaryTranscript;

function captions(entries) {
  let content = '';
  const cues = entries.map(([seconds,text])=>{
    const offset = content.length;
    content += text+' ';
    return [offset,seconds];
  });
  return prepare(content,cues).lines;
}

test('caption paragraphs keep a thought together across the target duration and split inside a cue',()=>{
  const lines = captions([[0,'We walked the whole way with'],[18,'Dr.'],[20,'Smith and decided'],
    [22,'to wait. Then we'],[25,'went home.']]);
  assert.deepEqual(lines.map(c=>c.paragraph),[true,false,false,false,false]);
  const cue = lines[3];
  assert.equal(cue.text.slice(0,cue.split),'to wait. ');
  assert.equal(cue.text.slice(cue.split),'Then we');
  assert.equal(cue.seconds,22);
  assert.equal(wordAt(cue,lines[4],22.7),cue.split);
  assert.equal(wordAt(cue,lines[4],23.3),cue.text.indexOf('we'));
});

test('sentences, estimated pauses and a safety limit guide breaks in timed speech',()=>{
  const lines = captions([[0,'word '.repeat(57)+'until'],[21,'we finish.”'],
    [23,'A new sentence'],[41,'without punctuation'],[47,'after a pause']]);
  assert.deepEqual(lines.map(c=>c.paragraph),[true,false,true,false,true]);
  const run = captions([[0,'no punctuation '.repeat(28)],[8,'more speech']]);
  assert.ok(run[1].paragraph);
});

test('invalid cues cannot hide the intro, untimed text, emoji or later phrases',()=>{
  const content = 'Intro 🌞 first word last.';
  assert.deepEqual(prepare(content,[]),{intro:content,lines:[]});
  const {intro,lines} = prepare(content,[[0,-1],[6,0],[6,1],[9,1],[8,3],[15,0],[20,3],[999,4]]);
  assert.equal(intro,'Intro');
  assert.deepEqual(lines.map(c=>[c.seconds,c.text]),[[0,'🌞'],[1,'first word'],[3,'last.']]);
});

test('fractional progress moves both ways, respects fast cues and avoids stretching across silence',()=>{
  const [cue,next] = captions([[1,'One two three four'],[3,'Next phrase']]);
  const spoken = seconds=>cue.text.slice(0,wordAt(cue,next,seconds)).trim();
  assert.equal(spoken(1),'One');
  assert.equal(spoken(1.6),'One two');
  assert.equal(spoken(2.7),cue.text);
  assert.equal(spoken(1.25),'One');
  assert.equal(wordAt(cue,{seconds:20},2.9),cue.text.length);
  assert.equal(wordAt(cue,{seconds:1},1),cue.text.length);
  assert.equal(wordAt(next,undefined,3.4),next.text.length);
});

test('captions without spaces can still reveal one word at a time',()=>{
  const [cue,next] = captions([[0,'今日は良い天気です。'],[4,'散歩しましょう。']]);
  const first = wordAt(cue,next,0);
  assert.ok(first > 0 && first < cue.text.length);
  assert.equal(wordAt(cue,next,3.99),cue.text.length);
});

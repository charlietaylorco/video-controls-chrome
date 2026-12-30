import {problem} from './api.mjs';
const timestamp=/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,]\d+)?$/;
function seconds(value) {
  const match=timestamp.exec(value);
  if (!match || Number(match[3])>=60 || match[1] && Number(match[2])>=60) return;
  const time=Number(match[1]||0)*3600+Number(match[2])*60+Number(match[3]);
  if (Number.isSafeInteger(time)) return time;
}
const entities={amp:'&',gt:'>',lt:'<',quot:'"',apos:"'",nbsp:' '};
function clean(line) {
  return line.replace(/<[^>\n]+>/g,'').replace(/&(amp|gt|lt|quot|apos|nbsp);/g,(_,name)=>entities[name]).trim();
}
// Preserve UTF-16 offsets used by the extension for citations and note links.
export function parseTranscript(source) {
  if (typeof source!=='string'||source.length>2000000) throw problem('too_long');
  const text=source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
  const cues=[],parts=[];
  let length=0;
  function append(at,body) {
    const line=clean(body);
    if (!line) return;
    if (length) length++;
    if (at!==undefined) {
      if (at<(cues.at(-1)?.[1]??0)) throw problem('timestamps');
      cues.push([length,at]);
    }
    length+=line.length;
    parts.push(line);
  }
  if (/^WEBVTT\b|^\s*[\d:.,]+\s+-->/m.test(text)) {
    for (const block of text.split(/\n[ \t]*\n+/)) {
      const lines=block.split('\n');
      if (/^(?:NOTE\b|STYLE\b|REGION\b)/.test(lines[0])) continue;
      const i=lines.findIndex(line=>line.includes('-->'));
      if (i<0) continue;
      const at=seconds(lines[i].trim().split(/\s+/)[0]);
      if (at===undefined) throw problem('timestamps');
      append(at,lines.slice(i+1).join(' '));
    }
  } else {
    let pending;
    for (const line of text.split('\n')) {
      const match=line.match(/^\s*\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?(?:\s+|$)(.*)/);
      if (match && seconds(match[1])!==undefined) {
        pending=seconds(match[1]);
        if (!match[2]) continue;
        append(pending,match[2]);
      } else if (line.trim()) append(pending,line);
      else continue;
      pending=undefined;
    }
  }
  if (!length) throw problem('empty_transcript');
  if (length>1000000) throw problem('too_long');
  return {content:parts.join(' '),cues};
}

// Caption positions are UTF-16 offsets into the saved text. Paragraph breaks
// are display-only. Both halves of a split cue seek to the same saved time.
(() => {
  const secondsPerWord = .38;
  function paragraphBreak(sentences,previous,next,length,elapsed) {
    const due = elapsed >= 20 || length >= 220;
    const gap = next.seconds-previous.seconds;
    if (!due && gap < 5) return;
    const words = previous.text.match(/\S+/gu)?.length || 0;
    const paused = gap-words*secondsPerWord >= 4;
    if (!due && !paused) return;

    // Include the next phrase so an unfinished cue isn't mistaken for a
    // complete sentence at the end of the tokenizer's input.
    const text = previous.text;
    let split;
    if (sentences) {
      const context = text+' '+next.text.slice(0,100);
      for (const {index} of sentences.segment(context)) {
        if (index > text.length+1) break;
        if (!index || /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc)|\b[A-Z])\.\s*$/u.test(context.slice(0,index))) continue;
        if (index === text.length+1) return text.length;
        if (due) split = index;
      }
    } else if (/[.!?。！？…]["'”’)]*$/u.test(text)) return text.length;
    if (split) return split;
    // Bound long runs without punctuation, preferring a clause or a pause.
    if (length >= 380 || (due && (paused || /[,;:—，]$/u.test(text)))) return text.length;
  }

  function prepare(content,cues) {
    const timed = [];
    for (const [offset,seconds] of cues || []) {
      const prior = timed.at(-1);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= content.length ||
          !Number.isSafeInteger(seconds) || seconds < 0 ||
          prior && (offset <= prior.offset || seconds < prior.seconds)) continue;
      timed.push({offset,seconds});
    }
    const intro = content.slice(0,timed[0]?.offset).trim();
    for (const [i,cue] of timed.entries()) {
      const raw = content.slice(cue.offset,timed[i+1]?.offset);
      cue.text = raw.trim();
      cue.space = /^\s/u.test(raw) || /\s/u.test(content[cue.offset-1] || '');
    }
    const lines = timed.filter(cue=>cue.text);
    const sentences = typeof Intl.Segmenter === 'function' && new Intl.Segmenter(undefined,{granularity:'sentence'});
    let length = 0, start;
    for (const [i,cue] of lines.entries()) {
      const previous = lines[i-1];
      const split = previous && paragraphBreak(sentences,previous,cue,length,cue.seconds-start);
      if (split !== undefined) {
        if (split < previous.text.length) {
          previous.split = split;
          start = previous.seconds;
          length = previous.text.length-split;
        } else length = 0;
      }
      cue.paragraph = !length;
      if (!length) start = cue.seconds;
      length += cue.text.length + (!cue.paragraph && cue.space ? 1 : 0);
    }
    return {intro,lines};
  }

  // Only segment a phrase once it reaches the playhead. Use dictionary
  // boundaries for languages that don't put spaces between words.
  let words;
  function wordStarts(text) {
    if (typeof Intl.Segmenter === 'function' && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(text)) {
      words ??= new Intl.Segmenter(undefined,{granularity:'word'});
      const starts = [];
      for (const part of words.segment(text)) if (part.isWordLike) starts.push(part.index);
      if (starts.length) return starts;
    }
    return Array.from(text.matchAll(/\S+/gu),m=>m.index);
  }
  function wordAt(cue,next,seconds) {
    const starts = cue.starts ??= wordStarts(cue.text);
    const step = next ? Math.min(.6,(next.seconds-cue.seconds)/starts.length) : secondsPerWord;
    const index = step > 0 ? Math.floor((seconds-cue.seconds)/step) : starts.length-1;
    return starts[index+1] ?? cue.text.length;
  }
  globalThis.MVSSummaryTranscript = {prepare,wordAt};
})();

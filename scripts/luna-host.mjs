// Helium starts one process per request. No listener, transcript files or key in the browser.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';
import { chat } from './luna-chat.mjs';
import { generate as run, prompt as instructions } from './luna-generation.mjs';

const defaultSummary = readFileSync(new URL('./youtube-summary.txt', import.meta.url), 'utf8').trim();
export const prompt = data => instructions(data,defaultSummary);
export const generate = (data,key,request = fetch) => run(data,key,request,defaultSummary);

async function receive() {
  let buf = Buffer.alloc(0);
  for await (const bytes of process.stdin.iterator({destroyOnReturn:false})) {
    buf = Buffer.concat([buf, bytes]);
    if (buf.length < 4) continue;
    const length = buf.readUInt32LE(0);
    if (length > 4500000) break;
    if (buf.length >= length + 4) return JSON.parse(buf.subarray(4, length + 4).toString());
  }
  throw new Error('input');
}
function writeMessage(message) {
  const bytes = Buffer.from(JSON.stringify(message)), header = Buffer.alloc(4);
  header.writeUInt32LE(bytes.length);
  process.stdout.write(Buffer.concat([header, bytes]));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let result;
  try {
    const data = await receive();
    const key = parseEnv(readFileSync(new URL('../.env.local', import.meta.url), 'utf8')).OPENAI_API_KEY;
    if (data?.task === 'chat') {
      const controller = new AbortController();
      process.stdin.once('end',()=>controller.abort());
      process.stdin.resume();
      result = await chat(data,key,fetch,writeMessage,controller.signal);
    } else result = data?.check === true ? { ready: Boolean(key) } : await generate(data, key);
  } catch { result = { error: 'missing_key' }; }
  process.stdin.destroy();
  writeMessage(result);
}

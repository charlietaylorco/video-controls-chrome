import { readFileSync } from 'node:fs';
import { chat as stream } from './luna-stream.mjs';

const defaultChat = readFileSync(new URL('./youtube-chat.txt', import.meta.url), 'utf8').trim();
export const chat = (data,key,request,emit,signal) => stream(data,key,request,emit,signal,defaultChat);

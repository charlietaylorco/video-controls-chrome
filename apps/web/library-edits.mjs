import {problem} from './api.mjs';

// A queued entry identifies a particular save. A later save of the same video
// gets a different timestamp, so a delayed command cannot claim its place.
export async function queueVideo(app,row,position) {
  if (!['first','last','remove'].includes(position)) throw problem('invalid');
  const change=async()=>{
    const {summariesQueue=[]}=await app.store.storage.local.get('summariesQueue');
    if (summariesQueue.some(entry=>entry.id===row.id && entry.playingIn)) throw problem('busy');
    const next=summariesQueue.filter(entry=>entry.id!==row.id);
    const entry={id:row.id,savedAt:row.savedAt};
    if (position==='first') next.unshift(entry);
    if (position==='last') next.push(entry);
    if (!MVSBackup.equal(summariesQueue,next)) await app.store.storage.local.set({summariesQueue:next});
  };
  return navigator.locks?navigator.locks.request('queue-'+app.account.id,change):change();
}

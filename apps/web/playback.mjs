import {action} from './ui.mjs';

export function playerRetry(card,retryPlayer) {
  const retry=action('Retry player',retryPlayer,'wl-retry-player');
  // The isolated player reports a failed YouTube API after 16 seconds. If
  // our iframe itself never loaded, it can't send even that message.
  const timeout=setTimeout(()=>update({unavailable:true}),20000);
  function update({unavailable}) {
    clearTimeout(timeout);
    if (unavailable) card.querySelector('.player-heading').after(retry);
    else retry.remove();
  }
  return {update,remove(){clearTimeout(timeout);retry.remove();}};
}

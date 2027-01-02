import {node,action} from './ui.mjs';

// The hosted player runs on a different origin. Keep controls beside it and
// only offer speeds advertised by the current YouTube video.
export function playbackControls(card,setRate,retryPlayer,storage) {
  const bar=node('div',undefined,'wl-speeds');
  bar.setAttribute('role','group');
  bar.ariaLabel='Playback speed';
  const menu=node('select');
  menu.ariaLabel='Current playback speed';
  let rate=1,available=[];
  const label=value=>Number(value.toFixed(3))+'×';
  const change=value=>{
    if (value!=null && value!==rate) setRate(value);
    // A rate change is a request. Only report the value the player confirms.
    menu.value=String(rate);
  };
  async function step(direction) {
    const setting=(await storage.get('adjustmentStep')).adjustmentStep;
    const distance=Number.isFinite(setting)&&setting>0?setting:.1;
    if (!bar.isConnected) return;
    const candidates=available.filter(value=>direction*(value-rate)>0);
    if (!candidates.length) return;
    const target=rate+direction*distance;
    change(candidates.reduce((a,b)=>Math.abs(a-target)<=Math.abs(b-target)?a:b));
  }
  menu.onchange=()=>change(Number(menu.value));
  const less=action('−',()=>step(-1)), more=action('+',()=>step(1));
  less.ariaLabel='Slower';
  more.ariaLabel='Faster';
  const presets=[1,2,3].map(value=>action(label(value),()=>change(value)));
  bar.append(less,menu,more,...presets);
  bar.hidden=true;
  card.querySelector('.player-heading').after(bar);
  const retry=action('Retry player',retryPlayer,'wl-retry-player');
  // The isolated player reports a failed YouTube API after 16 seconds. If
  // our iframe itself never loaded, it can't send even that message.
  const timeout=setTimeout(()=>update({unavailable:true}),20000);
  function update(data) {
    clearTimeout(timeout);
    if (data.unavailable) {
      bar.hidden=true;
      bar.after(retry);
      return;
    }
    retry.remove();
    if (Array.isArray(data.rates)) {
      const next=[...new Set(data.rates.slice(0,64).filter(v=>Number.isFinite(v)&&v>=.01&&v<=16))].sort((a,b)=>a-b);
      if (String(available)!==String(next)) {
        available=next;
        menu.replaceChildren(...available.map(value=>new Option(label(value),String(value))));
      }
    }
    if (Number.isFinite(data.rate)) rate=data.rate;
    bar.hidden=available.length<2;
    menu.value=String(rate);
    less.disabled=rate<=available[0];
    more.disabled=rate>=available.at(-1);
    presets.forEach((button,index)=>{
      button.hidden=!available.includes(index+1);
      button.setAttribute('aria-pressed',String(rate===index+1));
    });
  }
  return {update,remove(){clearTimeout(timeout);bar.remove();retry.remove();}};
}

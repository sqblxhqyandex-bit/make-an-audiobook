// Live processing ETA only. Chapter badges describe listening length separately.
(() => {
 function duration(seconds){if(seconds<60)return Math.max(5,Math.ceil(seconds/5)*5)+' sec';if(seconds<3600)return Math.ceil(seconds/60)+' min';return(seconds/3600).toFixed(1)+' hr';}
 function estimate(state,now,{engine}={}){
  if(!state||state.phase!=='generating'||state.completedChars>=state.totalChars)return'Estimating remaining time…';
  const fast=engine==='fast',elapsed=now-state.synthesisStarted;
  if(!state.synthesisStarted||state.newChars<80||state.segments<(fast?3:2)||elapsed<(fast?1000:3000))return'Estimating after a few audio segments…';
  if(now-state.updatedAt>30000)return'Still processing this section. Updating the estimate when the next segment finishes…';
  // Observed speed in this run already reflects the engine, voice, speed and
  // device. Never apply a fixed Fast/Kokoro multiplier or a previous run's rate.
  const seconds=(state.totalChars-state.completedChars)/state.newChars*elapsed/1000;
  const show=n=>fast&&n<60?Math.max(1,Math.ceil(n))+' sec':duration(n),low=show(seconds*.7),high=show(seconds*1.5);
  return'Estimated remaining: about '+low+(low===high?'':'–'+high)+'. Based on this run; it can change.';
 }
 globalThis.AudiobookGenerationMath={duration,estimate};
})();

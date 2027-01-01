(() => {
  'use strict';
  const el=id=>document.getElementById(id);
  const choices=[...document.querySelectorAll('[data-actor]')];
  const player=el('ai-player'), input=el('source'), button=el('ai-preview');
  const status=text=>{ el('ai-status').textContent=text; };
  const sample=el('ai-example').textContent.slice(1,-1);
  let voice='af_heart', name='Heart', worker, objectURL, ticket=0;
  function reset(){
    ticket++;
    worker?.terminate(); worker=null;
    player.pause();player.hidden=true;player.removeAttribute('src');
    if(objectURL)URL.revokeObjectURL(objectURL);
    objectURL=null;
    button.textContent='Preview with '+name;
  }
  function apply(){
    function change(id,value){
      const control=el(id);
      if(control.value!==value){control.value=value;control.dispatchEvent(new Event('change',{bubbles:true}));}
    }
    for(const id of ['cloud-voice-use','dialogue-voices']){
      if(el(id).checked){el(id).checked=false;el(id).dispatchEvent(new Event('change',{bubbles:true}));}
    }
    change('narration-mode','fast');
    change('export-voice',voice);
  }
  function play(src){
    const current=ticket;
    player.src=src;player.hidden=false;
    player.play().catch(()=>{if(ticket===current)status('Press play to hear the preview.');});
  }
  choices.forEach(choice=>choice.addEventListener('click',()=>{
    voice=choice.dataset.actor;name=choice.querySelector('strong').textContent;
    reset();apply();
    choices.forEach(c=>c.setAttribute('aria-pressed',String(c===choice)));
    status(name+' selected. Play your own passage with the preview button.');
    play('/samples/fast/'+voice+'.mp3');
  }));
  input.addEventListener('input',()=>{
    reset();el('ai-example').hidden=!!input.value.trim();
    status('Preview up to 320 characters locally. The first preview downloads the voice model.');
  });
  el('review').addEventListener('click',()=>{
    reset();apply();
    if(!input.value.trim()){input.value=sample;el('ai-example').hidden=true;}
  },true);
  document.addEventListener('play',e=>{
    if(e.target instanceof HTMLMediaElement)document.querySelectorAll('audio').forEach(a=>{if(a!==e.target)a.pause();});
  },true);
  new MutationObserver(()=>{
    if(el('upload-title').closest('section').hidden)reset();
  }).observe(el('upload-title').closest('section'),{attributes:true,attributeFilter:['hidden']});
  button.addEventListener('click',()=>{
    if(worker){reset();status('Preview canceled.');return;}
    reset();apply();
    const current=ticket;
    const text=Array.from(input.value.trim()||sample).slice(0,320).join('');
    const failed=()=>{if(current===ticket){reset();status('Preview unavailable. Try a voice sample or continue to Audio settings.');}};
    try{
      worker=new Worker('/narration-worker.js?v=20270101b');
      button.textContent='Cancel preview';
      status('Preparing a local preview with '+name+'…');
      worker.onerror=failed;
      worker.onmessage=async({data})=>{
        if(current!==ticket)return;
        if(data.error)return failed();
        if(!data.zip)return;
        try{
          const archive=await JSZip.loadAsync(data.zip);
          const audio=await archive.file('001.mp3').async('uint8array');
          if(current!==ticket)return;
          worker.terminate();worker=null;
          objectURL=URL.createObjectURL(new Blob([audio],{type:'audio/mpeg'}));
          button.textContent='Preview with '+name;
          status(name+' · '+(input.value.trim()?'Your text':'Example')+' · Local preview');
          play(objectURL);
        }catch{failed();}
      };
      worker.postMessage({engine:'fast',speed:1,voice,chapters:[{title:'Preview',text}]});
    }catch{failed();}
  });
  window.addEventListener('pagehide',reset);
})();

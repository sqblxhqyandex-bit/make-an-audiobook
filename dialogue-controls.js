(() => {
 const toggle=document.querySelector('#dialogue-voices'),note=document.querySelector('#dialogue-cast-note');
 const label=id=>AudiobookModes.voices(document.querySelector('#narration-mode').value).find(v=>v[0]===id)?.[1]||id;
 function update(){const engine=document.querySelector('#narration-mode').value,narrator=document.querySelector('#export-voice').value,voices=AudiobookDialogue.voices(engine,narrator);note.hidden=!toggle.checked;note.textContent='Narrator: '+label(voices.Narrator)+' · Male dialogue: '+label(voices['Male dialogue'])+' · Female dialogue: '+label(voices['Female dialogue'])+'. Unclear lines stay narrated. Automatic assignments can be wrong.';}
 for(const id of ['dialogue-voices','narration-mode','export-voice'])document.querySelector('#'+id).addEventListener('change',()=>queueMicrotask(update));
 const example=document.querySelector('#multi-voice-example'),button=document.querySelector('#play-multi-example'),info=document.querySelector('#multi-example-note');
 button?.addEventListener('click',async()=>{example.hidden=false;info.hidden=false;try{if(example.paused)await example.play();else example.pause();}catch{info.textContent='The example could not play. Try the audio controls again.';}});
 document.addEventListener('play',event=>{if(event.target.tagName==='AUDIO')for(const audio of document.querySelectorAll('audio'))if(audio!==event.target)audio.pause();},true);
 queueMicrotask(update);
})();

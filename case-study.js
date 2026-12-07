// Compare public examples without playing two recordings over each other.
document.addEventListener('play',event=>{
  if(!(event.target instanceof HTMLAudioElement))return;
  for(const audio of document.querySelectorAll('.case-study audio'))if(audio!==event.target)audio.pause();
},true);

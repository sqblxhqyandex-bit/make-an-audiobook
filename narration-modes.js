// Public controls only; generation/loading stays in the dedicated worker.
const FAST=[['af_heart','Heart · US female'],['am_puck','Puck · US male'],['bf_isabella','Isabella · UK female'],['bm_fable','Fable · UK male']];
const ENHANCED=[['af_heart','Heart · US female'],['af_bella','Bella · US female'],['am_michael','Michael · US male'],['af_sarah','Sarah · US female'],['am_fenrir','Fenrir · US male'],['bf_emma','Emma · UK female'],['bm_george','George · UK male']];
window.AudiobookModes={
 default:'fast',voices:mode=>mode==='enhanced'?ENHANCED:FAST,
 label:mode=>mode==='enhanced'?'Enhanced · Kokoro':'Fast · default',
 note:mode=>mode==='enhanced'?'7 English voices. About 92 MB on first use. Downloads more and generates much more slowly than Fast. Choose this mode for its additional voices. Both modes are free.':'4 English voices: American and British, male and female. About 9 MB on first use, plus the speech runtime. All four share one model download. Fast is the default; both modes are free.',
 sample:(mode,voice)=>mode==='enhanced'?'/samples/voices/'+voice+'.mp3':'/samples/fast/'+voice+'.mp3'
};

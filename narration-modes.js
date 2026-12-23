// Public controls only; generation/loading stays in the dedicated worker.
const FAST=[['af_heart','Heart · US female'],['am_puck','Puck · US male'],['bf_isabella','Isabella · UK female'],['bm_fable','Fable · UK male']];
const ENHANCED=[['af_heart','Heart · US female'],['af_bella','Bella · US female'],['af_sarah','Sarah · US female'],['af_nicole','Nicole · US female'],['af_aoede','Aoede · US female'],['af_kore','Kore · US female'],['af_alloy','Alloy · US female'],['af_nova','Nova · US female'],['af_sky','Sky · US female'],['am_michael','Michael · US male'],['am_fenrir','Fenrir · US male'],['am_puck','Puck · US male'],['bf_emma','Emma · UK female'],['bf_isabella','Isabella · UK female'],['bm_george','George · UK male'],['bm_fable','Fable · UK male']];
const ENHANCED_SAMPLED=new Set(['af_heart','af_bella','af_sarah','am_michael','am_fenrir','bf_emma','bm_george']);
const FAST_SAMPLED=new Set(['af_heart','am_puck','bf_isabella','bm_fable']);
window.AudiobookModes={
 default:'fast',voices:mode=>mode==='enhanced'?ENHANCED:FAST,
 label:mode=>mode==='enhanced'?'Enhanced · Kokoro':'Fast · default',
 note:mode=>mode==='enhanced'?'16 English voices (US and UK, male and female). About 92 MB on first use. Much slower than Fast: on phones it can take many times the listening length, so use Fast for long books on mobile; Enhanced is recommended on a desktop. Choose this mode for its additional voices. Both modes are free.':'4 English voices: American and British, male and female. About 9 MB on first use, plus the speech runtime. All four share one model download. Fast is the default; both modes are free.',
 hasSample:(mode,voice)=>(mode==='enhanced'?ENHANCED_SAMPLED:FAST_SAMPLED).has(voice),
 sample:(mode,voice)=>{const at=mode==='enhanced'?ENHANCED_SAMPLED:FAST_SAMPLED;return at.has(voice)?(mode==='enhanced'?'/samples/voices/':'/samples/fast/')+voice+'.mp3':'';}
};

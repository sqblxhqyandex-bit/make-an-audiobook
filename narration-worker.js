importScripts('/dialogue-rules.js?v=9fb771fb776f');
importScripts('/failure-reasons.js?v=20261215a');
importScripts('/model-delivery.js?v=20261223c', '/generation-checkpoints.js?v=c051a43e506b');
importScripts('/cloud-speech.js?v=20261216b');
let model;
let failureStep = 'init';
const fastVoices=new Set(['af_heart','am_puck','bf_isabella','bm_fable']);
let reportedPercent = -1;
function reportModelProgress(event) {
  if (!event.file?.endsWith('.onnx')) return;
  if (event.status === 'download') {
    reportedPercent = -1;
    postMessage({status: 'Downloading Enhanced voice model (about 92 MB)…'});
  } else if (event.status === 'progress' && event.total > 0) {
    const percent = Math.min(100, Math.floor(100 * event.loaded / event.total));
    if (percent === reportedPercent) return;
    reportedPercent = percent;
    postMessage({status: 'Downloading voice model… ' + percent + '%'});
  } else if (event.status === 'done') postMessage({status: 'Initializing Enhanced voice model…'});
}
function encode(encoder, samples, parts) {
  for (let offset = 0; offset < samples.length; offset += 1152) {
    const pcm = Int16Array.from(samples.subarray(offset, offset + 1152), x => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
    const bytes = encoder.encodeBuffer(pcm);
    if (bytes.length) parts.push(bytes);
  }
}
const englishVoices = new Set(['af_heart','af_bella','af_sarah','af_nicole','af_aoede','af_kore','af_alloy','af_nova','af_sky','am_michael','am_fenrir','am_puck','bf_emma','bf_isabella','bm_george','bm_fable']);
const narrationSpeeds = new Set([0.75,0.9,1,1.15,1.25,1.5]);
function cloudCheck() {
  if (!self.AudiobookCloudSpeech) throw Error('The free cloud voice did not load. Reload the page and try again.');
  return self.AudiobookCloudSpeech;
}
async function cloudNarrate(passages, voiceName, speed, advance) {
  const cloud = cloudCheck();
  const parts = [];
  const rate = Math.max(-50, Math.min(100, Math.round((Number(speed) - 1) * 100)));
  const lang = await cloud.localeFor(voiceName);
  for (const passage of passages) {
    const chunks = cloud.split(passage.text);
    let spoken = 0;
    for (const chunk of chunks) {
      let audio;
      try {
        audio = await cloud.speak(chunk, voiceName, lang, rate);
      } catch (error) {
        throw Error(cloud.messageFor(error));
      }
      for (const part of audio) parts.push(part);
      spoken += chunk.length;
      advance(chunk.length);
    }
    if (passage.text.length > spoken) advance(passage.text.length - spoken);
  }
  if (!parts.length) throw Error('No audio for the selected section.');
  return parts;
}
self.onmessage = async ({data}) => {
  const cloud = data.engine === 'cloud';
  const engine = cloud ? 'cloud' : data.engine === 'enhanced' ? 'enhanced' : 'fast',availableVoices=engine==='fast'?fastVoices:englishVoices;
  const cloudVoice = cloud ? String(data.cloudVoice || '') : '';
  const selected = Array.isArray(data) ? data : data.chapters;
  const voice = cloud ? cloudVoice : availableVoices.has(data.voice) ? data.voice : 'af_heart';
  const speed = narrationSpeeds.has(data.speed) ? data.speed : 1;
  if (cloud && !cloudVoice) { postMessage({error:'Choose a cloud voice, or turn cloud narration off in Audio settings.'}); return; }
  const cloudKey = 'cloud-v1:' + cloudVoice + ':' + Math.round((speed - 1) * 100);
  try {
    if(data.multiVoice)postMessage({status:'Assigning experimental dialogue voices locally…'});
    const casting={dialogue:0,switched:0,narrated:0};
    const inputs=selected.map(chapter=>{
      let passages=chapter.passages;
      if(!passages&&data.multiVoice){const assigned=AudiobookDialogue.cast(chapter.text,{engine,narrator:voice});passages=assigned.passages;for(const k of Object.keys(casting))casting[k]+=assigned.stats[k];}
      return(passages??[{text:chapter.text,voice}]).map(p=>({text:p.text,voice:availableVoices.has(p.voice)?p.voice:voice}));
    });
    if(data.multiVoice)postMessage({casting});
    const lengths = inputs.map(passages => passages.reduce((sum,p) => sum + p.text.length, 0));
    const totalChars = lengths.reduce((a,b) => a+b, 0);
    let completedChars = 0, newChars = 0, completedSections = 0, reusedSections = 0, segments = 0, synthesisStarted = null;
    const progress = (phase, index, extra = {}) => postMessage({progress: {phase, totalChars, completedChars, newChars, totalSections: selected.length, completedSections, currentSection: index + 1, reusedSections, segments, synthesisElapsedMs: synthesisStarted === null ? 0 : performance.now() - synthesisStarted, ...extra}});
    progress('preparing', 0);
    let cacheAvailable = true;
    const cacheError = () => {
      if (cacheAvailable) postMessage({checkpoint: {available: false}});
      cacheAvailable = false;
    };
    try { await AudiobookCheckpoints.prune(); } catch { cacheError(); }
    if (!self.JSZip) importScripts('/vendor/jszip.min.js?v=20261209a');
    if (!self.lamejs) importScripts('/vendor/lame.min.js');
    const zip = new JSZip();
    const tracks = [];
    let library;
    for (const [index, chapter] of selected.entries()) {
      const passages = inputs[index];
      const key = await AudiobookCheckpoints.key(passages, speed, engine==='cloud'?cloudKey:engine==='fast'?"paradee-1.3-b569f5e-f68ed875-e2m9b15f691cec3-spellophone0.2.1-ed86c28d848c-8a8e35e21895-mp3-v1":undefined);
      let audioBlob;
      if (cacheAvailable) try { audioBlob = await AudiobookCheckpoints.get(key); } catch { cacheError(); }
      if (audioBlob) {
        completedChars += lengths[index]; completedSections++; reusedSections++;
        postMessage({status: 'Reusing saved section ' + (index + 1) + ' of ' + selected.length + '…'});
        progress('generating', index);
      } else if (engine === 'cloud') {
        synthesisStarted ??= performance.now();
        postMessage({status: 'Generating section ' + (index + 1) + ' of ' + selected.length + ' with the free cloud voice…'});
        progress('generating', index);
        const parts = await cloudNarrate(passages, cloudVoice, speed, advanced => {
          completedChars += advanced; newChars += advanced; segments++;
          progress('generating', index);
        });
        audioBlob = new Blob(parts, {type:'audio/mpeg'});
        if (cacheAvailable) try { await AudiobookCheckpoints.put(key,audioBlob); } catch { cacheError(); }
        completedSections++;
        postMessage({checkpoint:{available:cacheAvailable,completedSections,reusedSections}});
        progress('generating',index);
      } else {
        if(engine==='fast'){
          failureStep='model_download';
          library=await import('/fast-engine.js?v=20261216a');
          postMessage({status:'Preparing Fast voice model…'});
          try{await library.prepare(status=>postMessage({status}));}catch(error){
            const failed=Error((error&&error.message?error.message:'Fast voice model unavailable.')+' Fast stopped; no larger model was downloaded. Retry, or explicitly choose Enhanced in Audio settings.');
            if(error&&error.workerCode)failed.workerCode=error.workerCode;
            failed.failureStep=error&&error.failureStep||(error&&error.workerCode==='model_download_failed'?'model_download':'worker');
            throw failed;
          }
          failureStep='worker';
        }else{
        if (!library) library = await import('./kokoro-candidate.js?v=20261223c');
        const {KokoroTTS, env} = library;
        env.wasmPaths = new URL('/runtime/ort-3.5.1/', self.location.origin).href;
        if (!model) {
          failureStep='model_download';
          progress('preparing',index);
          postMessage({status: 'Preparing voice model download…'});
          model = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {dtype:'q8',device:'wasm',progress_callback:reportModelProgress});
        }
        failureStep='worker';
        }
        synthesisStarted ??= performance.now();
        postMessage({status: 'Generating section ' + (index + 1) + ' of ' + selected.length + '…'});
        progress('generating', index);
        const parts = []; let encoder;
        for (const passage of passages) {
          let passageDone = 0;
          const stream=engine==='fast'?null:new library.TextSplitterStream();if(stream){stream.push(passage.text);stream.close();}
          const readings=engine==='fast'?library.stream(passage.text,{voice:passage.voice,speed}):model.stream(stream,{voice:passage.voice,speed});
          for await (const {audio,text} of readings) {
            encoder ??= new lamejs.Mp3Encoder(1,audio.sampling_rate,96);
            encode(encoder,audio.audio,parts);
            const advance = Math.min(passage.text.length - passageDone, text.length);
            passageDone += advance; completedChars += advance; newChars += advance; segments++;
            progress('generating', index);
          }
          const remaining = passage.text.length - passageDone;
          completedChars += remaining; newChars += remaining;
        }
        if (!encoder) throw new Error('No audio for selected section ' + (index + 1));
        parts.push(encoder.flush()); audioBlob = new Blob(parts, {type:'audio/mpeg'});
        if (cacheAvailable) try { await AudiobookCheckpoints.put(key,audioBlob); } catch { cacheError(); }
        completedSections++;
        postMessage({checkpoint:{available:cacheAvailable,completedSections,reusedSections}});
        progress('generating',index);
      }
      const file = String(index+1).padStart(3,'0') + '.mp3';
      zip.file(file,await audioBlob.arrayBuffer()); tracks.push({file,title:chapter.title});
    }
    zip.file('chapters.json',JSON.stringify(tracks,null,2)+'\n');
    failureStep='export';
    postMessage({status:'Packaging your MP3 ZIP…'});
    progress('packaging',selected.length-1,{packagingPercent:0});
    const blob = await zip.generateAsync({type:'blob'}, update => progress('packaging',selected.length-1,{packagingPercent:update.percent}));
    progress('complete',selected.length-1);
    postMessage({zip:blob});
  } catch(error) {
    let reason='worker_error', step=failureStep;
    try{
      if(self.FailureReasons){
        const classified=self.FailureReasons.classifyError(error,failureStep);
        reason=classified.reason;step=classified.step;
      }
    }catch{}
    if(reason==='unknown'){
      const message=String(error&&error.message||'').toLowerCase();
      if((error&&error.name==='RangeError')||/out of memory|allocation failed|allocate.*memory/.test(message))reason='out_of_memory';
      else if(/quota|storage full|insufficient storage/.test(message))reason='storage_quota';
      else if(/not supported|unsupported|webassembly|sharedarraybuffer/.test(message))reason='unsupported_browser';
      else if(failureStep==='model_download'||/download|failed to fetch|networkerror|load failed|unavailable|checksum|timed out|timeout/.test(message))reason='model_download_failed';
      else reason='worker_error';
    }
    postMessage({error:error&&error.message?error.message:'Generation failed.',workerCode:reason,workerStep:step});
  }
};

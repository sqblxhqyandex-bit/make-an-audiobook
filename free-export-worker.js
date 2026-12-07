importScripts('/model-delivery.js', '/generation-checkpoints.js?v=1');
let model;
let reportedPercent = -1;
function reportModelProgress(event) {
  if (!event.file?.endsWith('.onnx')) return;
  if (event.status === 'download') {
    reportedPercent = -1;
    postMessage({status: 'Downloading voice model (about 92 MB)…'});
  } else if (event.status === 'progress' && event.total > 0) {
    const percent = Math.min(100, Math.floor(100 * event.loaded / event.total));
    if (percent === reportedPercent) return;
    reportedPercent = percent;
    postMessage({status: 'Downloading voice model… ' + percent + '%'});
  } else if (event.status === 'done') postMessage({status: 'Initializing voice model…'});
}
function encode(encoder, samples, parts) {
  for (let offset = 0; offset < samples.length; offset += 1152) {
    const pcm = Int16Array.from(samples.subarray(offset, offset + 1152), x => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
    const bytes = encoder.encodeBuffer(pcm);
    if (bytes.length) parts.push(bytes);
  }
}
const englishVoices = new Set(['af_heart','af_bella','am_michael','af_sarah','am_fenrir','bf_emma','bm_george']);
const narrationSpeeds = new Set([0.75,0.9,1,1.15,1.25,1.5]);
self.onmessage = async ({data}) => {
  const selected = Array.isArray(data) ? data : data.chapters;
  const voice = englishVoices.has(data.voice) ? data.voice : 'af_heart';
  const speed = narrationSpeeds.has(data.speed) ? data.speed : 1;
  try {
    const inputs = selected.map(chapter => (chapter.passages ?? [{text: chapter.text, voice}]).map(p => ({text: p.text, voice: englishVoices.has(p.voice) ? p.voice : voice})));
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
    if (!self.JSZip || !self.lamejs) importScripts('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', './vendor/lame.min.js');
    const zip = new JSZip();
    const tracks = [];
    let library;
    for (const [index, chapter] of selected.entries()) {
      const passages = inputs[index];
      const key = await AudiobookCheckpoints.key(passages, speed);
      let audioBlob;
      if (cacheAvailable) try { audioBlob = await AudiobookCheckpoints.get(key); } catch { cacheError(); }
      if (audioBlob) {
        completedChars += lengths[index]; completedSections++; reusedSections++;
        postMessage({status: 'Reusing saved section ' + (index + 1) + ' of ' + selected.length + '…'});
        progress('generating', index);
      } else {
        if (!library) library = await import('./kokoro-candidate.js');
        const {KokoroTTS, TextSplitterStream, env} = library;
        env.wasmPaths = new URL('/runtime/ort-3.5.1/', self.location.origin).href;
        if (!model) {
          progress('preparing',index);
          postMessage({status: 'Preparing voice model download…'});
          model = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {dtype:'q8',device:'wasm',progress_callback:reportModelProgress});
        }
        synthesisStarted ??= performance.now();
        postMessage({status: 'Generating section ' + (index + 1) + ' of ' + selected.length + '…'});
        progress('generating', index);
        const parts = []; let encoder;
        for (const passage of passages) {
          let passageDone = 0;
          const stream = new TextSplitterStream(); stream.push(passage.text); stream.close();
          for await (const {audio,text} of model.stream(stream, {voice:passage.voice,speed})) {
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
    postMessage({status:'Packaging your MP3 ZIP…'});
    progress('packaging',selected.length-1,{packagingPercent:0});
    const blob = await zip.generateAsync({type:'blob'}, update => progress('packaging',selected.length-1,{packagingPercent:update.percent}));
    progress('complete',selected.length-1);
    postMessage({zip:blob});
  } catch(error) { postMessage({error:error.message}); }
};

importScripts('/compat.js?v=20270101a');
importScripts('/model-delivery.js?v=20261223c', '/generation-checkpoints.js?v=1');
let model;
let reportedPercent = -1;
let failureStep = 'preparing';
const FAILURE_CODES = Object.freeze({
  worker: 'worker_error',
  modelDownload: 'model_download_failed',
  unsupported: 'browser_unsupported',
  outOfMemory: 'out_of_memory',
  storageQuota: 'storage_quota',
  canceled: 'canceled',
  unknown: 'unknown'
});
function classifyFailure(error, step) {
  const name = error?.name || '';
  const message = String(error?.message || '').toLowerCase();
  if (name === 'AbortError' || message.includes('cancel')) return FAILURE_CODES.canceled;
  if (name === 'QuotaExceededError' || message.includes('quota') || message.includes('storage full') || message.includes('insufficient storage')) return FAILURE_CODES.storageQuota;
  if (name === 'RangeError' || /out of memory|allocation failed|allocate.*memory|\boom\b/.test(message)) return FAILURE_CODES.outOfMemory;
  if (name === 'NotSupportedError' || /not supported|unsupported|webassembly|sharedarraybuffer|wasm.*unavailable/.test(message)) return FAILURE_CODES.unsupported;
  if (step === 'model_download') return FAILURE_CODES.modelDownload;
  if (error instanceof Error) return FAILURE_CODES.worker;
  return FAILURE_CODES.unknown;
}
function reportFailure(error, step = failureStep) {
  postMessage({error: {code: classifyFailure(error, step), step}});
}
if (typeof self.addEventListener === 'function') {
  self.addEventListener('error', event => {
    event.preventDefault();
    reportFailure(event.error || event.message, failureStep);
  });
}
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
const englishVoices = new Set(['af_heart','af_bella','af_sarah','af_nicole','af_aoede','af_kore','af_alloy','af_nova','af_sky','am_michael','am_fenrir','am_puck','bf_emma','bf_isabella','bm_george','bm_fable']);
const narrationSpeeds = new Set([0.75,0.9,1,1.15,1.25,1.5]);
self.onmessage = async ({data}) => {
  const selected = Array.isArray(data) ? data : data.chapters;
  const voice = englishVoices.has(data.voice) ? data.voice : 'af_heart';
  const speed = narrationSpeeds.has(data.speed) ? data.speed : 1;
  failureStep = 'preparing';
  try {
    if (typeof WebAssembly === 'undefined' || typeof Blob === 'undefined') {
      const unsupported = new Error('Required browser features are unavailable');
      unsupported.name = 'NotSupportedError';
      throw unsupported;
    }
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
    failureStep = 'loading_libraries';
    if (!self.JSZip) importScripts('/vendor/jszip.min.js?v=20261209a');
    if (!self.lamejs) importScripts('/vendor/lame.min.js');
    const zip = new JSZip();
    const tracks = [];
    let library;
    for (const [index, chapter] of selected.entries()) {
      failureStep = 'preparing';
      const passages = inputs[index];
      const key = await AudiobookCheckpoints.key(passages, speed);
      let audioBlob;
      if (cacheAvailable) try { audioBlob = await AudiobookCheckpoints.get(key); } catch { cacheError(); }
      if (audioBlob) {
        completedChars += lengths[index]; completedSections++; reusedSections++;
        postMessage({status: 'Reusing saved section ' + (index + 1) + ' of ' + selected.length + '…'});
        progress('generating', index);
      } else {
        if (!library) {
          failureStep = 'loading_kokoro';
          library = await import('./kokoro-candidate.js?v=20261223c');
        }
        const {KokoroTTS, TextSplitterStream, env} = library;
        env.wasmPaths = new URL('/runtime/ort-3.5.1/', self.location.origin).href;
        if (!model) {
          failureStep = 'model_download';
          progress('preparing',index);
          postMessage({status: 'Preparing voice model download…'});
          model = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {dtype:'q8',device:'wasm',progress_callback:reportModelProgress});
        }
        failureStep = 'generating';
        synthesisStarted ??= performance.now();
        postMessage({status: 'Generating section ' + (index + 1) + ' of ' + selected.length + '…'});
        progress('generating', index);
        const parts = []; let encoder;
        for (const passage of passages) {
          failureStep = 'generating';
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
      failureStep = 'packaging';
      const file = String(index+1).padStart(3,'0') + '.mp3';
      zip.file(file,await audioBlob.arrayBuffer()); tracks.push({file,title:chapter.title});
    }
    failureStep = 'packaging';
    zip.file('chapters.json',JSON.stringify(tracks,null,2)+'\n');
    postMessage({status:'Packaging your MP3 ZIP…'});
    progress('packaging',selected.length-1,{packagingPercent:0});
    const blob = await zip.generateAsync({type:'blob'}, update => progress('packaging',selected.length-1,{packagingPercent:update.percent}));
    progress('complete',selected.length-1);
    postMessage({zip:blob});
  } catch(error) {
    reportFailure(error, failureStep);
  }
};

// Paradee1.3 browser adapter. All English voices share the same pinned model.
import * as ort from '/fast/ort.wasm.min.mjs';
import {phonemize,TextSplitterStream} from '/narration-text.js?v=ed86c28d848c';
import {toMisaki} from '/fast/misaki.js?v=9b15f691cec3';
const PATH='/fast/paradee_int8.onnx',HASH='f68ed87562d040693dd0dd34e99c11b35ca24294e2149b840503bd1f25a2199f',BYTES=8462503;
const VOICES=['af_heart','bf_isabella','am_puck','bm_fable'];
let session,loading,configuration;
async function valid(buffer){if(buffer.byteLength!==BYTES)return false;const b=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));return [...b].map(x=>x.toString(16).padStart(2,'0')).join('')===HASH;}
async function weights(report){
 const url=new URL(PATH+'?sha='+HASH,location.origin).href;let cache;
 try{cache=await caches.open('makeanaudiobook-fast-model-v1');const hit=await cache.match(url);if(hit){const b=await hit.arrayBuffer();if(await valid(b)){report('Loading saved Fast voice model…');return b;}await cache.delete(url);}}catch{}
 let b,lastError;
 for(let attempt=1;attempt<=3;attempt++){
  const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),120000);
  try{
   report(attempt===1?'Downloading Fast voice model (about 9 MB)…':'Retrying Fast voice model download ('+attempt+' of 3)…');
   const r=await fetch(url,{cache:'no-store',signal:abort.signal});if(!r.ok)throw Error('Fast voice model download failed (HTTP '+r.status+').');
   const chunks=[];let size=0,last=-1;const reader=r.body.getReader();for(;;){const {value,done}=await reader.read();if(done)break;chunks.push(value);size+=value.length;if(size>BYTES)throw Error('Fast model size mismatch.');const percent=Math.floor(size/BYTES*100);if(percent!==last){last=percent;report('Downloading Fast voice model… '+percent+'%');}}
   b=await new Blob(chunks).arrayBuffer();if(!await valid(b))throw Error('Fast model checksum mismatch.');break;
  }catch(error){lastError=error;abort.abort();if(attempt===3){const failed=Error((error.name==='AbortError'?'Fast voice model download timed out.':error.message)+' Check your connection and retry.');failed.workerCode='model_download_failed';failed.failureStep='model_download';throw failed;}}
  finally{clearTimeout(timeout);}
  await new Promise(resolve=>setTimeout(resolve,500*attempt));
 }
 if(!b){const failed=Error(lastError&&lastError.message||'Fast voice model download failed.');failed.workerCode='model_download_failed';failed.failureStep='model_download';throw failed;}
 try{await cache?.put(url,new Response(b,{headers:{'Content-Type':'application/octet-stream'}}));}catch{}
 return b;
}
export async function prepare(report=()=>{}){
 if(session)return;if(loading)return loading;
 loading=(async()=>{ort.env.wasm.wasmPaths=new URL('/fast/runtime/',location.origin).href;ort.env.wasm.numThreads=crossOriginIsolated?Math.min(4,Math.max(1,Math.floor(navigator.hardwareConcurrency/2))):1;
  try{const r=await fetch('/fast/config.json');if(!r.ok)throw Error('Fast voice settings unavailable.');configuration=await r.json();}catch(error){const failed=Error(error&&error.message||'Fast voice settings unavailable.');failed.workerCode='worker_error';failed.failureStep='init';throw failed;}
  const b=await weights(report);report('Initializing Fast voice model…');
  try{session=await ort.InferenceSession.create(b,{executionProviders:['wasm'],graphOptimizationLevel:'all'});}
  catch(error){const message=String(error&&error.message||'').toLowerCase();const failed=Error(error&&error.message||'Fast voice model could not start.');
   failed.workerCode=error&&error.name==='RangeError'||/out of memory|allocation failed|allocate.*memory/.test(message)?'out_of_memory':/not supported|unsupported|webassembly|sharedarraybuffer|simd|thread/.test(message)?'unsupported_browser':'worker_error';
   failed.failureStep='worker';throw failed;}
 })().finally(()=>{loading=null;});return loading;
}
async function* sentence(text,voice,speed){
 const ps=toMisaki(await phonemize(text,voice.startsWith('b')?'b':'a'),voice.startsWith('b'));
 const ids=[0,...Array.from(ps).filter(c=>Object.hasOwn(configuration.vocab,c)).map(c=>configuration.vocab[c]),0];
 if(ids.length>512){
  const middle=Math.floor(text.length/2),spaces=[...text.matchAll(/\s+/g)].filter(m=>m.index>0&&m.index+m[0].length<text.length).sort((a,b)=>Math.abs(a.index-middle)-Math.abs(b.index-middle));
  if(!spaces.length)throw Error('A word is too long to read. Shorten it in chapter review.');const cut=spaces[0];yield* sentence(text.slice(0,cut.index),voice,speed);yield* sentence(text.slice(cut.index+cut[0].length),voice,speed);return;
 }
 const output=await session.run({input_ids:new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]),voice:new ort.Tensor('int64',BigInt64Array.of(BigInt(VOICES.indexOf(voice))),[1]),speed:new ort.Tensor('float32',Float32Array.of(speed),[1])});
 const pcm=output.waveform.data;if(!pcm.length||!pcm.every(Number.isFinite))throw Error('Fast voice returned invalid audio.');
 yield {text,audio:{audio:pcm,sampling_rate:24000}};
}
export async function* stream(text,{voice='af_heart',speed=1}={}){
 if(!session)throw Error('Fast voice model is not ready.');if(!VOICES.includes(voice))throw Error('Choose one of the four Fast voices.');
 const splitter=new TextSplitterStream();splitter.push(text);splitter.close();for await(const s of splitter)yield* sentence(s,voice,speed);
}

// Deterministic workbench state tests. No browser, model, synthesis or playback.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {strict as assert} from 'node:assert';
import {webcrypto} from 'node:crypto';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const workbench = read('workbench.js');
const speech = read('cloud-speech.js');
const modes = read('narration-modes.js');
const picker = read('cloud-voice.js');
const tick = () => new Promise(resolve => setImmediate(resolve));
const sentence = 'A small boat crossed the quiet lake.';
const cloudId = 'en-US-JennyNeural';

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {};
    this.listeners = {}; this.hidden = false; this.disabled = false; this.checked = false;
    this.value = ''; this.textContent = ''; this.paused = true;
    this.classList = {toggle() {}};
  }
  addEventListener(name, fn) { (this.listeners[name] ??= []).push(fn); }
  dispatchEvent(event) {
    for (const fn of this.listeners[event.type] || []) fn.call(this,event);
    if (event.bubbles) this.bubble?.(event);
    return true;
  }
  append(...nodes) {
    this.children.push(...nodes);
    if (this.tagName === 'SELECT' && this.children.length === nodes.length && nodes.length) this.value = nodes[0].value;
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  after(el) { this.next = el; }
  remove() { this.removed = true; }
  get options() { return this.children; }
  get selectedOptions() { return this.children.filter(el => el.value === this.value); }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  focus() { this.focused = true; }
  getBoundingClientRect() { return {top:0}; }
  pause() { this.paused = true; }
  async play() { this.paused = false; }
  click() { if (!this.disabled) return this.onclick?.({preventDefault(){}}); }
  querySelector(selector) { return this.lookup?.(selector) || null; }
  querySelectorAll() { return []; }
}

async function harness(page) {
  const html = read(page);
  const order = ['narration-modes.js','cloud-speech.js','cloud-voice.js','workbench.js'].map(name => html.indexOf('/' + name + '?'));
  assert.ok(order.every((n,i) => n >= 0 && (!i || n > order[i-1])));
  const first = html.match(/<section data-step=['"]1['"][^>]*>[\s\S]*?<\/section>/)?.[0];
  assert.ok(first && !/^<section[^>]*\bhidden\b/.test(first));
  for (const id of ['choose-file','file','source','review','try-epub-sample','play-multi-example']) assert.ok(first.includes(`id='${id}'`) || first.includes(`id="${id}"`));
  assert.ok(!first.includes('voice-recovery'));
  if (page === 'index.html') {
    assert.ok(html.indexOf("id='workbench'") < html.indexOf("class='home-hero'"));
    assert.ok(html.includes("class='workbench general-maker'"));
    assert.match(first,/class='work-paste'/);
  }
  const elements = new Map(), listeners = {}, jobs = [], events = [], revoked = [];
  const bubble = event => { for (const fn of listeners[event.type] || []) fn(event); };
  const create = tag => { const el = new Element(tag); el.bubble = bubble; return el; };
  for (const [,tag,id] of html.matchAll(/<([a-z0-9]+)\b[^>]*?\sid=['"]([^'"]+)['"][^>]*>/gi)) {
    const el = create(tag); el.id = id; elements.set(id,el);
  }
  const $ = id => { assert.ok(elements.has(id), 'missing control: ' + id); return elements.get(id); };
  const option = (id,value,label = value) => { const el = create('option'); el.value = value; el.textContent = label; $(id).append(el); return el; };
  option('narration-mode','fast'); option('narration-mode','enhanced');
  option('export-voice','af_heart'); option('export-speed','1'); option('output-format','mp3');
  const m4b = option('output-format','m4b'); $('output-format').lookup = () => m4b;
  $('read-parentheses').checked = $('read-brackets').checked = true;
  const steps = [], nav = [];
  for (let i=1;i<=5;i++) {
    const section = create('section'), button = create('button');
    section.dataset.step = button.dataset.go = String(i); steps.push(section); nav.push(button);
  }
  $('workbench').lookup = () => nav[4];
  const document = {
    readyState:'complete', getElementById:$, createElement:create,
    querySelector:selector => selector === '.generation-saved' ? null : create('h2'),
    querySelectorAll:selector => selector === '[data-step]' ? steps : selector.includes('data-go') ? nav : selector.startsWith('#workbench button') ? [...elements.values()].filter(el => ['BUTTON','SELECT','INPUT','TEXTAREA'].includes(el.tagName)) : []
  };
  let active = false, lastEnd, url = 0;
  class Worker {
    constructor() { this.terminated = false; }
    postMessage(data) { jobs.push({worker:this,data}); }
    terminate() { this.terminated = true; }
  }
  const context = {
    document, navigator:{userAgent:'Edg/130.0'}, Worker, WebAssembly, AudioContext:class {},
    Event, CustomEvent:class { constructor(type,opts) { this.type=type; Object.assign(this,opts); } },
    DOMException, AbortController, Blob, queueMicrotask, TextEncoder, TextDecoder,
    URL:{createObjectURL:() => 'blob:state-' + ++url, revokeObjectURL:value => revoked.push(value)},
    setTimeout:() => 0, clearTimeout(){}, requestIdleCallback(){},
    addEventListener(name,fn) { (listeners[name] ??= []).push(fn); },
    fetch:async() => ({ok:true,json:async() => [{id:cloudId,locale:'en-US',name:'English',gender:'Female'}]}),
    trackAudiobookEvent:(name,props) => events.push({name,props}),
    AudiobookBook:{
      words:text => text.split(/\s+/).length, narration:text => text,
      plain:text => ({title:'Test book',language:'en',chapters:[{title:'First',text},{title:'Middle',text:'A green hill.'},{title:'Last',text:'The sun came out.'},{title:'Notes',text:'Extra notes.',supplementary:true}]})
    },
    AudiobookGeneration:{start(){assert.equal(active,false);active=true;},end(kind){active=false;lastEnd=kind;},invalidate(){},message(){}},
    // Opaque state tokens only; no MP3 bytes or sample files are used.
    JSZip:{loadAsync:async() => ({file:name => ({async:async() => name === 'chapters.json' ? '[{},{}]' : 'preview-state'})})},
    AudiobookOutput:{supportedM4b:async() => false,packageAudio:async() => ({blob:{},preview:{},extension:'mp3',label:'MP3',duration:2})}
  };
  context.window = context.self = context;
  for (const source of [modes,speech,picker,workbench]) runInNewContext(source,context);
  await tick();
  const change = id => $(id).dispatchEvent(new Event('change',{bubbles:true}));
  const cloud = async on => { $('cloud-voice-use').checked=on; change('cloud-voice-use'); await tick(); };
  $('source').value=sentence; $('review').click();
  const book = context.AudiobookWorkbench.getBook();
  const middle = $('chapters').children[1].children[0].children[0]; middle.checked=false; middle.onchange();
  const extra = $('extra-chapters').children[0].children[0].children[0]; extra.checked=true; extra.onchange();
  const snapshot=JSON.stringify(book);
  const preserved=() => {
    assert.equal(context.AudiobookWorkbench.getBook(),book);
    assert.equal(JSON.stringify(book),snapshot); assert.equal($('source').value,sentence);
    assert.equal($('chapters').children[1].children[0].children[0].checked,false);
    assert.equal($('extra-chapters').children[0].children[0].children[0].checked,true);
  };
  $('chapters-next').click(); await cloud(true); $('audio-next').click();
  assert.equal(context.AudiobookWorkbench.getStep(),4);
  assert.equal($('cloud-narrator').value,cloudId);
  const start = id => {
    const count=jobs.length; const promise=$(id).click();
    assert.equal(jobs.length,count+1); assert.equal(active,true);
    const job=jobs.at(-1);
    return {job,promise,send:data => job.worker.onmessage({data})};
  };
  const idle = () => { assert.equal(active,false);assert.equal($('generate').disabled,false);assert.equal($('generate').hidden,false);assert.equal($('preview-book').disabled,false);assert.equal($('cancel').hidden,true);assert.equal($('cancel-preview').hidden,true); };
  const recovery = id => { const el=$(id).next; assert.ok(el && !el.removed); return el.children.find(node => node.tagName === 'SELECT'); };
  return {$,context,jobs,events,revoked,cloud,change,start,preserved,idle,recovery,end:()=>lastEnd};
}

for (const page of ['index.html','audiobook-maker.html']) {
  const h=await harness(page), {$,context,jobs,start,preserved,idle,recovery}=h;
  const api=context.AudiobookCloudSpeech;
  for (const code of ['socket_create','connect_timeout','connect_closed','connect_error','send_failed','stream_closed','stream_error','response_timeout','response_failed','empty']) {
    const turn=start('generate');
    assert.equal(turn.job.data.engine,'cloud'); assert.equal(turn.job.data.cloudVoice,cloudId);
    turn.send({error:api.message(code)}); await turn.promise;
    assert.equal($('export-status').textContent,api.message(code));
    assert.equal(h.events.at(-1).props.reason,code);
    assert.equal($('cloud-voice-use').checked,true); assert.equal($('cloud-narrator').value,cloudId);
    assert.equal(recovery('export-status').value,''); assert.equal(turn.job.worker.terminated,true);
    assert.equal(h.end(),'failed'); preserved(); idle();
  }
  const unknown=start('generate'); unknown.send({error:'PRIVATE_SENTINEL.txt wss://invalid.test/?secret=PRIVATE_SENTINEL'}); await unknown.promise;
  assert.ok(!/PRIVATE_SENTINEL|wss:|Microsoft Edge/i.test($('export-status').textContent));
  assert.ok(!JSON.stringify(h.events).includes('PRIVATE_SENTINEL'));
  const retry=start('generate'); retry.send({zip:{}}); await retry.promise;
  assert.equal(h.end(),'complete');assert.equal(context.AudiobookWorkbench.getStep(),5);idle();preserved();
  const oldUrl=$('export-link').href;
  $('other-chapters').click();$('chapters-next').click();
  const preview=start('preview-book');preview.send({error:api.message('connect_timeout')});await preview.promise;
  assert.equal($('preview-status').textContent,api.message('connect_timeout'));idle();preserved();
  const count=jobs.length, pick=recovery('preview-status');
  assert.equal(pick.value,'');assert.equal($('cloud-voice-use').checked,true);
  pick.value='fast:am_puck';pick.onchange();
  assert.equal(jobs.length,count);assert.equal($('cloud-voice-use').checked,false);
  assert.equal($('export-voice').value,'am_puck');assert.equal($('cloud-narrator').disabled,true);
  assert.equal($('export-link').hidden,true);assert.ok(h.revoked.includes(oldUrl));preserved();
  const localPreview=start('preview-book');assert.equal(localPreview.job.data.engine,'fast');assert.equal(localPreview.job.data.voice,'am_puck');
  localPreview.send({zip:{}});await localPreview.promise;assert.equal($('book-preview').hidden,false);idle();
  const previewUrl=$('book-preview').src;
  await h.cloud(true);assert.equal($('book-preview').hidden,true);assert.ok(h.revoked.includes(previewUrl));
  const cancelPreview=start('preview-book');$('cancel-preview').click();await cancelPreview.promise;
  assert.equal(h.end(),'canceled');assert.match($('preview-status').textContent,/canceled/i);idle();preserved();
  $('audio-next').click();const cancel=start('generate');$('cancel').click();await cancel.promise;
  assert.equal(h.end(),'canceled');assert.match($('export-status').textContent,/canceled/i);idle();preserved();
  const fail=start('generate');fail.send({error:'stream_closed'});await fail.promise;
  const choose=recovery('export-status');const before=jobs.length;
  assert.equal(choose.children.length,12);choose.value='enhanced:af_bella';choose.onchange();
  assert.equal(jobs.length,before);assert.equal($('narration-mode').value,'enhanced');assert.equal($('export-voice').value,'af_bella');
  assert.equal(context.AudiobookWorkbench.getStep(),4);preserved();idle();
  const local=start('generate');assert.equal(local.job.data.engine,'enhanced');assert.equal(local.job.data.voice,'af_bella');
  assert.equal(local.job.data.cloudVoice,undefined);assert.notEqual(local.job.worker,fail.job.worker);
  assert.equal(JSON.stringify(local.job.data.chapters),JSON.stringify(fail.job.data.chapters));
  local.send({zip:{}});await local.promise;assert.equal(h.end(),'complete');idle();preserved();
}

// Check the actual checkpoint hash API and the worker's engine-specific namespace.
const cache={crypto:webcrypto,TextEncoder};runInNewContext(read('generation-checkpoints.js'),cache);
const passages=[{text:sentence,voice:'af_heart'}];
const key=engine=>cache.AudiobookCheckpoints.key(passages,1,engine);
assert.notEqual(await key('cloud-v1:'+cloudId+':0'),await key('paradee-1.3'));
assert.notEqual(await key('cloud-v1:'+cloudId+':0'),await key(undefined));
assert.match(read('narration-worker.js'),/AudiobookCheckpoints\.key\(passages, speed, engine==='cloud'\?cloudKey:engine==='fast'\?/);
console.log('Workbench state simulations only: no real browser, model, generated audio, decoding or playback.');

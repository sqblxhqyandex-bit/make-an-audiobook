// Deterministic transport simulations only. No network, browser or real synthesis.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {strict as assert} from 'node:assert';

const source = readFileSync(new URL('../cloud-speech.js', import.meta.url), 'utf8');
const picker = readFileSync(new URL('../cloud-voice.js', import.meta.url), 'utf8');
const sentinel = 'PRIVATE_SENTINEL';
const unsafe = new Error(sentinel + '.txt ' + 'wss:' + '//invalid.test/?secret=' + sentinel);
const tick = () => new Promise(resolve => setImmediate(resolve));
const end = 'Path:turn.end\r\n\r\n';

function binary(payload, path = 'audio') {
  const header = new TextEncoder().encode('Content-Type:audio/mpeg\r\nPath:' + path + '\r\n');
  const bytes = new Uint8Array(2 + header.length + payload.length);
  bytes[0] = header.length >> 8;
  bytes[1] = header.length & 255;
  bytes.set(header, 2);
  bytes.set(payload, 2 + header.length);
  return bytes.buffer;
}

// Structural MP3 fixture, not synthesized or decoded audio.
const frame = new Uint8Array(144);
frame.set([0xff, 0xf3, 0x64, 0xc0]);

function harness(fault = '') {
  const sockets = [], timers = new Map(), logs = [];
  let nextTimer = 0, nextId = 0, releaseDigest;
  class Socket {
    constructor(address) {
      if (fault === 'create') throw unsafe;
      const url = new URL(address);
      this.addressOK = url.protocol === 'wss:' && url.hostname === 'api.msedgeservices.com' &&
        url.pathname === '/tts/cognitiveservices/websocket/v1' &&
        /^[a-f0-9]{32}$/i.test(url.searchParams.get('ConnectionId')) &&
        /^[A-F0-9]{16}-[A-F0-9]{64}$/.test(url.searchParams.get('Sec-MS-GEC')) &&
        !address.includes(sentinel);
      this.sent = [];
      this.closes = 0;
      sockets.push(this);
    }
    set binaryType(value) {
      if (fault === 'configure') throw unsafe;
      this.configured = value === 'arraybuffer';
    }
    send(value) {
      if (fault === 'send' || (fault === 'second-send' && this.sent.length)) throw unsafe;
      this.sent.push(value);
    }
    close() {
      this.closes++;
      this.onclose?.({code: 1006, reason: unsafe.message});
      if (fault === 'close-throws') throw unsafe;
    }
  }
  const crypto = {
    randomUUID() {
      if (fault === 'id') throw unsafe;
      return '00000000-0000-4000-8000-' + String(++nextId).padStart(12, '0');
    },
    subtle: {digest() {
      if (fault === 'digest-throw') throw unsafe;
      if (fault === 'digest-reject') return Promise.reject(unsafe);
      if (fault === 'digest-pending') return new Promise(resolve => { releaseDigest = resolve; });
      return Promise.resolve(new Uint8Array(32).buffer);
    }}
  };
  if (fault === 'fallback-id') {
    delete crypto.randomUUID;
    crypto.getRandomValues = bytes => bytes.fill(++nextId);
  }
  const context = {
    self: {}, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, URL, Blob, crypto,
    WebSocket: Socket,
    fetch: async () => ({ok: true, json: async () => [{id: 'en-US-JennyNeural', locale: 'en-US'}]}),
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, {fn, delay}); return id; },
    clearTimeout(id) { timers.delete(id); },
    console: Object.fromEntries(['log', 'warn', 'error', 'info', 'debug'].map(key => [key, (...args) => logs.push(args)]))
  };
  runInNewContext(source, context);
  const api = context.self.AudiobookCloudSpeech;
  return {
    api, sockets, timers, logs, context,
    release() { releaseDigest(new Uint8Array(32).buffer); },
    expire() {
      assert.equal(timers.size, 1);
      const [id, timer] = timers.entries().next().value;
      assert.ok(timer.delay > 0);
      timers.delete(id);
      timer.fn();
    }
  };
}

function safe(value) {
  assert.ok(typeof value === 'string' && value.length > 0);
  assert.ok(!/PRIVATE_SENTINEL|\.txt|wss:|subscription-key|sec-ms-gec|open this page in edge|microsoft edge/i.test(value));
}

async function start(fault = '', signal) {
  const h = harness(fault);
  h.results = [];
  h.api.speak(sentinel, 'en-US-JennyNeural', 'en-US', 0, signal).then(
    parts => h.results.push({parts}), error => h.results.push({error}));
  await tick();
  h.socket = h.sockets[0];
  if (h.socket && !h.results.length) {
    assert.ok(h.socket.addressOK && h.socket.configured);
    assert.equal(h.timers.size, 1);
    h.late = {open: h.socket.onopen, error: h.socket.onerror, close: h.socket.onclose, message: h.socket.onmessage};
  }
  return h;
}

async function check(h, code) {
  await tick();
  assert.equal(h.results.length, 1);
  assert.equal(h.timers.size, 0);
  const {error, parts} = h.results[0];
  if (code) {
    assert.ok(error?.code === code && error.message === code);
    assert.equal(error.name === 'AbortError', code === 'canceled');
    safe(error.message);
    safe(h.api.messageFor(error));
    assert.ok(h.api.messageFor(error) === h.api.message(code));
    assert.ok(!('cause' in error));
  } else {
    assert.ok(Array.isArray(parts) && parts.length > 0);
    assert.deepEqual(Buffer.concat(parts.map(part => Buffer.from(part))), Buffer.from(frame));
  }
  if (h.socket) {
    const s = h.socket, count = s.sent.length;
    assert.equal(s.closes, 1);
    for (const key of ['onopen', 'onclose', 'onmessage', 'onerror']) assert.ok(s[key] == null);
    h.late?.open();
    h.late?.error(unsafe);
    h.late?.close({code: 1006, reason: unsafe.message});
    h.late?.message({data: binary(frame)});
    h.late?.message({data: end});
    await tick();
    assert.equal(s.sent.length, count);
    assert.equal(s.closes, 1);
    assert.equal(h.results.length, 1);
    assert.equal(h.timers.size, 0);
    if (parts) assert.equal(parts.reduce((n, part) => n + part.length, 0), frame.length);
  }
  assert.equal(h.logs.length, 0);
}

let scenario = 'initialization';
try {
  // Sec-MS-GEC v2 is computed with a synchronous local SHA/CS64 digest and does
  // not call Web Crypto subtle.digest, so initialization faults are injected via
  // identifier creation and WebSocket construction instead.
  for (const [fault, code] of [['id', 'init_failed'], ['create', 'socket_create'], ['configure', 'socket_create']]) {
    scenario = fault;
    await check(await start(fault), code);
  }
  scenario = 'initialization';
  let h = await start();

  scenario = 'pre-open timeout';
  h = await start();
  h.expire();
  h.late.open();
  assert.equal(h.socket.sent.length, 0);
  await check(h, 'connect_timeout');

  scenario = 'pre-open close';
  h = await start();
  h.socket.onclose({code: 1006, reason: unsafe.message});
  h.late.error(unsafe);
  await check(h, 'connect_closed');

  scenario = 'first error and cleanup';
  h = await start('close-throws');
  h.socket.onerror(unsafe);
  // A failed handshake retries once; late events on the detached socket are ignored.
  h.late.open();
  h.late.close({code: 1006, reason: unsafe.message});
  assert.equal(h.results.length, 0);
  assert.equal(h.socket.sent.length, 0);
  assert.equal(h.sockets.length, 1);
  h.expire();
  await tick();
  assert.equal(h.sockets.length, 2);
  h.sockets[1].onerror(unsafe);
  await check(h, 'connect_error');
  assert.equal(h.socket.sent.length, 0);
  assert.equal(h.sockets[1].closes, 1);

  scenario = 'connect_error retry succeeds';
  h = await start();
  h.socket.onerror(unsafe);
  h.expire();
  await tick();
  assert.equal(h.sockets.length, 2);
  h.sockets[1].onopen();
  h.sockets[1].onmessage({data: binary(frame)});
  h.sockets[1].onmessage({data: end});
  await check(h);

  scenario = 'cancel during retry wait';
  const retryController = new AbortController();
  h = await start('', retryController.signal);
  h.socket.onerror(unsafe);
  retryController.abort(unsafe);
  await check(h, 'canceled');
  assert.equal(h.sockets.length, 1);

  for (const fault of ['send', 'second-send']) {
    scenario = fault;
    h = await start(fault);
    h.socket.onopen();
    h.late.close({code: 1006});
    await check(h, 'send_failed');
  }
  scenario = 'independent response deadline';
  h = await start();
  const staleTimer = h.timers.values().next().value.fn;
  h.socket.onopen();
  staleTimer();
  assert.equal(h.socket.closes, 0);
  h.expire();
  await check(h, 'response_timeout');

  scenario = 'post-open error';
  h = await start();
  h.socket.onopen();
  h.socket.onerror(unsafe);
  await check(h, 'stream_error');

  scenario = 'partial audio followed by abnormal close';
  h = await start();
  h.socket.onopen();
  h.socket.onmessage({data: binary(frame)});
  h.socket.onclose({code: 1006, wasClean: false, reason: unsafe.message});
  await check(h, 'stream_closed');

  scenario = 'empty or malformed audio';
  h = await start();
  h.socket.onopen();
  for (const data of [binary([]), binary(frame, 'audio.metadata'), new Uint8Array([0, 50, 1]).buffer, binary([1, 2, 3]), end]) h.socket.onmessage({data});
  await check(h, 'empty');

  scenario = 'service response redaction';
  h = await start();
  h.socket.onopen();
  h.socket.onmessage({data: 'Path:response\r\n\r\n' + unsafe.message + ' Path:turn.end'});
  assert.equal(h.socket.closes, 0);
  h.socket.onmessage({data: 'Path:turn.error\r\n\r\n' + unsafe.message});
  await check(h, 'response_failed');
  safe(h.api.messageFor(unsafe));
  safe(h.api.messageFor('blocked'));
  safe(h.api.messageFor({message: '__proto__'}));
  const codes = ['socket_create', 'connect_timeout', 'connect_closed', 'connect_error', 'send_failed', 'stream_error', 'stream_closed', 'response_timeout', 'empty'];
  const messages = codes.map(code => h.api.message(code));
  messages.forEach(safe);
  assert.equal(new Set(messages).size, codes.length);

  for (const stage of ['before', 'connecting', 'streaming']) {
    scenario = 'cancel ' + stage;
    const controller = new AbortController();
    if (stage === 'before') controller.abort(unsafe);
    h = await start('', controller.signal);
    if (stage === 'streaming') h.socket.onopen();
    controller.abort(unsafe);
    await check(h, 'canceled');
    if (stage === 'before') assert.equal(h.sockets.length, 0);
  }

  for (const fault of ['', 'fallback-id']) {
    scenario = 'successful simulated turn';
    h = await start(fault);
    h.socket.onopen();
    h.late.open();
    assert.equal(h.socket.sent.length, 2);
    assert.ok(h.socket.sent[0].includes('Path:speech.config'));
    assert.ok(/^X-RequestId:[a-f0-9]{32}\r\n/i.test(h.socket.sent[1]));
    assert.ok(h.socket.sent[1].includes('Path:ssml'));
    h.socket.onmessage({data: binary(frame.subarray(0, 2))});
    h.socket.onmessage({data: binary(frame.subarray(2))});
    h.socket.onmessage({data: end});
    await check(h);
  }

  scenario = 'sample adapter';
  h = harness();
  Object.assign(h.context, {window: h.context.self, navigator: {userAgent: ''}, document: {readyState: 'complete', getElementById: () => null}});
  runInNewContext(picker, h.context);
  const sample = h.context.self.AudiobookCloud.sample('A short sample.', 'en-US-JennyNeural', 0);
  await tick();
  h.sockets[0].onopen();
  h.sockets[0].onmessage({data: binary(frame)});
  h.sockets[0].onmessage({data: end});
  const blob = await sample;
  assert.equal(blob.type, 'audio/mpeg');
  assert.equal(blob.size, frame.length);
  assert.equal(h.timers.size, 0);
  assert.equal(h.logs.length, 0);
  console.log('Cloud speech simulations passed. No real browser, Edge, service or playback was tested.');
} catch {
  // Never print the thrown object, request data, endpoint, or assertion operands.
  console.error('Cloud speech simulation failed: ' + scenario);
  process.exitCode = 1;
}

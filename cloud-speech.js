/* Free cloud narration over Microsoft's speech service.

   This file runs in two places and must stay free of DOM access:
   - the page (loaded before cloud-voice.js), so the voice sample button can synthesize one sentence;
   - narration-worker.js (via importScripts), so a whole book can be generated in the background.

   The voice catalog is local to the site. Synthesis connects directly to the
   speech service. A WebSocket failure does not identify the browser or prove
   why the upstream handshake failed. */
(function (root) {
  'use strict';

  var SOCKET = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
  var TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
  var VERSION = '2-155.0.4283.45';
  var FORMAT = 'audio-24khz-48kbitrate-mono-mp3';
  var CHUNK = 900;
  var TIMEOUT = 25e3;
  var CONNECT_ATTEMPTS = 2; // one extra handshake attempt on connect_error only
  var RETRY_DELAY = 150;

  var catalogPromise = null;

  function localeFor(voice) {
    if (!catalogPromise) {
      catalogPromise = Promise.resolve().then(function () {
        return fetch('/cloud-voices.json', { cache: 'force-cache' });
      })
        .then(function (response) { return response.ok ? response.json() : []; })
        .then(function (list) {
          var map = new Map();
          if (Array.isArray(list)) for (var entry of list) if (entry && entry.id) map.set(entry.id, entry.locale || '');
          return map;
        })
        .catch(function () { return new Map(); });
    }
    return catalogPromise.then(function (map) { return map.get(voice) || 'en-US'; });
  }

  // Sec-MS-GEC v2 token (<16 hex>-<64 hex>). Microsoft started rejecting the
  // v1 64-hex token with 403 on the Edge speech WebSocket in October 2026.
  // The v2 token combines a SHA-256 digest with a CS64 digest of the same
  // 5-minute time-window string; constants match the public edge-tts 7.3+
  // implementation of the Edge Read Aloud client.
  var SHA_INITIAL = [0x6A09E667,0xBB67AE85,0x3C6EF372,0xA54FF53A,0x510E527F,0x9B05688C,0x1F83D9AB,0x5BE0CD19];
  var SHA_STATE = [0xFD9FBEA2,0x91243CE7,0xBE499094,0xCD2E1E0A,0x6C006F49,0x04BD35AB,0xFEB0A7E4,0x03EFFBD2];
  var SHA_SCHEDULE = [0xEB24BF9E,0x1558691F,0xA0C09EE2,0x0CFA32BA,0xA622EE8C,0xD1DD9491,0xC0DD25A0,0xF9E70AB6,0xF0C31573,0x7058CE4E,0x7188E606,0x00E5AB33,0xD258B060,0x72766564];
  var SHA_ROUND = [0x428A2F98,0x71374491,0xB5C0FBCF,0xE9B5DBA5,0x3956C25B,0x59F111F1,0x923F82A4,0xAB1C5ED5,0xD807AA98,0x12835B01,0x243185BE,0x550C7DC3,0x72BE5D74,0x80DEB1FE,0x9BDC06A7,0xC19BF174,0xE49B69C1,0xEFBE4786,0x0FC19DC6,0x240CA1CC,0x2DE92C6F,0x4A7484AA,0x5CB0A9DC,0x76F988DA,0x983E5152,0xA831C66D,0xB00327C8,0xBF597FC7,0xC6E00BF3,0xD5A79147,0x06CA6351,0x14292967,0x27B70A85,0x2E1B2138,0x4D2C6DFC,0x53380D13,0x650A7354,0x766A0ABB,0x81C2C92E,0x92722C85,0xA2BFE8A1,0xA81A664B,0xC24B8B70,0xC76C51A3,0xD192E819,0xD6990624,0xF40E3585,0x106AA070,0x19A4C116,0x1E376C08,0x2748774C,0x34B0BCB5,0x391C0CB3,0x4ED8AA4A,0x5B9CCA4F,0x682E6FF3,0x748F82EE,0x78A5636F,0x84C87814,0x8CC70208,0x90BEFFFA,0xA4506CEB,0xBEF9A3F7,0xC67178F2];
  var SHA_BLOCK = SHA_ROUND.slice(0, 14).concat([0xC9DC06A7], SHA_ROUND.slice(15));
  var SHA_SIGMA0_ADJ = 0x059C0B80, SHA_SIGMA1_ADJ = 0x000B92C0;
  var CS_COEFF = [[0xE82E91B1,0xB32700D0],[0x44DE24C6,0x88DFF51D],[0x3BEB65BC,0x29514038],[0xC89C5933,0xB328CBDF],[0x8D1EC211,0xD405B4D5],[0x314EF5D5,0x26E55F3C],[0xE92491B1,0x607801C6],[0xF0A5B9D5,0x82B2C1FB],[0x06064CF3,0xFA51A3DA],[0xDA79FA60,0x207CC464],[0xBED20560,0x3C3C74F3],[0x89F9C9F8,0xD2D14B61],[0x35FA38C6,0xBB04A2C1],[0xCB49E3C6,0xC5626167]];
  var CS_FACTOR = 0x82893933, CS_ADJ0 = 0xF2F90B1A, CS_ADJ1 = 0x0B1A0000;
  var TOKEN_CACHE = { bucket: -1, value: '' };
  function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
  function rol16(x) { return ((x << 16) | (x >>> 16)) >>> 0; }
  function shaSigma0(x) { return (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) >>> 0; }
  function shaSigma1(x) { return (rotr(x, 17) ^ rotr(x, 19) ^ (x >>> 10)) >>> 0; }
  function imul(a, b) { return Math.imul(a || 0, b || 0) >>> 0; }
  function shaRounds(state, words, first) {
    var a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
    var constants = first === 14 ? SHA_BLOCK : SHA_ROUND;
    for (var i = first; i < 64; i++) {
      var s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      var ch = ((e & f) ^ ((~e) & g)) >>> 0;
      var t1 = (h + s1 + ch + constants[i] + words[i]) >>> 0;
      var s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      var t2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    return [a, b, c, d, e, f, g, h];
  }
  function shaExpand(words, first) {
    for (var i = first; i < 64; i++) words.push((shaSigma1(words[i - 2]) + words[i - 7] + shaSigma0(words[i - 15]) + words[i - 16]) >>> 0);
  }
  function shaInitState(d7) {
    var w = [];
    for (var z = 0; z < 16; z++) w.push(0);
    w[14] = ((d7[0] << 16) | (d7[1] << 8) | d7[2]) >>> 0;
    w[15] = ((d7[3] << 24) | (d7[4] << 16) | (d7[5] << 8) | d7[6]) >>> 0;
    for (var i = 16; i < 30; i++) {
      var v = SHA_SCHEDULE[i - 16];
      if (i - 2 >= 14) v += i === 16 ? (shaSigma1(w[i - 2]) ^ SHA_SIGMA1_ADJ) : shaSigma1(w[i - 2]);
      if (i - 7 >= 14) v += w[i - 7];
      if (i - 15 >= 14) v += i === 29 ? (shaSigma0(w[i - 15]) ^ SHA_SIGMA0_ADJ) : shaSigma0(w[i - 15]);
      w.push(v >>> 0);
    }
    w.push((shaSigma1(w[28]) + w[23] + shaSigma0(w[15]) + w[14] + 0xC9DC06A7 - SHA_ROUND[14]) >>> 0);
    shaExpand(w, 31);
    var work = shaRounds(SHA_STATE, w, 14);
    return SHA_INITIAL.map(function (x, i) { return (x + work[i]) >>> 0; });
  }
  function shaDigest(data) {
    var len = 57 + data.length, pad = data.slice(7);
    pad.push(0x80);
    var zeros = ((55 - len) % 64 + 64) % 64;
    for (var z = 0; z < zeros; z++) pad.push(0);
    var bits = len * 8;
    pad.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
    var state = shaInitState(data.slice(0, 7));
    for (var off = 0; off < pad.length; off += 64) {
      var w = [];
      for (var i = 0; i < 16; i++) {
        var o = off + i * 4;
        w.push(((pad[o] << 24) | (pad[o + 1] << 16) | (pad[o + 2] << 8) | pad[o + 3]) >>> 0);
      }
      shaExpand(w, 16);
      var work = shaRounds(state, w, 0);
      state = state.map(function (x, i) { return (x + work[i]) >>> 0; });
    }
    return state;
  }
  function hexLE(word) {
    return [word & 255, (word >>> 8) & 255, (word >>> 16) & 255, (word >>> 24) & 255]
      .map(function (x) { return x.toString(16).padStart(2, '0'); }).join('').toUpperCase();
  }
  function cs64Digest(data, digestBytes) {
    function wordAt(o) { return ((digestBytes[o] | (digestBytes[o + 1] << 8) | (digestBytes[o + 2] << 16) | (digestBytes[o + 3] << 24)) >>> 0); }
    var keyA = (wordAt(0) | 1) >>> 0, keyB = (wordAt(4) | 1) >>> 0;
    var factors = [imul(keyA, CS_FACTOR), imul(keyB, CS_FACTOR)];
    var terms = [], offsets = [];
    for (var i = 0; i < CS_COEFF.length; i++) {
      terms.push(imul(CS_COEFF[i][0], factors[i % 2]));
      offsets.push(CS_COEFF[i][1]);
    }
    var raw = [0].concat(data), padded = raw.slice();
    while (padded.length % 4) padded.push(0);
    var words = [];
    for (var j = 0; j < padded.length; j += 4) words.push(((padded[j] | (padded[j + 1] << 8) | (padded[j + 2] << 16) | (padded[j + 3] << 24)) >>> 0));
    if (words.length % 2) words.push(0);
    words.forEach(function (w, idx) {
      var term = imul(w, idx % 2 === 0 ? keyA : keyB);
      var off = imul(rol16(w), idx % 2 === 0 ? 0xEF0569FB : 0xC31713DB);
      if (idx === 0) {
        term = (term + imul(CS_ADJ0, factors[0])) >>> 0;
        off = (off + CS_ADJ1) >>> 0;
      }
      terms.push(term);
      offsets.push(off);
    });
    var swapAcc = 0, swapLast = 0, state = 0, acc = 0;
    for (var k = 0; k < terms.length; k += 2) {
      var x = terms[k], y = terms[k + 1];
      var t = rol16((offsets[k] + x) >>> 0);
      var q = imul(t, 0x76F50F34);
      swapAcc = (swapAcc + imul(rol16(q), 0xC3EFEA97) + q) >>> 0;
      t = rol16((offsets[k + 1] + y) >>> 0);
      q = imul(t, 0x1881CE3C);
      swapLast = (imul(rol16(q), 0x35BD1EC9) + q) >>> 0;
      swapAcc = (swapAcc + swapLast) >>> 0;
      state = (imul(state, keyA) + x) >>> 0;
      state = imul(rol16(state), 0xCF98B111);
      state = imul(rol16(state), 0x87085B9F);
      state = imul(rol16(state), 0x12CEB96D);
      state = imul(rol16(state), 0x257E1D83);
      acc = (acc + state) >>> 0;
      t = (imul(state, keyB) + y) >>> 0;
      t = imul(rol16(t), 0xA27416F5);
      t = imul(rol16(t), 0xD38396FF);
      state = imul(rol16(imul(rol16(t), 0x7C932B89)), 0xBFA49F69);
      acc = (acc + state) >>> 0;
    }
    return hexLE((swapLast ^ state) >>> 0) + hexLE((swapAcc ^ acc) >>> 0);
  }
  function gecToken() {
    var ticks = Math.floor(Date.now() / 1000) + 11644473600;
    ticks -= ticks % 300;
    if (TOKEN_CACHE.bucket === ticks) return TOKEN_CACHE.value;
    var text = String(ticks * 10000000) + TOKEN;
    var data = [];
    for (var i = 0; i < text.length; i++) data.push(text.charCodeAt(i));
    var digestWords = shaDigest(data);
    var bytes = new Uint8Array(32);
    digestWords.forEach(function (v, idx) {
      bytes[idx * 4] = v >>> 24; bytes[idx * 4 + 1] = (v >>> 16) & 255;
      bytes[idx * 4 + 2] = (v >>> 8) & 255; bytes[idx * 4 + 3] = v & 255;
    });
    var hex = '';
    for (var h = 0; h < bytes.length; h++) hex += bytes[h].toString(16).padStart(2, '0');
    var value = cs64Digest(data, bytes) + '-' + hex.toUpperCase();
    TOKEN_CACHE = { bucket: ticks, value: value };
    return value;
  }
  function signature() { return Promise.resolve(gecToken()); }

  // Edge Read Aloud expects JavaScript-style UTC timestamps, not ISO strings.
  // The SSML header carries the same value with a trailing Z (Edge's own quirk).
  var DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  var MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function edgeStamp(iso) {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return DAYS[d.getUTCDay()] + ' ' + MONTHS[d.getUTCMonth()] + ' ' + p(d.getUTCDate()) + ' ' + d.getUTCFullYear()
      + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds())
      + ' GMT+0000 (Coordinated Universal Time)';
  }

  function escape(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function ssml(text, voice, lang, rate) {
    return '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="' + (lang || 'en-US') + '">'
      + '<voice name="' + voice + '"><prosody rate="' + (rate >= 0 ? '+' : '') + rate + '%" pitch="+0Hz">'
      + escape(text) + '</prosody></voice></speak>';
  }

  function split(text) {
    var out = [], rest = String(text).replace(/\s+/g, ' ').trim();
    while (rest.length > CHUNK) {
      var cut = -1, match;
      var pattern = /[.!?\u3002\uFF01\uFF1F\u2026\uFF1B;]\s?/g;
      while ((match = pattern.exec(rest))) {
        if (match.index < 160) continue;
        if (match.index > CHUNK) break;
        cut = match.index + match[0].length;
      }
      if (cut < 0) cut = rest.lastIndexOf(' ', CHUNK);
      if (cut < 0) cut = CHUNK;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out.filter(Boolean);
  }

  // Use compact, independently generated connection and request identifiers.
  // Older secure contexts may have Web Crypto without randomUUID().
  function identifier() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID().replace(/-/g, '');
    var bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    return Array.from(bytes, function (byte) { return byte.toString(16).padStart(2, '0'); }).join('');
  }

  function pathOf(headers) {
    var match = /^Path:[ \t]*([^\r\n]+)$/im.exec(headers.split(/\r?\n\r?\n/, 1)[0]);
    return match ? match[1].trim().toLowerCase() : '';
  }

  // A nonempty binary envelope is not proof of audio. Look for at least one
  // complete Layer III frame across spans, without merging the whole response.
  // This is a framing check, not a guarantee that a decoder can play the MP3.
  function hasAudio(parts) {
    var total = parts.reduce(function (sum, part) { return sum + part.length; }, 0);
    var header = 0, seen = 0;
    for (var part of parts) {
      for (var byte of part) {
        header = (header << 8) | byte;
        seen++;
        if ((header >>> 21) !== 2047 || ((header >>> 17) & 3) !== 1) continue;
        var version = (header >>> 19) & 3, index = (header >>> 12) & 15;
        var frequency = (header >>> 10) & 3;
        if (version === 1 || !index || index === 15 || frequency === 3) continue;
        var rates = version === 3 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]
          : [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
        var hz = [44100,48000,32000][frequency] / (version === 3 ? 1 : version === 2 ? 2 : 4);
        var size = Math.floor((version === 3 ? 144000 : 72000) * rates[index] / hz) + ((header >>> 9) & 1);
        if (total - seen + 4 >= size) return true;
      }
    }
    return false;
  }

  // One chunk -> MP3 byte spans. Only fixed codes cross the error boundary.
  // Existing four-argument callers and worker termination remain supported.
  function speak(text, voice, lang, rate, signal) {
    return new Promise(function (resolve, reject) {
      var socket, timer, retryTimer, phase = 'initializing', parts = [], attempts = 0;
      function cancel() { finish('canceled'); }
      function finish(code) {
        if (phase === 'done') return;
        phase = 'done';
        clearTimeout(timer);
        clearTimeout(retryTimer);
        if (signal) signal.removeEventListener('abort', cancel);
        if (socket) {
          socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
          try { socket.close(); } catch (_) {}
        }
        if (!code) { resolve(parts); return; }
        var error = Error(code);
        error.code = code;
        if (code === 'canceled') error.name = 'AbortError';
        reject(error);
      }
      function deadline(code) {
        clearTimeout(timer);
        var expected = phase;
        timer = setTimeout(function () { if (phase === expected) finish(code); }, TIMEOUT);
      }
      if (signal) {
        if (signal.aborted) { cancel(); return; }
        signal.addEventListener('abort', cancel, { once: true });
      }
      // A failed WebSocket handshake is often transient. Retry once with a fresh
      // connection id and signature before reporting connect_error; never retry
      // after the socket opened, and never switch the visitor's chosen voice.
      function connect() {
        attempts++;
        phase = 'initializing';
        deadline('init_timeout');
        Promise.resolve().then(function () {
          if (phase === 'initializing') return signature();
        }).then(function (sig) {
          if (phase !== 'initializing') return;
          var url = SOCKET
            + '?Ocp-Apim-Subscription-Key=' + encodeURIComponent(TOKEN)
            + '&Sec-MS-GEC=' + encodeURIComponent(sig)
            + '&Sec-MS-GEC-Version=' + encodeURIComponent(VERSION)
            + '&ConnectionId=' + identifier();
          try {
            socket = new WebSocket(url);
            socket.binaryType = 'arraybuffer';
          } catch (_) { finish('socket_create'); return; }
          phase = 'connecting';
          deadline('connect_timeout');
          socket.onopen = function () {
            if (phase !== 'connecting') return;
            phase = 'streaming';
            deadline('response_timeout');
            try {
              socket.send('X-Timestamp:' + edgeStamp()
                + '\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n'
                + JSON.stringify({ context: { synthesis: { audio: {
                  metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                  outputFormat: FORMAT
                } } } }) + '\r\n');
              if (phase !== 'streaming') return;
              socket.send('X-RequestId:' + identifier()
                + '\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:' + edgeStamp() + 'Z'
                + '\r\nPath:ssml\r\n\r\n' + ssml(text, voice, lang, rate));
            } catch (_) { finish('send_failed'); }
          };
          socket.onmessage = function (event) {
            if (phase !== 'streaming') return;
            try {
              if (typeof event.data === 'string') {
                var path = pathOf(event.data);
                if (path === 'turn.end') finish(hasAudio(parts) ? '' : 'empty');
                else if (path === 'turn.error' || path === 'error') finish('response_failed');
                return;
              }
              var bytes = new Uint8Array(event.data);
              if (bytes.length < 2) return;
              var offset = 2 + ((bytes[0] << 8) | bytes[1]);
              if (offset >= bytes.length) return;
              var headers = new TextDecoder().decode(bytes.subarray(2, offset));
              if (pathOf(headers) === 'audio') parts.push(bytes.subarray(offset));
            } catch (_) { finish('response_failed'); }
          };
          socket.onerror = function () {
            if (phase === 'connecting' && attempts < CONNECT_ATTEMPTS) {
              var failed = socket;
              socket = null;
              if (failed) {
                failed.onopen = failed.onmessage = failed.onerror = failed.onclose = null;
                try { failed.close(); } catch (_) {}
              }
              phase = 'retrying';
              clearTimeout(timer);
              retryTimer = setTimeout(function () { if (phase === 'retrying') connect(); }, RETRY_DELAY);
              return;
            }
            finish(phase === 'connecting' ? 'connect_error' : 'stream_error');
          };
          socket.onclose = function (event) {
            if (phase === 'connecting') finish('connect_closed');
            else if (phase === 'streaming') {
              // Never cache partial narration after an abnormal disconnect.
              if (event && event.wasClean && event.code === 1000) finish(hasAudio(parts) ? '' : 'empty');
              else finish('stream_closed');
            }
          };
        }).catch(function () { finish(phase === 'initializing' ? 'init_failed' : 'socket_create'); });
      }
      connect();
    });
  }

  var messages = {
    init_failed: 'Cloud narration could not prepare the connection.',
    init_timeout: 'Cloud narration timed out while preparing the connection.',
    socket_create: 'The cloud voice connection could not be created.',
    connect_timeout: 'The cloud voice connection timed out before it opened.',
    connect_closed: 'The cloud voice connection closed before it opened.',
    connect_error: 'An error occurred while connecting to the cloud voice service.',
    send_failed: 'Cloud narration connected but could not send the speech request.',
    stream_error: 'Cloud narration encountered a connection error while receiving audio.',
    stream_closed: 'The cloud voice connection closed before narration finished.',
    response_timeout: 'Cloud narration connected but timed out waiting for the audio to finish.',
    response_failed: 'Cloud narration connected but the speech response failed.',
    empty: 'The cloud voice service returned no usable MP3 audio.',
    blocked: 'Cloud narration could not connect to the speech service.',
    timeout: 'The cloud voice request timed out.',
    failed: 'Cloud narration could not finish.'
  };
  function message(code) {
    if (code === 'canceled') return 'Cloud narration canceled.';
    var text = typeof code === 'string' && Object.prototype.hasOwnProperty.call(messages, code)
      ? messages[code] : messages.failed;
    return text + ' Try again, or choose a local voice in Audio settings.';
  }

  root.AudiobookCloudSpeech = {
    speak: speak,
    split: split,
    localeFor: localeFor,
    message: message,
    messageFor: function (error) {
      if (error && error.name === 'AbortError') return message('canceled');
      return message(typeof error === 'string' ? error : error && (error.code || error.message));
    }
  };
})(typeof self !== 'undefined' ? self : window);

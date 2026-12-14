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
  var VERSION = '1-155.0.4283.45';
  var FORMAT = 'audio-24khz-48kbitrate-mono-mp3';
  var CHUNK = 900;
  var TIMEOUT = 25e3;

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

  function signature() {
    var ticks = Math.floor(Date.now() / 1000) + 11644473600;
    ticks -= ticks % 300;
    ticks *= 1e7;
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(ticks) + TOKEN)).then(function (digest) {
      var bytes = new Uint8Array(digest), hex = '';
      for (var i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
      return hex.toUpperCase();
    });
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
      var socket, timer, phase = 'initializing', parts = [];
      function cancel() { finish('canceled'); }
      function finish(code) {
        if (phase === 'done') return;
        phase = 'done';
        clearTimeout(timer);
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
            socket.send('X-Timestamp:' + new Date().toISOString()
              + '\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n'
              + JSON.stringify({ context: { synthesis: { audio: {
                metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                outputFormat: FORMAT
              } } } }));
            if (phase !== 'streaming') return;
            socket.send('X-RequestId:' + identifier()
              + '\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:' + new Date().toISOString()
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

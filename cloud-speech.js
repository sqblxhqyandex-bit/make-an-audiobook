/* Free cloud narration over Microsoft's speech service.

   This file runs in two places and must stay free of DOM access:
   - the page (loaded before cloud-voice.js), so the voice sample button can synthesize one sentence;
   - narration-worker.js (via importScripts), so a whole book can be generated in the background.

   Nothing here talks to our own server. The browser connects straight to
   wss://api.msedgeservices.com, which is the service Microsoft Edge itself uses.
   Microsoft only accepts that handshake from an Edge user agent, so the page must
   gate this feature on being opened in Microsoft Edge. */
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
      catalogPromise = fetch('/cloud-voices.json', { cache: 'force-cache' })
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

  /* One chunk of text -> array of MP3 byte spans. Rejects with an Error whose
     message is a code: blocked | timeout | empty | failed. */
  function speak(text, voice, lang, rate) {
    return signature().then(function (sig) {
      return new Promise(function (resolve, reject) {
        var url = SOCKET
          + '?Ocp-Apim-Subscription-Key=' + TOKEN
          + '&Sec-MS-GEC=' + sig
          + '&Sec-MS-GEC-Version=' + VERSION
          + '&ConnectionId=' + crypto.randomUUID();
        var socket;
        try {
          socket = new WebSocket(url);
        } catch (error) {
          reject(Error('blocked'));
          return;
        }
        socket.binaryType = 'arraybuffer';
        var parts = [], opened = false, settled = false, timer;

        function finish(code) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { socket.close(); } catch (error) {}
          if (code) reject(Error(code)); else resolve(parts);
        }

        timer = setTimeout(function () { finish(opened ? 'timeout' : 'blocked'); }, TIMEOUT);

        socket.onopen = function () {
          opened = true;
          socket.send('X-Timestamp:' + new Date().toISOString()
            + '\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n'
            + JSON.stringify({ context: { synthesis: { audio: {
              metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
              outputFormat: FORMAT
            } } } }));
          socket.send('X-RequestId:' + crypto.randomUUID()
            + '\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:' + new Date().toISOString()
            + '\r\nPath:ssml\r\n\r\n' + ssml(text, voice, lang, rate));
        };

        socket.onmessage = function (event) {
          if (typeof event.data === 'string') {
            if (event.data.indexOf('Path:turn.end') > -1) finish(parts.length ? '' : 'empty');
            return;
          }
          var bytes = new Uint8Array(event.data);
          if (bytes.length < 2) return;
          var header = (bytes[0] << 8) | bytes[1];
          if (bytes.length < 2 + header) return;
          if (new TextDecoder().decode(bytes.subarray(2, 2 + header)).indexOf('Path:audio') > -1) {
            parts.push(bytes.subarray(2 + header));
          }
        };

        socket.onerror = function () { finish(opened ? 'failed' : 'blocked'); };
        socket.onclose = function () {
          if (!opened) finish('blocked');
          else if (!settled) finish(parts.length ? '' : 'failed');
        };
      });
    });
  }

  function message(code) {
    if (code === 'blocked') return 'The free cloud voice only works in Microsoft Edge right now. Open this page in Edge, or choose a local voice in Audio settings.';
    if (code === 'timeout') return 'The free cloud voice took too long to answer. Try again, or choose a local voice in Audio settings.';
    return 'The free cloud voice returned no audio. Try again, or choose a local voice in Audio settings.';
  }

  root.AudiobookCloudSpeech = {
    speak: speak,
    split: split,
    localeFor: localeFor,
    message: message,
    messageFor: function (error) { return message(String(error && error.message || error)); }
  };
})(typeof self !== 'undefined' ? self : window);

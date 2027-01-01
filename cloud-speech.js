/* Free cloud narration through this site's /api/narrate relay.

   This file runs in two places and must stay free of DOM access:
   - the page (loaded before cloud-voice.js), so the voice sample button can synthesize one sentence;
   - narration-worker.js (via importScripts), so a whole book can be generated in the background.

   The page sends only the selected passage to the same-origin Worker, which
   forwards it to Microsoft's speech service and returns MP3 audio. Nothing
   is sent unless the visitor switches cloud voices on. */
(function (root) {
  'use strict';

  var ENDPOINT = '/api/narrate';
  var CHUNK = 900;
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

  function split(text) {
    var out = [], rest = String(text).replace(/\s+/g, ' ').trim();
    while (rest.length > CHUNK) {
      var cut = -1, match;
      var pattern = /[.!?\u3002\uFF01\uFF1F\u2026\uFF1B;]\s?/g;
      while ((match = pattern.exec(rest))) {
        if (match.index < 160) continue;
        if (match.index + match[0].length > CHUNK) break;
        cut = match.index + match[0].length;
      }
      if (cut < 0) cut = rest.lastIndexOf(' ', CHUNK);
      if (cut < 0) cut = CHUNK;
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out.filter(Boolean);
  }

  function coded(code) {
    var error = Error(code);
    error.code = code;
    return error;
  }

  function hasAudio(bytes) {
    if (bytes.length < 256) return false;
    if (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) return true;
    return bytes[0] === 255 && (bytes[1] & 224) === 224;
  }

  // One chunk -> MP3 byte spans. Only fixed codes cross the error boundary.
  // Existing four-argument callers and worker termination remain supported.
  function speak(text, voice, lang, rate, signal) {
    return new Promise(function (resolve, reject) {
      if (signal && signal.aborted) {
        var aborted = coded('canceled');
        aborted.name = 'AbortError';
        reject(aborted);
        return;
      }
      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text, voice: voice, rate: rate }),
        signal: signal
      }).then(function (response) {
        if (response.ok) {
          var type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (type !== 'audio/mpeg') throw coded('not_audio');
          return response.arrayBuffer().then(function (buffer) {
            var bytes = new Uint8Array(buffer);
            if (bytes.length < 256 || !hasAudio(bytes)) throw coded('empty');
            return [bytes];
          });
        }
        return response.json().catch(function () { return {}; }).then(function (body) {
          // The relay names the exact refusal or upstream failure; only fall back
          // to the HTTP status when its body is missing (e.g. an edge error page).
          var code = body && typeof body.error === 'string' && /^[a-z][a-z0-9_]{1,31}$/.test(body.error) ? body.error : '';
          if (response.status === 429) code = code || 'limited';
          else if (response.status === 503) code = code || 'unavailable';
          else if (!code) code = response.status === 413 ? 'size' : response.status === 504 || response.status === 524 ? 'relay_timeout' : response.status >= 500 ? 'relay_' + response.status : 'invalid';
          var error = coded(code);
          error.status = response.status;
          var wait = response.headers?.get('Retry-After');
          if (wait) error.retryMs = /^\d+$/.test(wait) ? Number(wait) * 1000 : Date.parse(wait) - Date.now();
          throw error;
        });
      }).then(resolve, function (error) {
        if (error && error.name === 'AbortError') { reject(error); return; }
        reject(error && error.code ? error : coded('network'));
      });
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
    limited: 'Free cloud narration is busy right now. Wait a moment and try again, or choose a local voice.',
    limited_daily: 'Free cloud narration has reached today\'s shared limit. Try again tomorrow, or choose a local voice.',
    limited_busy: 'Free cloud narration is busy with other books right now. Wait a moment and try again, or choose a local voice.',
    limited_burst: 'Free cloud narration is getting many requests right now. Wait a minute and try again, or choose a local voice.',
    unavailable: 'Cloud narration is temporarily unavailable.',
    catalog_unavailable: 'Cloud narration could not load its voice list. Reload the page and try again, or choose a local voice.',
    storage_unavailable: 'Cloud narration is temporarily unavailable. Wait a moment and try again, or choose a local voice.',
    upstream_unavailable: 'The cloud voice service is not available right now.',
    relay_error: 'Cloud narration stopped unexpectedly on the server. Wait a moment and try again, or choose a local voice.',
    relay_timeout: 'Cloud narration timed out waiting for the server.',
    upstream_error: 'The cloud voice service returned an unexpected error. Try again, or choose a local voice.',
    not_audio: 'The cloud voice service returned an unexpected response.',
    invalid: 'Cloud narration could not send this passage.',
    size: 'This passage is too long for cloud narration.',
    unsupported: 'This cloud voice is not available.',
    network: 'Cloud narration could not reach the server.',
    failed: 'Cloud narration could not finish.'
  };
  function message(code) {
    if (code === 'canceled') return 'Cloud narration canceled.';
    if (typeof code === 'string' && /^relay_\d{3}$/.test(code)) return 'Cloud narration server error (' + code.slice(6) + '). Try again, or choose a local voice in Audio settings.';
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

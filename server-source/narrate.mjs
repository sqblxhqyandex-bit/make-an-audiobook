// Cross-browser cloud narration: POST /api/narrate.
//
// The visitor's page posts one short passage here. This Worker forwards the
// passage to Microsoft's speech service (through the same upstream client that
// used to run in the browser), returns MP3 audio and stores nothing. Nothing is
// synthesized unless the visitor switched cloud voices on.
//
// Limits are deliberately simple: a per-isolate minute window shields the
// upstream from bursts, and a daily counter in D1 caps total usage so one
// caller cannot exhaust the free service for everyone.
import '../cloud-speech-upstream.js';

const BODY_LIMIT = 6000; // JSON bytes; 1200 characters plus voice id and rate
const MAX_CHARS = 1200;
const WINDOW_MS = 60_000;
const WINDOW_REQUESTS = 60;
const MAX_IN_FLIGHT = 4;
const DAILY_REQUESTS = 4000;
const DAILY_CHARS = 2_000_000;

let windowStart = 0;
let windowCount = 0;
let inFlight = 0;
let catalogPromise = null;

const baseHeaders = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'};

function fail(status, error) {
  return Response.json({error}, {status, headers: {...baseHeaders, ...(status === 405 ? {Allow: 'POST'} : {})}});
}

function localeMap(request, env) {
  if (!catalogPromise) {
    catalogPromise = (async () => {
      const response = await env.ASSETS.fetch(new Request(new URL('/cloud-voices.json', request.url).href));
      if (!response.ok) throw Error('catalog unavailable');
      const list = await response.json();
      const map = new Map();
      if (Array.isArray(list)) {
        for (const entry of list) {
          if (entry && typeof entry.id === 'string' && typeof entry.locale === 'string') map.set(entry.id, entry.locale);
        }
      }
      if (!map.size) throw Error('catalog empty');
      return map;
    })().catch((error) => {
      catalogPromise = null;
      throw error;
    });
  }
  return catalogPromise;
}

function limit(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

// Single atomic admission across isolates. Orphaned slots expire after 3 minutes.
// SQLite's clock avoids disagreements between regions. Purge on the next request.
async function reserveNarrationSlot(db, id) {
  const results = await db.batch([
    db.prepare("DELETE FROM narrate_slots WHERE started <= unixepoch()-300"),
    db.prepare(`INSERT INTO narrate_slots(id, started)
      SELECT ?, unixepoch() FROM (SELECT count(*) AS active FROM narrate_slots
      WHERE finished IS NULL AND started > unixepoch()-180) WHERE active < 4
         AND (SELECT count(*) FROM narrate_slots WHERE started > unixepoch()-60) < 60
         AND (SELECT count(*) FROM narrate_slots WHERE outcome='error' AND finished > unixepoch()-60) < 5
         AND (SELECT count(*) FROM narrate_slots WHERE outcome='blocked' AND finished > unixepoch()-120) = 0
      RETURNING id`).bind(id)
  ]);
  return results[1].results.length === 1;
}
async function finishNarrationSlot(db, id, outcome) {
  await db.prepare("UPDATE narrate_slots SET finished=unixepoch(), outcome=? WHERE id=?").bind(outcome,id).run();
}
// Outcome counters for tuning limits: one row per UTC day and result, request
// count and character total only (no text, voice or visitor identifiers).
async function recordOutcome(env, outcome, characters) {
  if (!env.ACCOUNTS_DB) return;
  const day = new Date().toISOString().slice(0, 10);
  try {
    await env.ACCOUNTS_DB.prepare(
      'INSERT INTO narrate_outcomes (day, outcome, requests, characters) VALUES (?, ?, 1, ?) ' +
      'ON CONFLICT(day, outcome) DO UPDATE SET requests = requests + 1, characters = characters + excluded.characters'
    ).bind(day, outcome, characters).run();
  } catch (error) {
    console.error('narrate outcome counter unavailable', error);
  }
}
// Diagnose which admission gate refused a slot (checked after the fact).
async function admissionReason(db) {
  try {
    const row = await db.prepare(
      "SELECT (SELECT count(*) FROM narrate_slots WHERE finished IS NULL AND started > unixepoch()-180) AS active, " +
      "(SELECT count(*) FROM narrate_slots WHERE started > unixepoch()-60) AS recent, " +
      "(SELECT count(*) FROM narrate_slots WHERE outcome='error' AND finished > unixepoch()-60) AS errors, " +
      "(SELECT count(*) FROM narrate_slots WHERE outcome='blocked' AND finished > unixepoch()-120) AS blocked"
    ).first();
    if (!row) return 'rejected_admission';
    if (row.blocked > 0 || row.errors >= 5) return 'rejected_breaker';
    if (row.active >= 4) return 'rejected_concurrency';
    if (row.recent >= 60) return 'rejected_window';
    return 'rejected_admission';
  } catch {
    return 'rejected_admission';
  }
}
async function reserveDaily(env, characters) {
  if (!env.ACCOUNTS_DB) return null;
  const day = new Date().toISOString().slice(0, 10);
  const requestCap = limit(env.NARRATE_DAILY_REQUESTS, DAILY_REQUESTS);
  const charCap = limit(env.NARRATE_DAILY_CHARS, DAILY_CHARS);
  if (characters > charCap) return false;
  try {
    const row = await env.ACCOUNTS_DB.prepare(
      'INSERT INTO narrate_daily (day, requests, characters) VALUES (?, 1, ?) ' +
      'ON CONFLICT(day) DO UPDATE SET requests = requests + 1, characters = characters + excluded.characters ' +
      'WHERE requests < ? AND characters + excluded.characters <= ? RETURNING requests'
    ).bind(day, characters, requestCap, charCap).first();
    return Boolean(row);
  } catch (error) {
    console.error('narrate daily quota unavailable', error);
    return null;
  }
}

export async function handleNarrateRequest(request, env) {
  const url = new URL(request.url);
  if (request.method !== 'POST') return fail(405, 'method');
  if (request.headers.get('Origin') !== url.origin) return fail(403, 'origin');
  const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return fail(415, 'json_required');
  const declared = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(declared) && declared > BODY_LIMIT) return fail(413, 'size');
  let raw;
  try {
    raw = await request.text();
  } catch {
    return fail(400, 'invalid');
  }
  if (raw.length > BODY_LIMIT) return fail(413, 'size');
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return fail(400, 'invalid');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400, 'invalid');
  const {text, voice, rate} = input;
  if (typeof text !== 'string' || typeof voice !== 'string') return fail(400, 'invalid');
  const characters = Array.from(text).length;
  if (!characters) return fail(400, 'invalid');
  if (characters > MAX_CHARS) return fail(413, 'size');
  if (!Number.isInteger(rate) || rate < -50 || rate > 100) return fail(400, 'invalid');

  let locales;
  try {
    locales = await localeMap(request, env);
  } catch (error) {
    console.error('narrate catalog unavailable', error);
    return fail(503, 'catalog_unavailable');
  }
  const locale = locales.get(voice);
  if (!locale) return fail(400, 'unsupported');

  const now = Date.now();
  if (now - windowStart >= WINDOW_MS) {
    windowStart = now;
    windowCount = 0;
  }
  if (windowCount >= WINDOW_REQUESTS || inFlight >= MAX_IN_FLIGHT) {
    await recordOutcome(env, 'rejected_isolate', characters);
    return Response.json({error: 'limited_burst'}, {status: 429, headers: {...baseHeaders, 'Retry-After': '60'}});
  }
  windowCount += 1;
  inFlight += 1;
  let slot, outcome = 'skipped', attempted = false, upstreamCode = '';
  try {
    if (!env.ACCOUNTS_DB) return fail(503, 'storage_unavailable');
    const id = crypto.randomUUID();
    if (!await reserveNarrationSlot(env.ACCOUNTS_DB, id)) {
      await recordOutcome(env, await admissionReason(env.ACCOUNTS_DB), characters);
      return Response.json({error: 'limited_busy'}, {status: 429, headers: {...baseHeaders, 'Retry-After': '60'}});
    }
    slot = id;
    const allowed = await reserveDaily(env, characters);
    if (allowed === null) return fail(503, 'storage_unavailable');
    if (!allowed) {
      await recordOutcome(env, 'rejected_daily', characters);
      return fail(429, 'limited_daily');
    }
    const speech = self.AudiobookCloudSpeech;
    if (!speech || typeof speech.speak !== 'function') return fail(503, 'upstream_unavailable');
    let parts;
    outcome = 'error';
    attempted = true;
    try {
      parts = await speech.speak(text, voice, locale, rate, request.signal);
    } catch (error) {
      const code = String((error && (error.code || error.message)) || '');
      if (code === 'blocked') outcome = 'blocked';
      if (code === 'canceled' || error?.name === 'AbortError') outcome = 'skipped';
      if (code === 'canceled' || (error && error.name === 'AbortError')) return fail(499, 'canceled');
      // Only fixed tokens leave the relay: an unexpected exception must not turn
      // into a blank "failed" that hides whether it was a timeout or transport.
      upstreamCode = /^[a-z][a-z0-9_]{0,31}$/.test(code) ? code : 'upstream_error';
      return fail(502, upstreamCode);
    }
    if (!Array.isArray(parts) || !parts.length) return fail(502, 'empty');
    const audio = new Blob(parts, {type: 'audio/mpeg'});
    if (audio.size < 256) return fail(502, 'empty');
    outcome = 'ok';
    return new Response(audio, {headers: {...baseHeaders, 'Content-Type': 'audio/mpeg'}});
  } catch {
    console.error('Narration admission or processing unavailable');
    return fail(503, 'relay_error');
  } finally {
    inFlight -= 1;
    if (slot) try { await finishNarrationSlot(env.ACCOUNTS_DB, slot, outcome); }
    catch { console.error('Narration slot release failed'); }
    if (attempted) await recordOutcome(env, outcome, characters);
    if (outcome === 'error' || outcome === 'blocked') console.warn('Narration upstream', outcome, upstreamCode || 'none');
  }
}

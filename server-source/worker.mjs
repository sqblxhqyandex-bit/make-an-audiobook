import auth, {sessionAccount} from './auth.mjs';
import {handleAccountRequest, saveSignedInUser} from './accounts.mjs';
import {createTestCheckout, receiveTestWebhook, createLiveCheckout, receiveLiveWebhook, createStudioCheckout, publicPaymentConfiguration, studioEntitlements, recordStudioUsage} from './waffo.mjs';
import {GENERATION_FAILED_EVENT, normalizeGenerationFailedEvent, handleAdminFailuresRequest} from './failures.mjs';
import {handleGuestMessageRequest, handleAdminMessagesRequest} from './messages.mjs';

const SITE_EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const SITE_EVENT_SID = /^[a-f0-9]{16}$/;
const SITE_EVENT_PROPS_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const SITE_EVENT_WORKER_ONLY = new Set(['purchase', 'refund', 'checkout_started', 'checkout_completed']);
const SITE_EVENT_BODY_LIMIT = 8192;
const SITE_EVENT_PROPS_LIMIT = 2048;

function siteEventJson(value, status = 200) {
  return Response.json(value, {status, headers: {'Cache-Control': 'no-store'}});
}

function siteEventId() {
  return `evt_${Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function siteEventProps(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kept = {};
  let count = 0;
  for (const [key, item] of Object.entries(value)) {
    if (count >= 12 || !SITE_EVENT_PROPS_KEY.test(key)) continue;
    if (typeof item === 'string') {
      if (item.length > 200) continue;
      kept[key] = item;
      count += 1;
    } else if (typeof item === 'number' && Number.isFinite(item)) {
      kept[key] = item;
      count += 1;
    } else if (typeof item === 'boolean') {
      kept[key] = item;
      count += 1;
    }
  }
  const text = JSON.stringify(kept);
  return text.length <= SITE_EVENT_PROPS_LIMIT ? text : null;
}

// One browser event in, one contract row out; never a 404 for this route. The
// Worker's declared D1 binding is ACCOUNTS_DB; DB is used only when unbound.
async function receiveSiteEvent(request, env) {
  try {
    if (request.method !== 'POST') {
      return new Response(null, {status: 405, headers: {'Allow': 'POST', 'Cache-Control': 'no-store'}});
    }
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return siteEventJson({error: 'Forbidden'}, 403);
    const declared = Number(request.headers.get('Content-Length') || '0');
    if (Number.isFinite(declared) && declared > SITE_EVENT_BODY_LIMIT) return siteEventJson({error: 'Payload too large'}, 413);
    const body = await request.text();
    if (body.length > SITE_EVENT_BODY_LIMIT) return siteEventJson({error: 'Payload too large'}, 413);
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return siteEventJson({error: 'Invalid request'}, 400);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return siteEventJson({error: 'Invalid request'}, 400);
    const name = typeof payload.name === 'string' ? payload.name : '';
    if (!SITE_EVENT_NAME.test(name)) return siteEventJson({error: 'Invalid event name'}, 400);
    if (SITE_EVENT_WORKER_ONLY.has(name)) return siteEventJson({error: 'Event is written by the payment Worker'}, 400);
    let path = typeof payload.path === 'string' ? payload.path.slice(0, 512) : '';
    const isFailureEvent = name === GENERATION_FAILED_EVENT;
    if (!isFailureEvent && !path) return siteEventJson({error: 'Invalid path'}, 400);
    const db = env.ACCOUNTS_DB || env.DB || Object.values(env).find(value => value && typeof value.prepare === 'function' && typeof value.batch === 'function');
    if (!db) return siteEventJson({error: 'Event record unavailable'}, 503);
    const sid = typeof payload.sid === 'string' && SITE_EVENT_SID.test(payload.sid) ? payload.sid : null;
    const occurredAt = new Date().toISOString();
    let props;
    if (isFailureEvent) {
      const failure = normalizeGenerationFailedEvent(payload, path);
      path = failure.path;
      props = JSON.stringify(failure.props);
    } else {
      props = siteEventProps(payload.props);
    }
    try {
      await db.prepare(
        'INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(siteEventId(), name, path, props, occurredAt, sid).run();
    } catch (error) {
      // A record created before the visit column existed still takes the event.
      console.error('Retrying site event without sid', error);
      await db.prepare(
        'INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(siteEventId(), name, path, props, occurredAt).run();
    }
    return siteEventJson({ok: true});
  } catch (error) {
    console.error('Unable to record site event', error);
    return siteEventJson({error: 'Event record unavailable'}, 503);
  }
}

async function readSiteSettings(request, env) {
  if (request.method !== 'GET') return new Response(null, {status: 405, headers: {'Allow': 'GET'}});
  const db = env.ACCOUNTS_DB || env.DB || Object.values(env).find(value => value && typeof value.prepare === 'function' && typeof value.batch === 'function');
  if (!db) return siteEventJson({error: 'Settings unavailable'}, 503);
  try {
    const row = await db.prepare('SELECT value FROM site_settings WHERE key = ?').bind('analyticsTags').first();
    return siteEventJson({analyticsTags: row ? JSON.parse(row.value) : {}});
  } catch (error) {
    console.error('Unable to read site settings', error);
    return siteEventJson({error: 'Settings unavailable'}, 503);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/audiobook-maker' || url.pathname === '/audiobook-maker/' || url.pathname === '/audiobook-maker.html') {
      return Response.redirect(new URL('/', url).toString(), 301);
    }
    if (url.pathname === '/api/_site/settings') return readSiteSettings(request, env);
    if (url.pathname === '/api/_site/events') return receiveSiteEvent(request, env);
    if (url.pathname === '/api/messages') return handleGuestMessageRequest(request, env);
    if (url.pathname === '/api/test/waffo/webhook') return receiveTestWebhook(request, env);
    if (url.pathname === '/api/waffo/webhook') return url.origin === env.AUTH_ORIGIN ? receiveLiveWebhook(request, env) : Response.json({error:'Webhook unavailable'}, {status:503});
    if (url.pathname.startsWith('/api/account/') || url.pathname.startsWith('/api/admin/') || url.pathname === '/api/test/waffo/checkout' || url.pathname === '/api/waffo/checkout' || url.pathname === '/api/waffo/studio-checkout') {
      if (url.origin !== env.AUTH_ORIGIN || !env.AUTH_SESSION_SECRET || !env.ACCOUNTS_DB) {
        return Response.json({error: 'Account service unavailable'}, {status: 503});
      }
      const account = await sessionAccount(request, env.AUTH_SESSION_SECRET);
      if (url.pathname === '/api/account/payment-config') {
        if (request.method !== 'GET') return Response.json({error:'Method not allowed'}, {status:405, headers:{'Cache-Control':'no-store'}});
        if (!account) return Response.json({error:'Sign in required'}, {status:401, headers:{'Cache-Control':'no-store'}});
        return Response.json(publicPaymentConfiguration(env, account), {headers:{'Cache-Control':'no-store'}});
      }
      if (url.pathname === '/api/account/entitlements') {
        if (request.method !== 'GET') return Response.json({error:'Method not allowed'}, {status:405, headers:{'Cache-Control':'no-store'}});
        if (!account) return Response.json({error:'Sign in required'}, {status:401, headers:{'Cache-Control':'no-store'}});
        await saveSignedInUser(env.ACCOUNTS_DB, account);
        return Response.json(await studioEntitlements(env, account), {headers:{'Cache-Control':'no-store'}});
      }
      if (url.pathname === '/api/account/studio-usage') {
        if (request.method !== 'POST') return Response.json({error:'Method not allowed'}, {status:405, headers:{'Allow':'POST','Cache-Control':'no-store'}});
        if (!account) return Response.json({error:'Sign in required'}, {status:401, headers:{'Cache-Control':'no-store'}});
        if (request.headers.get('Origin') !== url.origin) return Response.json({error:'Forbidden'}, {status:403, headers:{'Cache-Control':'no-store'}});
        await saveSignedInUser(env.ACCOUNTS_DB, account);
        let body = null;
        try { body = await request.json(); } catch {}
        return Response.json(await recordStudioUsage(env, account, body && body.orderId), {headers:{'Cache-Control':'no-store'}});
      }
      if (url.pathname === '/api/waffo/studio-checkout') {
        if (account) await saveSignedInUser(env.ACCOUNTS_DB, account);
        return createStudioCheckout(request, env, account);
      }
      if (url.pathname === '/api/test/waffo/checkout') {
        if (account) await saveSignedInUser(env.ACCOUNTS_DB, account);
        return createTestCheckout(request, env, account);
      }
      if (url.pathname === '/api/waffo/checkout') {
        if (account) await saveSignedInUser(env.ACCOUNTS_DB, account);
        return createLiveCheckout(request, env, account);
      }
      if (url.pathname === '/api/admin/messages') {
        return handleAdminMessagesRequest(request, env, account);
      }
      if (url.pathname === '/api/admin/failures') {
        return handleAdminFailuresRequest(request, env, account);
      }
      return handleAccountRequest(request, env, account);
    }
    const result = await auth.fetch(request, env);
    if (url.pathname === '/api/auth/callback' && env.ACCOUNTS_DB && env.AUTH_SESSION_SECRET) {
      const cookie = result.headers.get('Set-Cookie') || '';
      const session = cookie.match(/__Host-audiobook-session=([^;,]+)/);
      if (session) {
        const sessionRequest = new Request(url.origin, {headers: {Cookie: `__Host-audiobook-session=${session[1]}`}});
        const account = await sessionAccount(sessionRequest, env.AUTH_SESSION_SECRET);
        if (account) {
          try { await saveSignedInUser(env.ACCOUNTS_DB, account); }
          catch (error) { console.error('Unable to save authenticated account', error); }
        }
      }
    }
    return result;
  },
};

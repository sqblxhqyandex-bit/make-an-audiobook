import auth, {sessionAccount} from './auth.mjs';
import {handleAccountRequest, saveSignedInUser} from './accounts.mjs';
import {createTestCheckout, receiveTestWebhook, createLiveCheckout, receiveLiveWebhook, publicPaymentConfiguration} from './waffo.mjs';

const SITE_EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const SITE_EVENT_ID = /^evt_[a-f0-9]{16}$/;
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

// props is a JSON text of a few short scalars: no long text, no nested object.
function siteEventProps(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '{}';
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
  return text.length <= SITE_EVENT_PROPS_LIMIT ? text : '{}';
}

function siteEventPath(value) {
  return typeof value === 'string' && value.startsWith('/') ? value.slice(0, 512) : '/';
}

function siteEventTime(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value) ? value : new Date().toISOString();
}

const siteEventCalls = new Map();

// A burst of events from one visitor is dropped rather than stored in bulk.
function siteEventAllowed(request) {
  const key = request.headers.get('x-shipsite-qa-visit') || request.headers.get('CF-Connecting-IP') || 'anonymous';
  const now = Date.now();
  if (siteEventCalls.size > 5000) siteEventCalls.clear();
  const slot = siteEventCalls.get(key);
  if (!slot || now - slot.start > 60000) {
    siteEventCalls.set(key, {start: now, count: 1});
    return true;
  }
  slot.count += 1;
  return slot.count <= 300;
}

// One browser event in, one contract row out; never a 404 for this route.
async function receiveSiteEvent(request, env) {
  if (request.method !== 'POST') return siteEventJson({error: 'Method not allowed'}, 405);
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return siteEventJson({error: 'Forbidden'}, 403);
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > SITE_EVENT_BODY_LIMIT) return siteEventJson({error: 'Payload too large'}, 413);
  let body;
  try {
    body = await request.text();
  } catch {
    return siteEventJson({error: 'Invalid request'}, 400);
  }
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
  // The record lives in the D1 this Worker already binds, whatever its name.
  const db = env.DB || env.ACCOUNTS_DB;
  if (!db) return siteEventJson({error: 'Event record unavailable'}, 503);
  if (!siteEventAllowed(request)) return siteEventJson({error: 'Too many events'}, 429);
  const id = typeof payload.id === 'string' && SITE_EVENT_ID.test(payload.id) ? payload.id : siteEventId();
  const sid = typeof payload.sid === 'string' && SITE_EVENT_SID.test(payload.sid) ? payload.sid : null;
  const path = siteEventPath(payload.path);
  const props = siteEventProps(payload.props);
  const occurredAt = siteEventTime(payload.occurred_at);
  try {
    await db.prepare(
      'INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(id, name, path, props, occurredAt, sid).run();
  } catch {
    // A record whose table was made before the sid column still keeps the event.
    try {
      await db.prepare(
        'INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(id, name, path, props, occurredAt).run();
    } catch (error) {
      console.error('Unable to record site event', error);
      return siteEventJson({error: 'Event record unavailable'}, 503);
    }
  }
  if (Math.random() < 0.02) {
    try {
      await db.prepare('DELETE FROM shipsite_events WHERE occurred_at < ?').bind(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()).run();
    } catch (error) {
      console.error('Unable to prune site events', error);
    }
  }
  return siteEventJson({received: true, id}, 202);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/test/waffo/webhook') return receiveTestWebhook(request, env);
    if (url.pathname === '/api/_site/events') return receiveSiteEvent(request, env);
    if (url.pathname === '/api/waffo/webhook') return url.origin === env.AUTH_ORIGIN ? receiveLiveWebhook(request, env) : Response.json({error:'Webhook unavailable'}, {status:503});
    if (url.pathname.startsWith('/api/account/') || url.pathname.startsWith('/api/admin/') || url.pathname === '/api/test/waffo/checkout' || url.pathname === '/api/waffo/checkout') {
      if (url.origin !== env.AUTH_ORIGIN || !env.AUTH_SESSION_SECRET || !env.ACCOUNTS_DB) {
        return Response.json({error: 'Account service unavailable'}, {status: 503});
      }
      const account = await sessionAccount(request, env.AUTH_SESSION_SECRET);
      if (url.pathname === '/api/account/payment-config') {
        if (request.method !== 'GET') return Response.json({error:'Method not allowed'}, {status:405, headers:{'Cache-Control':'no-store'}});
        if (!account) return Response.json({error:'Sign in required'}, {status:401, headers:{'Cache-Control':'no-store'}});
        return Response.json(publicPaymentConfiguration(env, account), {headers:{'Cache-Control':'no-store'}});
      }
      if (url.pathname === '/api/test/waffo/checkout') {
        if (account) await saveSignedInUser(env.ACCOUNTS_DB, account);
        return createTestCheckout(request, env, account);
      }
      if (url.pathname === '/api/waffo/checkout') {
        if (account) await saveSignedInUser(env.ACCOUNTS_DB, account);
        return createLiveCheckout(request, env, account);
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

const GUEST_MESSAGE_CATEGORIES = new Set(['bug', 'suggestion', 'other']);
const GUEST_MESSAGE_CONTENT_MAX = 2000;
const GUEST_MESSAGE_CONTACT_MAX = 200;
const GUEST_MESSAGE_PAGE_PATH_MAX = 300;
const GUEST_MESSAGE_RATE_WINDOW_MS = 10 * 60 * 1000;
const GUEST_MESSAGE_RATE_LIMIT = 5;
const GUEST_MESSAGE_BODY_LIMIT = 16384;
const GUEST_MESSAGE_SEARCH_MAX = 120;
const GUEST_MESSAGE_PAGE_SIZE = 50;
const GUEST_MESSAGE_PAGE_SIZE_MAX = 100;
const guestMessageEncoder = new TextEncoder();

function guestMessageJson(value, status = 200) {
  return Response.json(value, {status, headers: {'Cache-Control': 'no-store'}});
}

function guestMessageHex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function guestMessageId() {
  return 'msg_' + guestMessageHex(crypto.getRandomValues(new Uint8Array(8)));
}

function guestMessageDb(env) {
  if (!env) return null;
  return env.ACCOUNTS_DB || env.DB || Object.values(env).find(value => value && typeof value.prepare === 'function' && typeof value.batch === 'function') || null;
}

async function guestMessageIpHash(request, env) {
  const direct = request.headers.get('CF-Connecting-IP');
  const forwarded = request.headers.get('X-Forwarded-For');
  const ip = (direct || (forwarded ? forwarded.split(',')[0] : '') || 'unknown').trim();
  const salt = (env && (env.MESSAGE_IP_SALT || env.AUTH_SESSION_SECRET)) || 'guest-messages';
  const digest = await crypto.subtle.digest('SHA-256', guestMessageEncoder.encode(`${salt}:${ip}`));
  return guestMessageHex(digest);
}

export async function handleGuestMessageRequest(request, env) {
  if (request.method !== 'POST') return guestMessageJson({error: 'Method not allowed'}, 405);
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return guestMessageJson({error: 'Forbidden'}, 403);
  const declared = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(declared) && declared > GUEST_MESSAGE_BODY_LIMIT) return guestMessageJson({error: 'Payload too large'}, 413);
  let raw;
  try { raw = await request.text(); } catch { return guestMessageJson({error: 'Invalid request'}, 400); }
  if (raw.length > GUEST_MESSAGE_BODY_LIMIT) return guestMessageJson({error: 'Payload too large'}, 413);
  let payload;
  try { payload = JSON.parse(raw); } catch { return guestMessageJson({error: 'Invalid request'}, 400); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return guestMessageJson({error: 'Invalid request'}, 400);
  const category = typeof payload.category === 'string' ? payload.category.trim() : '';
  if (!GUEST_MESSAGE_CATEGORIES.has(category)) return guestMessageJson({error: 'Invalid category'}, 400);
  const content = typeof payload.content === 'string' ? payload.content.trim() : '';
  if (!content) return guestMessageJson({error: 'Message content is required'}, 400);
  if (content.length > GUEST_MESSAGE_CONTENT_MAX) return guestMessageJson({error: 'Message content is too long'}, 400);
  let contact = null;
  if (payload.contact !== undefined && payload.contact !== null) {
    if (typeof payload.contact !== 'string') return guestMessageJson({error: 'Invalid contact'}, 400);
    const trimmed = payload.contact.trim();
    if (trimmed.length > GUEST_MESSAGE_CONTACT_MAX) return guestMessageJson({error: 'Contact is too long'}, 400);
    contact = trimmed || null;
  }
  let pagePath = '/';
  if (payload.page_path !== undefined && payload.page_path !== null) {
    if (typeof payload.page_path !== 'string') return guestMessageJson({error: 'Invalid page path'}, 400);
    const trimmed = payload.page_path.trim();
    if (trimmed.length > GUEST_MESSAGE_PAGE_PATH_MAX) return guestMessageJson({error: 'Page path is too long'}, 400);
    pagePath = trimmed || '/';
  }
  const db = guestMessageDb(env);
  if (!db || typeof db.prepare !== 'function') return guestMessageJson({error: 'Message storage is unavailable'}, 503);
  const ipHash = await guestMessageIpHash(request, env);
  const cutoff = new Date(Date.now() - GUEST_MESSAGE_RATE_WINDOW_MS).toISOString();
  try {
    const rate = await db.prepare(
      'SELECT COUNT(*) AS count FROM guest_messages WHERE ip_hash = ? AND created_at >= ?'
    ).bind(ipHash, cutoff).first();
    const recent = Number(rate && (rate.count ?? rate.total)) || 0;
    if (recent >= GUEST_MESSAGE_RATE_LIMIT) return guestMessageJson({error: 'Too many messages'}, 429);
    const id = guestMessageId();
    const createdAt = new Date().toISOString();
    await db.prepare(
      'INSERT INTO guest_messages (id, category, content, contact, page_path, created_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, category, content, contact, pagePath, createdAt, ipHash).run();
    return guestMessageJson({ok: true, id});
  } catch (error) {
    console.error('Unable to record guest message', error);
    return guestMessageJson({error: 'Message storage is unavailable'}, 503);
  }
}

export async function handleAdminMessagesRequest(request, env, account) {
  const headers = {'Cache-Control': 'no-store'};
  if (!account || typeof account.sub !== 'string') {
    return Response.json({error: 'Sign in required'}, {status: 401, headers});
  }
  if (!env || !env.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB) {
    return Response.json({error: 'Forbidden'}, {status: 403, headers});
  }
  if (request.method !== 'GET') {
    return Response.json({error: 'Method not allowed'}, {status: 405, headers: {...headers, Allow: 'GET'}});
  }
  const db = guestMessageDb(env);
  if (!db || typeof db.prepare !== 'function') {
    return Response.json({error: 'Message storage is unavailable'}, {status: 503, headers});
  }
  const url = new URL(request.url);
  const category = (url.searchParams.get('category') || '').trim();
  if (category && category !== 'all' && !GUEST_MESSAGE_CATEGORIES.has(category)) {
    return Response.json({error: 'Invalid category'}, {status: 400, headers});
  }
  const q = (url.searchParams.get('q') || '').trim();
  if (q.length > GUEST_MESSAGE_SEARCH_MAX) {
    return Response.json({error: 'Search is too long'}, {status: 400, headers});
  }
  const offsetRaw = url.searchParams.get('offset') || '0';
  if (!/^\d{1,7}$/.test(offsetRaw)) return Response.json({error: 'Invalid offset'}, {status: 400, headers});
  const offset = Number(offsetRaw);
  let limit = GUEST_MESSAGE_PAGE_SIZE;
  const limitRaw = url.searchParams.get('limit');
  if (limitRaw !== null && limitRaw !== '') {
    if (!/^\d{1,3}$/.test(limitRaw)) return Response.json({error: 'Invalid limit'}, {status: 400, headers});
    limit = Math.min(GUEST_MESSAGE_PAGE_SIZE_MAX, Math.max(1, Number(limitRaw)));
  }
  const filters = [];
  const values = [];
  if (category && category !== 'all') {
    filters.push('category = ?');
    values.push(category);
  }
  if (q) {
    filters.push(`(instr(lower(COALESCE(content, '')), lower(?)) > 0 OR instr(lower(COALESCE(contact, '')), lower(?)) > 0 OR instr(lower(COALESCE(page_path, '')), lower(?)) > 0)`);
    values.push(q, q, q);
  }
  const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
  try {
    const result = await db.prepare(
      `SELECT id, category, content, contact, page_path, created_at FROM guest_messages${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
    ).bind(...values, limit, offset).all();
    const messages = Array.isArray(result && result.results) ? result.results : [];
    return Response.json({messages}, {headers});
  } catch (error) {
    console.error('Unable to list guest messages', error);
    return Response.json({error: 'Message storage is unavailable'}, {status: 503, headers});
  }
}

export const GENERATION_FAILED_EVENT = 'generation_failed';
const FAILURE_CODE = /^[a-z][a-z0-9_]{0,39}$/;
const FAILURE_PAGE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%?#\/-]{0,511}$/;
const FAILURE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const FAILURE_DURATION_LIMIT = 7 * 24 * 60 * 60 * 1000;
const FAILURE_LIMIT = 100;

function failureCode(value) {
  return typeof value === 'string' && FAILURE_CODE.test(value) ? value : 'unknown';
}

function failurePage(value, fallback = '') {
  for (const candidate of [value, fallback]) {
    if (typeof candidate !== 'string') continue;
    const page = candidate.trim().slice(0, 512);
    if (FAILURE_PAGE.test(page)) return page;
  }
  return '/';
}

function failureDuration(value) {
  if (typeof value === 'string' && /^\d{1,12}$/.test(value)) value = Number(value);
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > FAILURE_DURATION_LIMIT) return null;
  return Math.round(value);
}

function failureTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value);
  if (typeof value === 'string' && FAILURE_TIMESTAMP.test(value)) return value;
  return null;
}

function readFailureProps(value) {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function normalizeGenerationFailedEvent(payload, fallbackPath = '') {
  const source = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const input = source.props && typeof source.props === 'object' && !Array.isArray(source.props) ? source.props : {};
  const pick = key => input[key] !== undefined ? input[key] : source[key];
  const page = failurePage(pick('page'), fallbackPath);
  const props = {
    reason: failureCode(pick('reason')),
    step: failureCode(pick('step')),
    page,
  };
  const engine = failureCode(pick('path'));
  if (engine !== 'unknown') props.path = engine;
  const format = failureCode(pick('format'));
  if (format !== 'unknown') props.format = format;
  const durationMs = failureDuration(pick('durationMs') ?? pick('duration_ms'));
  if (durationMs !== null) props.durationMs = durationMs;
  const timestamp = failureTimestamp(pick('timestamp'));
  if (timestamp !== null) props.timestamp = timestamp;
  return {path: page, props};
}

export async function listRecentFailures(env) {
  const db = env?.ACCOUNTS_DB || env?.DB;
  if (!db || typeof db.prepare !== 'function') throw new Error('Failure storage unavailable');
  const result = await db.prepare(
    `SELECT id, path, props, occurred_at FROM shipsite_events
     WHERE name = ? ORDER BY occurred_at DESC, id DESC LIMIT ${FAILURE_LIMIT}`
  ).bind(GENERATION_FAILED_EVENT).all();
  const rows = Array.isArray(result?.results) ? result.results : [];
  return rows.map(row => {
    const props = readFailureProps(row?.props);
    return {
      id: typeof row?.id === 'string' ? row.id : '',
      createdAt: typeof row?.occurred_at === 'string' ? row.occurred_at : '',
      page: failurePage(props.page, typeof row?.path === 'string' ? row.path : ''),
      path: failureCode(props.path),
      format: failureCode(props.format),
      reason: failureCode(props.reason),
      step: failureCode(props.step),
      durationMs: failureDuration(props.durationMs ?? props.duration_ms),
    };
  });
}

export async function handleAdminFailuresRequest(request, env, account) {
  const headers = {'Cache-Control': 'no-store'};
  if (!account || typeof account.sub !== 'string') {
    return Response.json({error: 'Sign in required'}, {status: 401, headers});
  }
  if (!env?.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB) {
    return Response.json({error: 'Forbidden'}, {status: 403, headers});
  }
  if (request.method !== 'GET') {
    return Response.json({error: 'Method not allowed'}, {status: 405, headers: {...headers, Allow: 'GET'}});
  }
  try {
    const failures = await listRecentFailures(env);
    return Response.json({failures}, {headers});
  } catch (error) {
    console.error('Unable to list generation failures', error);
    return Response.json({error: 'Failures unavailable'}, {status: 503, headers});
  }
}

const EVENT_LIMIT = 200;

// Read-only view of the newest site events, for an administrator only. It is
// served as text/plain so it can be inspected from any browser without a
// rendering step, and it exposes nothing a visitor typed: the table stores a
// fixed name, a page path and allow-listed props.
export async function handleAdminEventsRequest(request, env, account) {
  const headers = {'Cache-Control': 'no-store'};
  if (!account || typeof account.sub !== 'string') {
    return new Response('Sign in required', {status: 401, headers});
  }
  if (!env?.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB) {
    return new Response('Forbidden', {status: 403, headers});
  }
  if (request.method !== 'GET') {
    return new Response('Method not allowed', {status: 405, headers: {...headers, Allow: 'GET'}});
  }
  const db = env.ACCOUNTS_DB || env.DB;
  if (!db || typeof db.prepare !== 'function') {
    return new Response('Event record unavailable', {status: 503, headers});
  }
  const requested = Number(new URL(request.url).searchParams.get('limit'));
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(EVENT_LIMIT, Math.trunc(requested)) : 50;
  try {
    const result = await db.prepare(
      `SELECT name, path, props, occurred_at FROM shipsite_events ORDER BY occurred_at DESC, id DESC LIMIT ${limit}`
    ).all();
    const rows = Array.isArray(result?.results) ? result.results : [];
    const lines = rows.map(row =>
      [row?.occurred_at || '', row?.name || '', row?.path || '', row?.props || '']
        .map(cell => String(cell).replace(/\s+/g, ' ').slice(0, 300))
        .join('\t')
    );
    const header = 'occurred_at\tname\tpath\tprops';
    return new Response([header, ...lines].join('\n') + '\n', {
      headers: {...headers, 'Content-Type': 'text/plain; charset=utf-8'},
    });
  } catch (error) {
    console.error('Unable to list site events', error);
    return new Response('Event record unavailable', {status: 503, headers});
  }
}

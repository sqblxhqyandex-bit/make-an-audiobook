// This module is for integration into the authenticated Worker after independent QA.
// Pass an account only after verifying the existing signed session cookie.
function json(value, status = 200) {
  return Response.json(value, {status, headers: {'Cache-Control': 'no-store'}});
}

export async function handleAccountRequest(request, env, account) {
  const url = new URL(request.url);
  const route = url.pathname;
  if (!route.startsWith('/api/account/') && !route.startsWith('/api/admin/')) return null;
  if (!env.ACCOUNTS_DB) return json({error: 'Account storage is unavailable'}, 503);
  if (!account?.sub || typeof account.sub !== 'string') return json({error: 'Sign in required'}, 401);

  await saveSignedInUser(env.ACCOUNTS_DB, account);

  if (route === '/api/account/me' && request.method === 'GET') {
    const user = await env.ACCOUNTS_DB.prepare(
      'SELECT id, email, name, created_at, last_seen_at FROM users WHERE id = ?'
    ).bind(account.sub).first();
    return json({user: user || null});
  }

  if (route === '/api/account/orders' && request.method === 'GET') {
    const result = await env.ACCOUNTS_DB.prepare(
      'SELECT id, currency, amount_minor, refunded_minor, status, created_at, updated_at FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100'
    ).bind(account.sub).all();
    return json({orders: result.results});
  }

  // The owner must explicitly configure their verified Google subject in a Secret.
  if (route.startsWith('/api/admin/')) {
    if (!env.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB) {
      return json({error: 'Forbidden'}, 403);
    }
    if (!['GET', 'POST'].includes(request.method)) return json({error: 'Method not allowed'}, 405);
    let query = '';
    if (request.method === 'POST') {
      if (request.headers.get('Origin') !== url.origin) return json({error: 'Forbidden'}, 403);
      let body;
      try { body = await request.json(); } catch { return json({error: 'Invalid request'}, 400); }
      if (typeof body.q !== 'string') return json({error: 'Invalid search'}, 400);
      query = body.q.trim();
    }
    if (route === '/api/admin/order-detail') {
      if (request.method !== 'POST') return json({error: 'Method not allowed'}, 405);
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(query)) return json({error: 'Invalid order ID'}, 400);
      const order = await env.ACCOUNTS_DB.prepare(
        `SELECT o.id, o.user_id, u.name AS user_name, u.email AS user_email,
                o.provider, o.provider_order_id, o.currency, o.amount_minor, o.refunded_minor,
                o.status, o.created_at, o.updated_at
         FROM orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?`
      ).bind(query).first();
      if (!order) return json({error: 'Order not found'}, 404);
      const events = await env.ACCOUNTS_DB.prepare(
        'SELECT event_type, refunded_minor, received_at FROM payment_events WHERE order_id = ? ORDER BY received_at DESC, event_id DESC LIMIT 100'
      ).bind(query).all();
      return json({order, events: events.results});
    }
    const offset = url.searchParams.get('offset') || '0';
    if (!/^\d{1,7}$/.test(offset)) return json({error: 'Invalid offset'}, 400);
    if (query.length > 120) return json({error: 'Search is too long'}, 400);
    if (route === '/api/admin/users') {
      const result = await env.ACCOUNTS_DB.prepare(
        `SELECT id, email, name, created_at, last_seen_at FROM users
         WHERE (? = '' OR instr(lower(COALESCE(email, '')), lower(?)) > 0 OR instr(lower(COALESCE(name, '')), lower(?)) > 0 OR instr(id, ?) > 0)
         ORDER BY created_at DESC, id DESC LIMIT 100 OFFSET ?`
      ).bind(query, query, query, query, Number(offset)).all();
      return json({users: result.results});
    }
    if (route === '/api/admin/orders') {
      const result = await env.ACCOUNTS_DB.prepare(
        `SELECT id, user_id, provider, provider_order_id, currency, amount_minor, refunded_minor, status, created_at, updated_at FROM orders
         WHERE (? = '' OR instr(id, ?) > 0 OR instr(user_id, ?) > 0 OR instr(COALESCE(provider_order_id, ''), ?) > 0)
         ORDER BY created_at DESC, id DESC LIMIT 100 OFFSET ?`
      ).bind(query, query, query, query, Number(offset)).all();
      return json({orders: result.results});
    }
  }
  return json({error: 'Not found'}, 404);
}

export async function saveSignedInUser(db, account) {
  if (!db || !account?.sub) throw new Error('Verified account and database required');
  await db.prepare(
    `INSERT INTO users (id, email, name) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name,
     last_seen_at = CURRENT_TIMESTAMP`
  ).bind(account.sub, account.email || null, account.name || null).run();
}

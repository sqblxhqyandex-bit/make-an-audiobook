import { WaffoPancake, verifyWebhook } from '@waffo/pancake-ts';

const TEST_STORE = 'STO_4A5pkiGWRQxnH2FAZZ9Kv6';
const TEST_PRODUCT = 'PROD_1pVctsx7eRYnJFBNaCbYcE';

function response(data, status = 200) {
  return Response.json(data, {status, headers: {'Cache-Control': 'no-store'}});
}

// Payment steps for the site's own event table (shipsite_events): the browser
// cannot send checkout_started / purchase itself. The row id comes from the
// provider order or event id, so a retried webhook cannot record a second
// purchase. A failed insert is logged and never fails a payment.
async function recordSiteEvent(db, name, props, seed) {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
    const id = 'evt_' + Array.from(new Uint8Array(digest).slice(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
    await db.prepare(
      'INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(id, name, '/account', JSON.stringify(props), new Date().toISOString()).run();
  } catch (error) {
    console.error('Unable to record payment site event', error);
  }
}

function paymentConfig(env, mode) {
  if (mode === 'test' && env.WAFFO_ENV === 'test') return {mode, store: TEST_STORE, product: TEST_PRODUCT, provider: 'waffo-test'};
  if (mode === 'prod' && env.WAFFO_ENV === 'prod' && /^STO_[A-Za-z0-9]+$/.test(env.WAFFO_LIVE_STORE_ID || '')) {
    return {mode, store: env.WAFFO_LIVE_STORE_ID, product: env.WAFFO_LIVE_PRODUCT_ID, provider: 'waffo-prod'};
  }
  return null;
}

export function publicPaymentConfiguration(env, account) {
  const mode = env.WAFFO_ENV === 'prod' ? 'prod' : env.WAFFO_ENV === 'test' ? 'test' : 'disabled';
  const config = paymentConfig(env, mode);
  const enabled = Boolean(config && env.ACCOUNTS_DB && env.WAFFO_MERCHANT_ID && env.WAFFO_PRIVATE_KEY &&
    (mode === 'test' || (env.WAFFO_LIVE_CHECKOUT_ENABLED === 'true' && /^PROD_[A-Za-z0-9]+$/.test(config.product || '') && config.product !== TEST_PRODUCT &&
      (env.WAFFO_LIVE_CHECKOUT_OWNER_ONLY !== 'true' || (env.ADMIN_GOOGLE_SUB && account?.sub === env.ADMIN_GOOGLE_SUB)))));
  return {mode, checkoutEnabled: enabled};
}

export function createTestCheckout(request, env, account, clientOverride) { return createCheckout(request, env, account, 'test', clientOverride); }
export function createLiveCheckout(request, env, account, clientOverride) { return createCheckout(request, env, account, 'prod', clientOverride); }

async function createCheckout(request, env, account, mode, clientOverride) {
  if (request.method !== 'POST') return response({error: 'Method not allowed'}, 405);
  if (request.headers.get('Origin') !== new URL(request.url).origin) return response({error: 'Forbidden'}, 403);
  if (!account?.sub) return response({error: 'Sign in required'}, 401);
  const config = paymentConfig(env, mode);
  if (mode === 'prod' && env.WAFFO_LIVE_CHECKOUT_OWNER_ONLY === 'true' && (!env.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB)) return response({error:'Checkout is not configured'}, 503);
  if (!config || !env.ACCOUNTS_DB || !env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY || (mode === 'prod' && (env.WAFFO_LIVE_CHECKOUT_ENABLED !== 'true' || !/^PROD_[A-Za-z0-9]+$/.test(config.product || '') || config.product === TEST_PRODUCT))) {
    return response({error: 'Checkout is not configured'}, 503);
  }
  const orderId = crypto.randomUUID();
  const db = env.ACCOUNTS_DB;
  await db.prepare(
    `INSERT INTO orders (id, user_id, provider, currency, amount_minor, status)
     VALUES (?, ?, ?, 'USD', NULL, 'pending')`
  ).bind(orderId, account.sub, config.provider).run();
  try {
    const client = clientOverride || new WaffoPancake({merchantId: env.WAFFO_MERCHANT_ID, privateKey: env.WAFFO_PRIVATE_KEY});
    const result = await client.checkout.createSession({
      productId: config.product,
      currency: 'USD',
      orderMerchantExternalId: orderId,
      metadata: {localOrderId: orderId},
      successUrl: new URL('/account?payment=returned', request.url).href,
    });
    const checkoutUrl = new URL(result.checkoutUrl);
    const allowedHosts = new Set(['pancake.waffo.ai', 'checkout.waffo.ai']);
    if (checkoutUrl.protocol !== 'https:' || !allowedHosts.has(checkoutUrl.hostname) || checkoutUrl.username || checkoutUrl.password || checkoutUrl.port) {
      throw new Error('Unexpected checkout URL');
    }
    await db.prepare('UPDATE orders SET checkout_session_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(result.sessionId, orderId).run();
    await recordSiteEvent(db, 'checkout_started', {plan_id: config.product, offer_id: 'support-project', order_id: orderId, provider: config.provider}, `checkout_started:${config.provider}:${orderId}`);
    return response({checkoutUrl: checkoutUrl.href});
  } catch {
    await db.prepare("UPDATE orders SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'")
      .bind(orderId).run();
    return response({error: 'Unable to create checkout'}, 502);
  }
}

export function receiveTestWebhook(request, env, verifier = verifyWebhook) { return receiveWebhook(request, env, 'test', verifier); }
export function receiveLiveWebhook(request, env, verifier = verifyWebhook) { return receiveWebhook(request, env, 'prod', verifier); }

async function receiveWebhook(request, env, mode, verifier) {
  if (request.method !== 'POST') return response({error: 'Method not allowed'}, 405);
  const config = paymentConfig(env, mode);
  if (!config || !env.ACCOUNTS_DB) return response({error: 'Webhook unavailable'}, 503);
  const signature = request.headers.get('X-Waffo-Signature');
  if (!signature) return response({error: 'Missing signature'}, 401);
  const body = await request.text();
  if (body.length > 262144) return response({error: 'Payload too large'}, 413);
  let event;
  try { event = await verifier(body, signature, {environment: mode}); }
  catch { return response({error: 'Invalid signature'}, 401); }
  if (event.mode !== mode || event.storeId !== config.store || !event.eventType || !event.eventId) {
    return response({error: 'Invalid event scope'}, 403);
  }
  if (!['order.completed', 'refund.succeeded'].includes(event.eventType)) return response({received: true});
  const data = event.data || {};
  const orderId = data.orderMerchantExternalId || data.orderMetadata?.localOrderId;
  const isRefund = event.eventType === 'refund.succeeded';
  const amount = isRefund ? data.refundedAmount : data.chargedAmount;
  if (!orderId || !data.orderId || data.currency !== 'USD' || (amount != null && !/^\d{1,9}(\.\d{1,2})?$/.test(amount))) {
    return response({error: 'Incomplete payment data'}, 400);
  }
  const order = await env.ACCOUNTS_DB.prepare('SELECT id, provider_order_id FROM orders WHERE id = ? AND provider = ?').bind(orderId, config.provider).first();
  if (!order) return response({error: 'Order not found'}, 503);
  if (order.provider_order_id && order.provider_order_id !== data.orderId) return response({error: 'Order mismatch'}, 409);
  if (isRefund && (!order.provider_order_id || amount == null)) return response({error: 'Refund requires completed order and amount'}, 503);
  const [whole, fraction = ''] = (amount || '').split('.');
  const amountMinor = amount == null ? null : Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  const record = env.ACCOUNTS_DB.prepare(
    'INSERT OR IGNORE INTO payment_events (provider, event_type, event_id, order_id, refunded_minor) VALUES (?, ?, ?, ?, ?)'
  ).bind(config.provider, event.eventType, event.eventId, orderId, isRefund ? amountMinor : null);
  const update = isRefund
    ? env.ACCOUNTS_DB.prepare(
      `UPDATE orders SET refunded_minor = (SELECT COALESCE(SUM(refunded_minor), 0) FROM payment_events WHERE order_id = ? AND provider = '${config.provider}' AND event_type = 'refund.succeeded'),
       status = CASE WHEN amount_minor IS NOT NULL AND amount_minor > 0 AND
         (SELECT COALESCE(SUM(refunded_minor), 0) FROM payment_events WHERE order_id = ? AND provider = '${config.provider}' AND event_type = 'refund.succeeded') >= amount_minor
         THEN 'refunded' ELSE status END, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND provider = '${config.provider}' AND provider_order_id = ?
         AND EXISTS (SELECT 1 FROM payment_events WHERE provider = '${config.provider}' AND event_type = ? AND event_id = ? AND order_id = ?)`
    ).bind(orderId, orderId, orderId, data.orderId, event.eventType, event.eventId, orderId)
    : env.ACCOUNTS_DB.prepare(
      `UPDATE orders SET provider_order_id = ?, amount_minor = ?, status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND provider = '${config.provider}' AND status IN ('pending', 'failed') AND (provider_order_id IS NULL OR provider_order_id = ?) AND EXISTS (SELECT 1 FROM payment_events WHERE provider = '${config.provider}' AND event_type = ? AND event_id = ? AND order_id = ?)`
    ).bind(data.orderId, amountMinor, orderId, data.orderId, event.eventType, event.eventId, orderId);
  await env.ACCOUNTS_DB.batch([record, update]);
  const amountProps = amountMinor == null ? {} : {amount_minor: amountMinor};
  if (isRefund) await recordSiteEvent(env.ACCOUNTS_DB, 'refund', {order_id: orderId, provider: config.provider, ...amountProps}, `refund:${config.provider}:${event.eventId}`);
  else await recordSiteEvent(env.ACCOUNTS_DB, 'purchase', {order_id: orderId, provider: config.provider, ...amountProps}, `purchase:${config.provider}:${event.eventId}`);
  return response({received: true});
}

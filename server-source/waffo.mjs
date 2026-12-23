import { WaffoPancake, verifyWebhook } from '@waffo/pancake-ts';

const TEST_STORE = 'STO_4A5pkiGWRQxnH2FAZZ9Kv6';
const TEST_PRODUCT = 'PROD_1pVctsx7eRYnJFBNaCbYcE';
const STUDIO_PRICE = Object.freeze({currency: 'USD', amountMinor: 1999});
const STUDIO_PATH = '/production-studio';

function response(data, status = 200) {
  return Response.json(data, {status, headers: {'Cache-Control': 'no-store'}});
}

function validLiveProduct(value) {
  return /^PROD_[A-Za-z0-9]+$/.test(value || '') && value !== TEST_PRODUCT;
}

// Payment steps for the site's own event table (shipsite_events): the browser
// cannot send checkout_started / purchase itself. The row id comes from the
// provider order or event id, so a retried webhook cannot record a second
// purchase. A failed insert is logged and never fails a payment.
async function recordSiteEvent(db, name, props, seed, path = '/account') {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
    const id = 'evt_' + Array.from(new Uint8Array(digest).slice(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
    await db.prepare(
      'INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(id, name, path, JSON.stringify(props), new Date().toISOString()).run();
  } catch (error) {
    console.error('Unable to record payment site event', error);
  }
}

function paymentConfig(env, mode) {
  if (mode === 'test' && env.WAFFO_ENV === 'test') {
    return {mode, store: TEST_STORE, product: TEST_PRODUCT, studioProduct: null, provider: 'waffo-test'};
  }
  if (mode === 'prod' && env.WAFFO_ENV === 'prod' && /^STO_[A-Za-z0-9]+$/.test(env.WAFFO_LIVE_STORE_ID || '')) {
    const support = env.WAFFO_LIVE_PRODUCT_ID;
    const studio = env.WAFFO_LIVE_STUDIO_PRODUCT_ID;
    return {
      mode, store: env.WAFFO_LIVE_STORE_ID, product: support, provider: 'waffo-prod',
      studioProduct: validLiveProduct(studio) && studio !== support ? studio : null,
    };
  }
  return null;
}

function checkoutOpen(env, config, account, product) {
  if (!config || !env.ACCOUNTS_DB || !env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY) return false;
  if (config.mode === 'test') return true;
  return env.WAFFO_LIVE_CHECKOUT_ENABLED === 'true' && validLiveProduct(product) &&
    (env.WAFFO_LIVE_CHECKOUT_OWNER_ONLY !== 'true' || Boolean(env.ADMIN_GOOGLE_SUB && account?.sub === env.ADMIN_GOOGLE_SUB));
}

function studioCheckoutOpen(env, config, account) {
  return Boolean(config && config.mode === 'prod' && config.studioProduct && checkoutOpen(env, config, account, config.studioProduct));
}

export function publicPaymentConfiguration(env, account) {
  const mode = env.WAFFO_ENV === 'prod' ? 'prod' : env.WAFFO_ENV === 'test' ? 'test' : 'disabled';
  const config = paymentConfig(env, mode);
  return {mode, checkoutEnabled: checkoutOpen(env, config, account, config?.product)};
}

// Access state for the signed-in Production studio visitor. A completed order
// for the studio product unlocks the studio; a refunded order (status flips to
// 'refunded' once refunds cover the charge) locks it again. Voluntary support
// orders never unlock anything.
export async function studioEntitlements(env, account) {
  const mode = env.WAFFO_ENV === 'prod' ? 'prod' : env.WAFFO_ENV === 'test' ? 'test' : 'disabled';
  const config = paymentConfig(env, mode);
  const price = {currency: STUDIO_PRICE.currency, amountMinor: STUDIO_PRICE.amountMinor};
  if (!env.ACCOUNTS_DB || !account?.sub) return {unlocked: false, checkoutEnabled: false, price};
  if (config?.mode === 'prod' && config.studioProduct) {
    const order = await env.ACCOUNTS_DB.prepare(
      `SELECT id, created_at, updated_at FROM orders
       WHERE user_id = ? AND provider = 'waffo-prod' AND product_id = ? AND status = 'completed'
       ORDER BY created_at ASC LIMIT 1`
    ).bind(account.sub, config.studioProduct).first();
    if (order) return {unlocked: true, checkoutEnabled: false, price, orderId: order.id, purchasedAt: order.updated_at || order.created_at};
  }
  return {unlocked: false, checkoutEnabled: studioCheckoutOpen(env, config, account), price};
}

// Marks a paid studio order as used once its account starts a generation. The
// browser calls this through POST /api/account/studio-usage; only the owner of
// a completed studio order can record it. A missing row means the purchase has
// not generated an audiobook, which is the refund window's condition.
export async function recordStudioUsage(env, account, orderId) {
  const id = typeof orderId === 'string' ? orderId.trim() : '';
  if (!env.ACCOUNTS_DB || !account?.sub || !id || id.length > 120) return {recorded: false};
  const mode = env.WAFFO_ENV === 'prod' ? 'prod' : env.WAFFO_ENV === 'test' ? 'test' : 'disabled';
  const config = paymentConfig(env, mode);
  if (!config || config.mode !== 'prod' || !config.studioProduct) return {recorded: false};
  const order = await env.ACCOUNTS_DB.prepare(
    `SELECT id FROM orders
     WHERE id = ? AND user_id = ? AND provider = 'waffo-prod' AND product_id = ? AND status = 'completed'`
  ).bind(id, account.sub, config.studioProduct).first();
  if (!order) return {recorded: false};
  await env.ACCOUNTS_DB.prepare(
    `INSERT INTO studio_usage (order_id, user_id, first_used_at, last_used_at)
     VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     ON CONFLICT(order_id) DO UPDATE SET last_used_at = CURRENT_TIMESTAMP`
  ).bind(id, account.sub).run();
  return {recorded: true};
}

export function createTestCheckout(request, env, account, clientOverride) { return createCheckout(request, env, account, 'test', clientOverride, 'support'); }
export function createLiveCheckout(request, env, account, clientOverride) { return createCheckout(request, env, account, 'prod', clientOverride, 'support'); }
export function createStudioCheckout(request, env, account, clientOverride) { return createCheckout(request, env, account, 'prod', clientOverride, 'studio'); }

async function createCheckout(request, env, account, mode, clientOverride, kind) {
  if (request.method !== 'POST') return response({error: 'Method not allowed'}, 405);
  if (request.headers.get('Origin') !== new URL(request.url).origin) return response({error: 'Forbidden'}, 403);
  if (!account?.sub) return response({error: 'Sign in required'}, 401);
  const config = paymentConfig(env, mode);
  const studio = kind === 'studio';
  if (!config || !env.ACCOUNTS_DB || !env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY) {
    return response({error: 'Checkout is not configured'}, 503);
  }
  const product = studio ? config.studioProduct : config.product;
  const open = studio ? studioCheckoutOpen(env, config, account) : checkoutOpen(env, config, account, product);
  if (!open || !product) return response({error: 'Checkout is not configured'}, 503);
  const orderId = crypto.randomUUID();
  const db = env.ACCOUNTS_DB;
  await db.prepare(
    `INSERT INTO orders (id, user_id, provider, product_id, currency, amount_minor, status)
     VALUES (?, ?, ?, ?, 'USD', NULL, 'pending')`
  ).bind(orderId, account.sub, config.provider, product).run();
  try {
    const client = clientOverride || new WaffoPancake({merchantId: env.WAFFO_MERCHANT_ID, privateKey: env.WAFFO_PRIVATE_KEY});
    const result = await client.checkout.createSession({
      productId: product,
      currency: 'USD',
      orderMerchantExternalId: orderId,
      metadata: {localOrderId: orderId, offer: studio ? 'production-studio' : 'support-project'},
      successUrl: new URL(studio ? '/production-studio?payment=returned' : '/account?payment=returned', request.url).href,
    });
    const checkoutUrl = new URL(result.checkoutUrl);
    const allowedHosts = new Set(['pancake.waffo.ai', 'checkout.waffo.ai']);
    if (checkoutUrl.protocol !== 'https:' || !allowedHosts.has(checkoutUrl.hostname) || checkoutUrl.username || checkoutUrl.password || checkoutUrl.port) {
      throw new Error('Unexpected checkout URL');
    }
    await db.prepare('UPDATE orders SET checkout_session_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(result.sessionId, orderId).run();
    await recordSiteEvent(db, 'checkout_started', {
      plan_id: product, offer_id: studio ? 'production-studio' : 'support-project', order_id: orderId, provider: config.provider,
    }, `checkout_started:${config.provider}:${orderId}`, studio ? STUDIO_PATH : '/account');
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
  const order = await env.ACCOUNTS_DB.prepare('SELECT id, provider_order_id, product_id FROM orders WHERE id = ? AND provider = ?').bind(orderId, config.provider).first();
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
  const productProp = order.product_id ? {product_id: order.product_id} : {};
  const studio = order.product_id && order.product_id === config.studioProduct;
  const offerProp = {offer_id: studio ? 'production-studio' : 'support-project'};
  if (isRefund) await recordSiteEvent(env.ACCOUNTS_DB, 'refund', {order_id: orderId, provider: config.provider, ...amountProps, ...productProp, ...offerProp}, `refund:${config.provider}:${event.eventId}`, studio ? STUDIO_PATH : '/account');
  else await recordSiteEvent(env.ACCOUNTS_DB, 'purchase', {order_id: orderId, provider: config.provider, ...amountProps, ...productProp, ...offerProp}, `purchase:${config.provider}:${event.eventId}`, studio ? STUDIO_PATH : '/account');
  return response({received: true});
}

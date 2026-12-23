import assert from 'node:assert/strict';
import {generateKeyPairSync, createSign} from 'node:crypto';
import {verifyWebhook} from '@waffo/pancake-ts';
import {createTestCheckout, receiveTestWebhook, createLiveCheckout, receiveLiveWebhook, createStudioCheckout, publicPaymentConfiguration, studioEntitlements, recordStudioUsage} from './waffo.mjs';
import {handleAccountRequest} from './accounts.mjs';

const requests = [];
let studioOrder = null;
let insertedProduct = null;
const db = {
  prepare(sql) {
    return {bind(...values) {
      requests.push({sql, values});
      if (sql.includes('INSERT INTO orders')) insertedProduct = values[3];
      const first = sql.includes("status = 'completed'") ? async () => studioOrder : async () => ({id: values[0], provider_order_id: null, product_id: insertedProduct});
      return {run: async () => ({}), first, all: async () => ({results: []})};
    }};
  },
  async batch(statements) { assert.equal(statements.length, 2); },
};
const env = {ACCOUNTS_DB: db, WAFFO_ENV: 'test', WAFFO_MERCHANT_ID: 'test', WAFFO_PRIVATE_KEY: 'test', ADMIN_GOOGLE_SUB: 'owner'};
const customer = {sub: 'customer'};
const request = (url, init = {}) => new Request(`https://example.test${url}`, init);
const client = {checkout: {async createSession(options) {
  assert.equal(options.productId, 'PROD_1pVctsx7eRYnJFBNaCbYcE');
  assert.equal(options.orderMerchantExternalId, options.metadata.localOrderId);
  return {sessionId: 'session-1', checkoutUrl: 'https://checkout.waffo.ai/test/session'};
}}};
const forbidden = await createTestCheckout(request('/api/test/waffo/checkout', {method: 'POST', headers: {Origin: 'https://elsewhere.test'}}), env, customer, client);
assert.equal(forbidden.status, 403);
const checkout = await createTestCheckout(request('/api/test/waffo/checkout', {method: 'POST', headers: {Origin: 'https://example.test'}}), env, customer, client);
assert.equal(checkout.status, 200);
const pancakeClient = {checkout: {async createSession() {
  return {sessionId: 'session-2', checkoutUrl: 'https://pancake.waffo.ai/store/test/checkout/cs_test'};
}}};
assert.equal((await createTestCheckout(request('/api/test/waffo/checkout', {method: 'POST', headers: {Origin: 'https://example.test'}}), env, customer, pancakeClient)).status, 200);
const badClient = {checkout: {async createSession() {
  return {sessionId: 'session-3', checkoutUrl: 'https://pancake.waffo.ai.attacker.example/store/test'};
}}};
assert.equal((await createTestCheckout(request('/api/test/waffo/checkout', {method: 'POST', headers: {Origin: 'https://example.test'}}), env, customer, badClient)).status, 502);
const orderId = requests.find(item => item.sql.includes('INSERT INTO orders')).values[0];
assert.equal((await handleAccountRequest(request('/api/admin/users'), env, customer)).status, 403);
assert.equal((await handleAccountRequest(request('/api/admin/users'), env, {sub: 'owner'})).status, 200);
assert.equal((await handleAccountRequest(request('/api/account/orders'), env, null)).status, 401);

const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const publicPem = publicKey.export({type: 'spki', format: 'pem'});
const event = {mode: 'test', storeId: 'STO_4A5pkiGWRQxnH2FAZZ9Kv6', eventType: 'order.completed', eventId: 'PAY_test', data: {orderMerchantExternalId: orderId, orderId: 'ORD_test', currency: 'USD', chargedAmount: '3.00'}};
const body = JSON.stringify(event);
const timestamp = Date.now().toString();
const signature = createSign('RSA-SHA256').update(`${timestamp}.${body}`).sign(privateKey, 'base64');
const verifier = (payload, header) => verifyWebhook(payload, header, {publicKey: publicPem});
const webhook = (payload, sig = signature) => request('/api/test/waffo/webhook', {method: 'POST', headers: {'X-Waffo-Signature': `t=${timestamp},v1=${sig}`}, body: payload});
assert.equal((await receiveTestWebhook(webhook(body), env, verifier)).status, 200);
assert.equal((await receiveTestWebhook(webhook(body + ' '), env, verifier)).status, 401);
const altered = JSON.stringify({...event, mode: 'prod'});
const alteredSignature = createSign('RSA-SHA256').update(`${timestamp}.${altered}`).sign(privateKey, 'base64');
assert.equal((await receiveTestWebhook(webhook(altered, alteredSignature), env, verifier)).status, 403);
assert.equal((await receiveTestWebhook(webhook(body), {...env, WAFFO_ENV: 'prod'}, verifier)).status, 503);
const badStore = JSON.stringify({...event, storeId: 'STO_wrong'});
const badStoreSignature = createSign('RSA-SHA256').update(`${timestamp}.${badStore}`).sign(privateKey, 'base64');
assert.equal((await receiveTestWebhook(webhook(badStore, badStoreSignature), env, verifier)).status, 403);
const stale = (Date.now() - 46 * 60 * 1000).toString();
const staleSignature = createSign('RSA-SHA256').update(`${stale}.${body}`).sign(privateKey, 'base64');
const expired = request('/api/test/waffo/webhook', {method: 'POST', headers: {'X-Waffo-Signature': `t=${stale},v1=${staleSignature}`}, body});
assert.equal((await receiveTestWebhook(expired, env, verifier)).status, 401);
const retryTime = (Date.now() - 35 * 60 * 1000).toString();
const retrySignature = createSign('RSA-SHA256').update(`${retryTime}.${body}`).sign(privateKey, 'base64');
const retry = request('/api/test/waffo/webhook', {method: 'POST', headers: {'X-Waffo-Signature': `t=${retryTime},v1=${retrySignature}`}, body});
assert.equal((await receiveTestWebhook(retry, env, verifier)).status, 200);
const liveEnv = {...env, WAFFO_ENV:'prod', WAFFO_LIVE_STORE_ID:'STO_LiveExample', WAFFO_LIVE_PRODUCT_ID:'PROD_LiveExample'};
assert.deepEqual(publicPaymentConfiguration(liveEnv), {mode:'prod',checkoutEnabled:false});
assert.equal(publicPaymentConfiguration({...liveEnv, WAFFO_LIVE_CHECKOUT_ENABLED:'true'}).checkoutEnabled,true);
const ownerOnly = {...liveEnv, WAFFO_LIVE_CHECKOUT_ENABLED:'true',WAFFO_LIVE_CHECKOUT_OWNER_ONLY:'true'};
assert.equal(publicPaymentConfiguration(ownerOnly,customer).checkoutEnabled,false);
assert.equal(publicPaymentConfiguration(ownerOnly,{sub:'owner'}).checkoutEnabled,true);
assert.equal(publicPaymentConfiguration({...liveEnv, WAFFO_LIVE_CHECKOUT_ENABLED:'true',WAFFO_LIVE_PRODUCT_ID:'PROD_1pVctsx7eRYnJFBNaCbYcE'}).checkoutEnabled,false);
assert.deepEqual(publicPaymentConfiguration({}), {mode:'disabled',checkoutEnabled:false});
const liveRequest = request('/api/waffo/checkout', {method:'POST', headers:{Origin:'https://example.test'}});
const liveClient = {checkout:{async createSession(options) {
  assert.equal(options.productId, liveEnv.WAFFO_LIVE_PRODUCT_ID);
  return {sessionId:'prod-session', checkoutUrl:'https://checkout.waffo.ai/prod/session'};
}}};
assert.equal((await createLiveCheckout(liveRequest,ownerOnly,customer,liveClient)).status,503);
assert.equal((await createLiveCheckout(liveRequest, liveEnv, customer, liveClient)).status, 503);
assert.equal((await createLiveCheckout(liveRequest, {...liveEnv,WAFFO_LIVE_CHECKOUT_ENABLED:'true',WAFFO_LIVE_PRODUCT_ID:'PROD_1pVctsx7eRYnJFBNaCbYcE'}, customer, liveClient)).status, 503);
assert.equal((await createLiveCheckout(liveRequest, {...liveEnv,WAFFO_LIVE_CHECKOUT_ENABLED:'true'}, customer, liveClient)).status, 200);
assert.equal(requests.findLast(item => item.sql.includes('INSERT INTO orders')).values[2], 'waffo-prod');
const prodEvent = {...event, mode:'prod', storeId:liveEnv.WAFFO_LIVE_STORE_ID};
const prodBody = JSON.stringify(prodEvent);
const prodSig = createSign('RSA-SHA256').update(`${timestamp}.${prodBody}`).sign(privateKey,'base64');
let verifiedEnvironment;
const prodVerifier = (payload, header, options) => { verifiedEnvironment = options.environment; return verifyWebhook(payload, header, {publicKey:publicPem}); };
assert.equal((await receiveLiveWebhook(webhook(prodBody, prodSig), liveEnv, prodVerifier)).status, 200);
assert.equal(verifiedEnvironment, 'prod');
assert.equal(requests.findLast(item => item.sql.includes('INSERT OR IGNORE INTO payment_events')).values[0], 'waffo-prod');
assert.equal((await receiveLiveWebhook(webhook(body), liveEnv, prodVerifier)).status, 403);
assert.equal((await receiveLiveWebhook(webhook(prodBody,prodSig), env, prodVerifier)).status, 503);
assert.equal((await receiveTestWebhook(webhook(prodBody,prodSig), env, verifier)).status, 403);
assert.equal((await receiveTestWebhook(webhook(body), liveEnv, verifier)).status, 503);
assert.equal(requests.find(item => item.sql.includes('INSERT INTO orders')).values[3], 'PROD_1pVctsx7eRYnJFBNaCbYcE');
assert.equal(requests.findLast(item => item.sql.includes('INSERT INTO orders')).values[3], liveEnv.WAFFO_LIVE_PRODUCT_ID);

// Production studio: a separate live one-time product, its own checkout and a
// per-product entitlement. A support order or a test-mode order never unlocks.
const studioEnv = {...liveEnv, WAFFO_LIVE_CHECKOUT_ENABLED:'true', WAFFO_LIVE_STUDIO_PRODUCT_ID:'PROD_StudioExample'};
let studioOptions;
const studioClient = {checkout:{async createSession(options) {
  studioOptions = options;
  return {sessionId:'studio-session', checkoutUrl:'https://checkout.waffo.ai/prod/studio'};
}}};
const studioRequest = request('/api/waffo/studio-checkout', {method:'POST', headers:{Origin:'https://example.test'}});
assert.equal((await createStudioCheckout(studioRequest, liveEnv, customer, studioClient)).status, 503);
assert.equal((await createStudioCheckout(studioRequest, {...studioEnv, WAFFO_LIVE_CHECKOUT_ENABLED:'false'}, customer, studioClient)).status, 503);
assert.equal((await createStudioCheckout(studioRequest, {...studioEnv, WAFFO_LIVE_STUDIO_PRODUCT_ID:'PROD_1pVctsx7eRYnJFBNaCbYcE'}, customer, studioClient)).status, 503);
assert.equal((await createStudioCheckout(studioRequest, {...studioEnv, WAFFO_LIVE_STUDIO_PRODUCT_ID:liveEnv.WAFFO_LIVE_PRODUCT_ID}, customer, studioClient)).status, 503);
assert.equal((await createStudioCheckout(studioRequest, {...studioEnv, WAFFO_LIVE_CHECKOUT_OWNER_ONLY:'true'}, customer, studioClient)).status, 503);
assert.equal((await createStudioCheckout(studioRequest, studioEnv, customer, studioClient)).status, 200);
assert.equal(studioOptions.productId, 'PROD_StudioExample');
assert.equal(studioOptions.successUrl, 'https://example.test/production-studio?payment=returned');
assert.equal(studioOptions.metadata.offer, 'production-studio');
const studioOrderInsert = requests.findLast(item => item.sql.includes('INSERT INTO orders'));
assert.equal(studioOrderInsert.values[2], 'waffo-prod');
assert.equal(studioOrderInsert.values[3], 'PROD_StudioExample');
const studioStart = requests.findLast(item => item.sql.includes('INSERT OR IGNORE INTO shipsite_events'));
assert.equal(studioStart.values[1], 'checkout_started');
assert.equal(studioStart.values[2], '/production-studio');
assert.equal(JSON.parse(studioStart.values[3]).offer_id, 'production-studio');
assert.equal(JSON.parse(studioStart.values[3]).plan_id, 'PROD_StudioExample');

assert.deepEqual(await studioEntitlements({...studioEnv, ACCOUNTS_DB: undefined}, customer), {unlocked:false, checkoutEnabled:false, price:{currency:'USD', amountMinor:1999}});
assert.deepEqual(await studioEntitlements(liveEnv, customer), {unlocked:false, checkoutEnabled:false, price:{currency:'USD', amountMinor:1999}});
assert.deepEqual(await studioEntitlements(studioEnv, customer), {unlocked:false, checkoutEnabled:true, price:{currency:'USD', amountMinor:1999}});
assert.equal((await studioEntitlements({...studioEnv, WAFFO_LIVE_CHECKOUT_OWNER_ONLY:'true'}, customer)).checkoutEnabled, false);
assert.equal((await studioEntitlements({...studioEnv, WAFFO_LIVE_CHECKOUT_OWNER_ONLY:'true'}, {sub:'owner'})).checkoutEnabled, true);
studioOrder = {id:'order-studio', created_at:'2026-12-23 10:00:00', updated_at:'2026-12-23 10:00:05'};
const unlocked = await studioEntitlements(studioEnv, customer);
assert.equal(unlocked.unlocked, true);
assert.equal(unlocked.orderId, 'order-studio');
assert.equal(unlocked.checkoutEnabled, false);
const entitlementQuery = requests.findLast(item => item.sql.includes('product_id = ?') && item.sql.includes("status = 'completed'"));
assert.equal(entitlementQuery.values[0], 'customer');
assert.equal(entitlementQuery.values[1], 'PROD_StudioExample');

// The studio webhook path: a studio order completion carries its product into
// the purchase event, while the same flow still works for the support product.
const studioEvent = {...prodEvent, data:{...prodEvent.data, orderMerchantExternalId: studioOrderInsert.values[0], orderId:'ORD_studio'}};
const studioBody = JSON.stringify(studioEvent);
const studioSig = createSign('RSA-SHA256').update(`${timestamp}.${studioBody}`).sign(privateKey,'base64');
assert.equal((await receiveLiveWebhook(webhook(studioBody, studioSig), studioEnv, prodVerifier)).status, 200);
const studioPurchase = requests.findLast(item => item.sql.includes('INSERT OR IGNORE INTO shipsite_events') && item.values[1] === 'purchase');
assert.equal(JSON.parse(studioPurchase.values[3]).product_id, 'PROD_StudioExample');
assert.equal(studioPurchase.values[2], '/production-studio');
assert.equal(JSON.parse(studioPurchase.values[3]).offer_id, 'production-studio');

// A completed studio generation marks the order as used, tied to its owner.
studioOrder = {id:'order-studio', created_at:'2026-12-23 10:00:00', updated_at:'2026-12-23 10:00:05'};
assert.deepEqual(await recordStudioUsage(studioEnv, customer, 'order-studio'), {recorded: true});
const usageInsert = requests.findLast(item => item.sql.includes('INSERT INTO studio_usage'));
assert.equal(usageInsert.values[0], 'order-studio');
assert.equal(usageInsert.values[1], 'customer');
const usageOrderCheck = requests.findLast(item => item.sql.includes('FROM orders') && item.sql.includes('AND user_id = ?'));
assert.deepEqual(usageOrderCheck.values, ['order-studio', 'customer', 'PROD_StudioExample']);
assert.deepEqual(await recordStudioUsage(studioEnv, customer, ''), {recorded: false});
assert.deepEqual(await recordStudioUsage(studioEnv, customer, null), {recorded: false});
assert.deepEqual(await recordStudioUsage({...studioEnv, ACCOUNTS_DB: undefined}, customer, 'order-studio'), {recorded: false});
assert.deepEqual(await recordStudioUsage(liveEnv, customer, 'order-studio'), {recorded: false});
assert.deepEqual(await recordStudioUsage({...studioEnv, WAFFO_LIVE_STUDIO_PRODUCT_ID: undefined}, customer, 'order-studio'), {recorded: false});
studioOrder = null;
assert.deepEqual(await recordStudioUsage(studioEnv, customer, 'order-unknown'), {recorded: false});
console.log('PASS account access, studio checkout/entitlements, RSA signature and event scope');

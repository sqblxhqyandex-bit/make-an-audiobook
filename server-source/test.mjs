import assert from 'node:assert/strict';
import {generateKeyPairSync, createSign} from 'node:crypto';
import {verifyWebhook} from '@waffo/pancake-ts';
import {createTestCheckout, receiveTestWebhook, createLiveCheckout, receiveLiveWebhook, publicPaymentConfiguration} from './waffo.mjs';
import {handleAccountRequest} from './accounts.mjs';

const requests = [];
const db = {
  prepare(sql) {
    return {bind(...values) {
      requests.push({sql, values});
      return {run: async () => ({}), first: async () => ({id: values[0]}), all: async () => ({results: []})};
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
console.log('PASS account access, checkout isolation, RSA signature and event scope');

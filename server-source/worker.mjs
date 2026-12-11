import auth, {sessionAccount} from './auth.mjs';
import {handleAccountRequest, saveSignedInUser} from './accounts.mjs';
import {createTestCheckout, receiveTestWebhook, createLiveCheckout, receiveLiveWebhook, publicPaymentConfiguration} from './waffo.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/test/waffo/webhook') return receiveTestWebhook(request, env);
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

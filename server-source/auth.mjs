const transaction = '__Host-audiobook-oauth';
const session = '__Host-audiobook-session';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const sessionLifetime = 86400;

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function random() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(value) {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function cookie(request, name) {
  return request.headers.get('Cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='))?.slice(name.length + 1) || '';
}

function setCookie(headers, name, value, age) {
  headers.append('Set-Cookie', `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`);
}

function redirect(headers, location) {
  headers.set('Location', location);
  return new Response(null, {status: 303, headers});
}

async function sessionKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);
}

export async function sessionAccount(request, secret) {
  const [payload, signature, extra] = cookie(request, session).split('.');
  const [expires, encoded, ...unexpected] = (payload || '').split(':');
  if (extra !== undefined || !/^\d{10}$/.test(expires) || !/^[\w-]{1,1024}$/.test(encoded || '') ||
      unexpected.length || !/^[a-f0-9]{64}$/.test(signature || '')) return null;
  if (Number(expires) <= Math.floor(Date.now() / 1000)) return null;
  const bytes = Uint8Array.from(signature.match(/../g), pair => Number.parseInt(pair, 16));
  if (!await crypto.subtle.verify('HMAC', await sessionKey(secret), bytes, encoder.encode(payload))) return null;
  try {
    return JSON.parse(decoder.decode(fromBase64url(encoded)));
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/auth/')) return env.ASSETS.fetch(request);
    const headers = new Headers({'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'});
    const callback = new URL('/api/auth/callback', url.origin).href;
    const configured = url.origin === env.AUTH_ORIGIN && url.protocol === 'https:' &&
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.AUTH_SESSION_SECRET?.length >= 32;
    const route = url.pathname.slice('/api/auth/'.length);
    if (!['google', 'callback', 'me', 'logout'].includes(route)) return new Response(null, {status: 404, headers});
    if (request.method !== (route === 'logout' ? 'POST' : 'GET')) return new Response(null, {status: 405, headers});
    if (route === 'me') {
      const account = configured ? await sessionAccount(request, env.AUTH_SESSION_SECRET) : null;
      headers.set('Content-Type', 'application/json');
      return new Response(JSON.stringify({
        enabled: Boolean(configured),
        signedIn: Boolean(account),
        account,
      }), {headers});
    }
    if (!configured) return new Response('Sign-in is unavailable.', {status: 503, headers});
    if (route === 'logout') {
      if (request.headers.get('Origin') !== url.origin) return new Response(null, {status: 403, headers});
      setCookie(headers, session, '', 0);
      return redirect(headers, '/');
    }
    if (route === 'google') {
      const state = random();
      const verifier = random();
      const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
      const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const next = url.searchParams.get('next');
      const destination = next === 'account' ? '.account' : next === 'studio' ? '.studio' : next === 'pricing' ? '.pricing' : '';
      setCookie(headers, transaction, `${state}.${verifier}${destination}`, 600);
      const query = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID, redirect_uri: callback, response_type: 'code',
        scope: 'openid profile email', state, code_challenge: challenge, code_challenge_method: 'S256',
      });
      return redirect(headers, `https://accounts.google.com/o/oauth2/v2/auth?${query}`);
    }
    const [state, verifier, destination] = cookie(request, transaction).split('.');
    setCookie(headers, transaction, '', 0);
    const code = url.searchParams.get('code');
    if (!code || !/^[a-f0-9]{64}$/.test(state) || !/^[a-f0-9]{64}$/.test(verifier) ||
        url.searchParams.get('state') !== state) return redirect(headers, '/?signin=failed');
    try {
      const token = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
          code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: callback, grant_type: 'authorization_code', code_verifier: verifier,
        }),
      });
      if (!token.ok) return redirect(headers, '/?signin=failed');
      const {access_token: accessToken} = await token.json();
      if (typeof accessToken !== 'string' || !accessToken) return redirect(headers, '/?signin=failed');
      const profile = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: {Authorization: `Bearer ${accessToken}`},
      });
      if (!profile.ok) return redirect(headers, '/?signin=failed');
      const {sub, name, email, picture} = await profile.json();
      if (typeof sub !== 'string' || !/^[\w-]{1,255}$/.test(sub)) return redirect(headers, '/?signin=failed');
      const account = {sub};
      if (typeof name === 'string') account.name = name.slice(0, 120);
      if (typeof email === 'string') account.email = email.slice(0, 254);
      if (typeof picture === 'string' && picture.startsWith('https://')) account.picture = picture.slice(0, 1024);
      const encodedAccount = base64url(encoder.encode(JSON.stringify(account)));
      const payload = `${Math.floor(Date.now() / 1000) + sessionLifetime}:${encodedAccount}`;
      const signature = hex(await crypto.subtle.sign('HMAC', await sessionKey(env.AUTH_SESSION_SECRET), encoder.encode(payload)));
      setCookie(headers, session, `${payload}.${signature}`, sessionLifetime);
      return redirect(headers, destination === 'account' ? '/account#support-project' : destination === 'studio' ? '/production-studio' : destination === 'pricing' ? '/pricing#studio-plan' : '/');
    } catch {
      return redirect(headers, '/?signin=failed');
    }
  },
};

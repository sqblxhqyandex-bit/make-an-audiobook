// auth.mjs
var transaction = "__Host-audiobook-oauth";
var session = "__Host-audiobook-session";
var encoder = new TextEncoder();
var decoder = new TextDecoder();
function pemBytes(pem) {
  const binary = atob(pem.replace(/-----(BEGIN|END) (RSA )?(PRIVATE|PUBLIC) KEY-----/g, "").replace(/\s+/g, ""));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
function bytesBase64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
var sessionLifetime = 86400;
function hex(bytes) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function random() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}
function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64url(value) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
function cookie(request, name) {
  return request.headers.get("Cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="))?.slice(name.length + 1) || "";
}
function setCookie(headers, name, value, age) {
  headers.append("Set-Cookie", `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`);
}
function redirect(headers, location) {
  headers.set("Location", location);
  return new Response(null, { status: 303, headers });
}
async function sessionKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function sessionAccount(request, secret) {
  const [payload, signature, extra] = cookie(request, session).split(".");
  const [expires, encoded, ...unexpected] = (payload || "").split(":");
  if (extra !== void 0 || !/^\d{10}$/.test(expires) || !/^[\w-]{1,1024}$/.test(encoded || "") || unexpected.length || !/^[a-f0-9]{64}$/.test(signature || "")) return null;
  if (Number(expires) <= Math.floor(Date.now() / 1e3)) return null;
  const bytes = Uint8Array.from(signature.match(/../g), (pair) => Number.parseInt(pair, 16));
  if (!await crypto.subtle.verify("HMAC", await sessionKey(secret), bytes, encoder.encode(payload))) return null;
  try {
    return JSON.parse(decoder.decode(fromBase64url(encoded)));
  } catch {
    return null;
  }
}
var auth_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/auth/")) return env.ASSETS.fetch(request);
    const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    const callback = new URL("/api/auth/callback", url.origin).href;
    const configured = url.origin === env.AUTH_ORIGIN && url.protocol === "https:" && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.AUTH_SESSION_SECRET?.length >= 32;
    const route = url.pathname.slice("/api/auth/".length);
    if (!["google", "callback", "me", "logout"].includes(route)) return new Response(null, { status: 404, headers });
    if (request.method !== (route === "logout" ? "POST" : "GET")) return new Response(null, { status: 405, headers });
    if (route === "me") {
      const account = configured ? await sessionAccount(request, env.AUTH_SESSION_SECRET) : null;
      headers.set("Content-Type", "application/json");
      return new Response(JSON.stringify({
        enabled: Boolean(configured),
        signedIn: Boolean(account),
        account
      }), { headers });
    }
    if (!configured) return new Response("Sign-in is unavailable.", { status: 503, headers });
    if (route === "logout") {
      if (request.headers.get("Origin") !== url.origin) return new Response(null, { status: 403, headers });
      setCookie(headers, session, "", 0);
      return redirect(headers, "/");
    }
    if (route === "google") {
      const state2 = random();
      const verifier2 = random();
      const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier2));
      const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const destination2 = url.searchParams.get("next") === "account" ? ".account" : "";
      setCookie(headers, transaction, `${state2}.${verifier2}${destination2}`, 600);
      const query = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: callback,
        response_type: "code",
        scope: "openid profile email",
        state: state2,
        code_challenge: challenge,
        code_challenge_method: "S256"
      });
      return redirect(headers, `https://accounts.google.com/o/oauth2/v2/auth?${query}`);
    }
    const [state, verifier, destination] = cookie(request, transaction).split(".");
    setCookie(headers, transaction, "", 0);
    const code = url.searchParams.get("code");
    if (!code || !/^[a-f0-9]{64}$/.test(state) || !/^[a-f0-9]{64}$/.test(verifier) || url.searchParams.get("state") !== state) return redirect(headers, "/?signin=failed");
    try {
      const token = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: callback,
          grant_type: "authorization_code",
          code_verifier: verifier
        })
      });
      if (!token.ok) return redirect(headers, "/?signin=failed");
      const { access_token: accessToken } = await token.json();
      if (typeof accessToken !== "string" || !accessToken) return redirect(headers, "/?signin=failed");
      const profile = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!profile.ok) return redirect(headers, "/?signin=failed");
      const { sub, name, email, picture } = await profile.json();
      if (typeof sub !== "string" || !/^[\w-]{1,255}$/.test(sub)) return redirect(headers, "/?signin=failed");
      const account = { sub };
      if (typeof name === "string") account.name = name.slice(0, 120);
      if (typeof email === "string") account.email = email.slice(0, 254);
      if (typeof picture === "string" && picture.startsWith("https://")) account.picture = picture.slice(0, 1024);
      const encodedAccount = base64url(encoder.encode(JSON.stringify(account)));
      const payload = `${Math.floor(Date.now() / 1e3) + sessionLifetime}:${encodedAccount}`;
      const signature = hex(await crypto.subtle.sign("HMAC", await sessionKey(env.AUTH_SESSION_SECRET), encoder.encode(payload)));
      setCookie(headers, session, `${payload}.${signature}`, sessionLifetime);
      return redirect(headers, destination === "account" ? "/account#support-project" : "/");
    } catch {
      return redirect(headers, "/?signin=failed");
    }
  }
};

// accounts.mjs
function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}
async function handleAccountRequest(request, env, account) {
  const url = new URL(request.url);
  const route = url.pathname;
  if (!route.startsWith("/api/account/") && !route.startsWith("/api/admin/")) return null;
  if (!env.ACCOUNTS_DB) return json({ error: "Account storage is unavailable" }, 503);
  if (!account?.sub || typeof account.sub !== "string") return json({ error: "Sign in required" }, 401);
  await saveSignedInUser(env.ACCOUNTS_DB, account);
  if (route === "/api/account/me" && request.method === "GET") {
    const user = await env.ACCOUNTS_DB.prepare(
      "SELECT id, email, name, created_at, last_seen_at FROM users WHERE id = ?"
    ).bind(account.sub).first();
    return json({ user: user || null });
  }
  if (route === "/api/account/orders" && request.method === "GET") {
    const result = await env.ACCOUNTS_DB.prepare(
      "SELECT id, currency, amount_minor, refunded_minor, status, created_at, updated_at FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100"
    ).bind(account.sub).all();
    return json({ orders: result.results });
  }
  if (route.startsWith("/api/admin/")) {
    if (!env.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB) {
      return json({ error: "Forbidden" }, 403);
    }
    if (!["GET", "POST"].includes(request.method)) return json({ error: "Method not allowed" }, 405);
    let query = "";
    if (request.method === "POST") {
      if (request.headers.get("Origin") !== url.origin) return json({ error: "Forbidden" }, 403);
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "Invalid request" }, 400);
      }
      if (typeof body.q !== "string") return json({ error: "Invalid search" }, 400);
      query = body.q.trim();
    }
    if (route === "/api/admin/order-detail") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(query)) return json({ error: "Invalid order ID" }, 400);
      const order = await env.ACCOUNTS_DB.prepare(
        `SELECT o.id, o.user_id, u.name AS user_name, u.email AS user_email,
                o.provider, o.provider_order_id, o.currency, o.amount_minor, o.refunded_minor,
                o.status, o.created_at, o.updated_at
         FROM orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?`
      ).bind(query).first();
      if (!order) return json({ error: "Order not found" }, 404);
      const events = await env.ACCOUNTS_DB.prepare(
        "SELECT event_type, refunded_minor, received_at FROM payment_events WHERE order_id = ? ORDER BY received_at DESC, event_id DESC LIMIT 100"
      ).bind(query).all();
      return json({ order, events: events.results });
    }
    const offset = url.searchParams.get("offset") || "0";
    if (!/^\d{1,7}$/.test(offset)) return json({ error: "Invalid offset" }, 400);
    if (query.length > 120) return json({ error: "Search is too long" }, 400);
    if (route === "/api/admin/users") {
      const result = await env.ACCOUNTS_DB.prepare(
        `SELECT id, email, name, created_at, last_seen_at FROM users
         WHERE (? = '' OR instr(lower(COALESCE(email, '')), lower(?)) > 0 OR instr(lower(COALESCE(name, '')), lower(?)) > 0 OR instr(id, ?) > 0)
         ORDER BY created_at DESC, id DESC LIMIT 100 OFFSET ?`
      ).bind(query, query, query, query, Number(offset)).all();
      return json({ users: result.results });
    }
    if (route === "/api/admin/orders") {
      const result = await env.ACCOUNTS_DB.prepare(
        `SELECT id, user_id, provider, provider_order_id, currency, amount_minor, refunded_minor, status, created_at, updated_at FROM orders
         WHERE (? = '' OR instr(id, ?) > 0 OR instr(user_id, ?) > 0 OR instr(COALESCE(provider_order_id, ''), ?) > 0)
         ORDER BY created_at DESC, id DESC LIMIT 100 OFFSET ?`
      ).bind(query, query, query, query, Number(offset)).all();
      return json({ orders: result.results });
    }
  }
  return json({ error: "Not found" }, 404);
}
async function saveSignedInUser(db, account) {
  if (!db || !account?.sub) throw new Error("Verified account and database required");
  await db.prepare(
    `INSERT INTO users (id, email, name) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name,
     last_seen_at = CURRENT_TIMESTAMP`
  ).bind(account.sub, account.email || null, account.name || null).run();
}

// node_modules/@waffo/pancake-ts/dist/index.js
var WaffoPancakeError = class extends Error {
  status;
  errors;
  constructor(status, errors) {
    const rootCause = errors[0]?.message ?? "Unknown error";
    super(rootCause);
    this.name = "WaffoPancakeError";
    this.status = status;
    this.errors = errors;
  }
};
var DEFAULT_BASE_URL = "https://api.waffo.ai";
var CustomerHttpClient = class {
  token;
  environment;
  baseUrl;
  _fetch;
  constructor(token, environment, config) {
    this.token = token;
    this.environment = environment;
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this._fetch = config.fetch ?? globalThis.fetch.bind(globalThis);
  }
  /**
   * Send a Bearer-authenticated POST and return the full envelope plus HTTP status.
   *
   * Sends `Authorization: Bearer <token>` and `X-Environment` — the gateway
   * requires both to accept a session token. `X-Idempotency-Key` is attached only
   * when the caller supplied `options.idempotencyKey`; no key is derived here.
   *
   * Does NOT throw on `errors[]` or non-2xx status — caller inspects the result.
   * Throws {@link WaffoPancakeError} only when the response body is not valid JSON.
   */
  async post(path, body, options) {
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.token}`,
      "X-Environment": this.environment
    };
    if (options?.idempotencyKey) {
      headers["X-Idempotency-Key"] = options.idempotencyKey;
    }
    const response2 = await this._fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    });
    let envelope;
    try {
      envelope = await response2.json();
    } catch {
      throw new WaffoPancakeError(response2.status, [{ message: `Non-JSON response from ${path}`, layer: "sdk" }]);
    }
    return { status: response2.status, ...envelope };
  }
};
var PKCS8_HEADER = "-----BEGIN PRIVATE KEY-----";
var PKCS8_FOOTER = "-----END PRIVATE KEY-----";
var PKCS1_HEADER = "-----BEGIN RSA PRIVATE KEY-----";
var PKCS1_FOOTER = "-----END RSA PRIVATE KEY-----";
var SPKI_HEADER = "-----BEGIN PUBLIC KEY-----";
var SPKI_FOOTER = "-----END PUBLIC KEY-----";
var PKCS1_PUB_HEADER = "-----BEGIN RSA PUBLIC KEY-----";
var PKCS1_PUB_FOOTER = "-----END RSA PUBLIC KEY-----";
function normalizePrivateKey(raw) {
  if (!raw || !raw.trim()) {
    throw new Error("Private key is empty. Provide an RSA private key in PEM format.");
  }
  let pem = raw.replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
  pem = pem.trim();
  const hasPkcs8Header = pem.includes(PKCS8_HEADER);
  const hasPkcs1Header = pem.includes(PKCS1_HEADER);
  const hasHeader = hasPkcs8Header || hasPkcs1Header;
  if (hasHeader) {
    const base64 = pem.replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----/g, "").replace(/-----END (?:RSA )?PRIVATE KEY-----/g, "").replace(/\s+/g, "");
    if (!base64) {
      throw new Error("Private key contains PEM headers but no key data. Check the key content.");
    }
    const header = hasPkcs1Header ? PKCS1_HEADER : PKCS8_HEADER;
    const footer = hasPkcs1Header ? PKCS1_FOOTER : PKCS8_FOOTER;
    const wrapped = base64.match(/.{1,64}/g).join("\n");
    pem = `${header}
${wrapped}
${footer}`;
  } else {
    const base64 = pem.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) {
      throw new Error("Private key is not valid PEM or base64. Expected an RSA private key in PEM format or raw base64.");
    }
    const wrapped = base64.match(/.{1,64}/g).join("\n");
    pem = `${PKCS8_HEADER}
${wrapped}
${PKCS8_FOOTER}`;
  }
  return pem;
}
function normalizePublicKey(raw) {
  if (!raw || !raw.trim()) {
    throw new Error("Public key is empty. Provide an RSA public key in PEM format.");
  }
  let pem = raw.replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
  pem = pem.trim();
  const hasSpkiHeader = pem.includes(SPKI_HEADER);
  const hasPkcs1PubHeader = pem.includes(PKCS1_PUB_HEADER);
  const hasHeader = hasSpkiHeader || hasPkcs1PubHeader;
  if (hasHeader) {
    const base64 = pem.replace(/-----BEGIN (?:RSA )?PUBLIC KEY-----/g, "").replace(/-----END (?:RSA )?PUBLIC KEY-----/g, "").replace(/\s+/g, "");
    if (!base64) {
      throw new Error("Public key contains PEM headers but no key data. Check the key content.");
    }
    const header = hasPkcs1PubHeader ? PKCS1_PUB_HEADER : SPKI_HEADER;
    const footer = hasPkcs1PubHeader ? PKCS1_PUB_FOOTER : SPKI_FOOTER;
    const wrapped = base64.match(/.{1,64}/g).join("\n");
    pem = `${header}
${wrapped}
${footer}`;
  } else {
    const base64 = pem.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) {
      throw new Error("Public key is not valid PEM or base64. Expected an RSA public key in PEM format or raw base64.");
    }
    const wrapped = base64.match(/.{1,64}/g).join("\n");
    pem = `${SPKI_HEADER}
${wrapped}
${SPKI_FOOTER}`;
  }
  return pem;
}
async function signRequest(method, path, timestamp, body, privateKey) {
  const bodyHash = bytesBase64(await crypto.subtle.digest("SHA-256", encoder.encode(body)));
  const canonicalRequest = `${method}
${path}
${timestamp}
${bodyHash}`;
  const key = await crypto.subtle.importKey("pkcs8", pemBytes(privateKey), {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"}, false, ["sign"]);
  return bytesBase64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(canonicalRequest)));
}
var DEFAULT_BASE_URL2 = "https://api.waffo.ai";
var HttpClient = class {
  merchantId;
  privateKey;
  baseUrl;
  _fetch;
  constructor(config) {
    this.merchantId = config.merchantId;
    this.privateKey = normalizePrivateKey(config.privateKey);
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL2).replace(/\/+$/, "");
    this._fetch = config.fetch ?? globalThis.fetch.bind(globalThis);
  }
  /**
   * Send a signed POST and return the full envelope plus HTTP status.
   *
   * Behavior:
   * - Builds RSA-SHA256 signature (`X-Merchant-Id` / `X-Timestamp` / `X-Signature`)
   * - Attaches `X-Idempotency-Key` **only** when the caller supplied
   *   `options.idempotencyKey`. No key is derived here and none is sent otherwise,
   *   so a request without one is not covered by the gateway's 24h dedup cache
   * - Does NOT throw on `errors[]` or non-2xx status — caller inspects the result
   * - Throws {@link WaffoPancakeError} only on transport failures (non-JSON body)
   *
   * @param path - API path (e.g. `/v1/actions/store/create-store`, `/v1/graphql`)
   * @param body - Request body object
   * @param options - Optional settings
   * @returns Parsed envelope with HTTP status
   * @throws {WaffoPancakeError} When the response body is not valid JSON
   */
  async post(path, body, options) {
    const bodyStr = JSON.stringify(body);
    const timestamp = Math.floor(Date.now() / 1e3).toString();
    const signature = await signRequest("POST", path, timestamp, bodyStr, this.privateKey);
    const headers = {
      "Content-Type": "application/json",
      "X-Merchant-Id": this.merchantId,
      "X-Timestamp": timestamp,
      "X-Signature": signature
    };
    if (options?.idempotencyKey) {
      headers["X-Idempotency-Key"] = options.idempotencyKey;
    }
    const response2 = await this._fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers,
      body: bodyStr
    });
    let envelope;
    try {
      envelope = await response2.json();
    } catch {
      throw new WaffoPancakeError(response2.status, [{ message: `Non-JSON response from ${path}`, layer: "sdk" }]);
    }
    return { status: response2.status, ...envelope };
  }
};
function unwrapAction(r) {
  if (r.errors?.length) {
    throw new WaffoPancakeError(r.status, r.errors);
  }
  return { ...r.data, ...r.warnings ? { warnings: r.warnings } : {} };
}
var SHORT_ID_REGEX = /^[A-Z]{2,5}_[0-9A-Za-z]{22}$/;
var CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;
var COUNTRY_CODE_REGEX = /^[A-Z]{2}$/;
var AMOUNT_STRING_REGEX = /^\d+(\.\d+)?$/;
var DISCOUNT_CODE_REGEX = /^[A-Za-z0-9-]{3,32}$/;
var CODE_PREFIX_REGEX = /^[A-Za-z0-9-]{1,12}$/;
var SHORT_ID_LABELS = {
  STO: "Store",
  PROD: "Product",
  ORD: "Order",
  PAY: "Payment",
  REF: "Refund",
  TKT: "Ticket",
  MER: "Merchant",
  CPN: "Coupon",
  PMC: "Promotion Code"
};
function fail(message) {
  throw new WaffoPancakeError(400, [{ message, layer: "sdk" }]);
}
function validateRequired(field, value) {
  if (value === void 0 || value === null) {
    fail(`Missing required field: ${field}`);
  }
  if (typeof value === "string" && value.trim() === "") {
    fail(`${field} cannot be empty`);
  }
}
function validateShortId(field, value, prefix) {
  validateRequired(field, value);
  const label = SHORT_ID_LABELS[prefix] ?? prefix;
  if (!SHORT_ID_REGEX.test(value)) {
    fail(`Invalid ${field}: expected ${label} Short ID format (${prefix}_xxx), got "${value}"`);
  }
  if (!value.startsWith(`${prefix}_`)) {
    fail(`Invalid ${field}: expected ${prefix}_ prefix (${label}), got "${value.split("_")[0]}_"`);
  }
}
function validateCurrencyCode(field, value) {
  validateRequired(field, value);
  if (!CURRENCY_CODE_REGEX.test(value)) {
    fail(`Invalid ${field}: expected 3-letter ISO 4217 currency code (e.g., "USD"), got "${value}"`);
  }
}
function validateAmountString(field, value) {
  validateRequired(field, value);
  if (!AMOUNT_STRING_REGEX.test(value)) {
    fail(`Invalid ${field}: expected numeric string in display format (e.g., "9.99", "1000"), got "${value}"`);
  }
}
function validatePositiveAmountString(field, value) {
  validateAmountString(field, value);
  if (Number(value) <= 0) {
    fail(`Invalid ${field}: expected an amount greater than 0, got "${value}"`);
  }
}
function validateEnum(field, value, allowed) {
  validateRequired(field, value);
  if (!allowed.includes(value)) {
    fail(`Invalid ${field}: expected one of [${allowed.join(", ")}], got "${value}"`);
  }
}
function validateMaxLength(field, value, max) {
  if (value !== void 0 && value.length > max) {
    fail(`${field} must be at most ${max} characters, got ${value.length}`);
  }
}
function validatePositiveInteger(field, value) {
  if (!Number.isInteger(value) || value <= 0) {
    fail(`Invalid ${field}: expected positive integer, got ${value}`);
  }
}
function validateCountryCode(field, value) {
  validateRequired(field, value);
  if (!COUNTRY_CODE_REGEX.test(value)) {
    fail(`Invalid ${field}: expected 2-letter ISO 3166-1 country code (e.g., "US"), got "${value}"`);
  }
}
function validatePrices(field, prices) {
  validateRequired(field, prices);
  const entries = Object.entries(prices);
  if (entries.length === 0) {
    fail(`${field} must contain at least one currency`);
  }
  for (const [currency, info] of entries) {
    validateCurrencyCode(`${field}.${currency} (key)`, currency);
    validateAmountString(`${field}.${currency}.amount`, info.amount);
    validateRequired(`${field}.${currency}.taxCategory`, info.taxCategory);
  }
}
function validateBillingDetail(detail) {
  validateCountryCode("billingDetail.country", detail.country);
  if (typeof detail.isBusiness !== "boolean") {
    fail(`Invalid billingDetail.isBusiness: expected boolean, got ${typeof detail.isBusiness}`);
  }
}
function validateSessionDiscount(params) {
  if (params.promotionCode !== void 0) {
    if (typeof params.promotionCode !== "string") {
      fail(`Invalid promotionCode: expected a string, got ${typeof params.promotionCode}`);
    }
    if (params.promotionCode.trim() === "") {
      fail("promotionCode cannot be empty");
    }
  }
  if (params.couponId !== void 0) {
    validateShortId("couponId", params.couponId, "CPN");
    if (params.promotionCode !== void 0) {
      fail(
        "couponId and promotionCode are mutually exclusive: pass couponId to apply a coupon, or promotionCode to prefill a promotion code"
      );
    }
    if (params.allowPromotionCodes !== void 0) {
      fail(
        "couponId and allowPromotionCodes are mutually exclusive: pass couponId to apply a coupon, or allowPromotionCodes to let the customer enter a code"
      );
    }
  }
}
function validateCheckoutCommon(params) {
  validateShortId("productId", params.productId, "PROD");
  validateCurrencyCode("currency", params.currency);
  if (params.priceSnapshot) {
    validateAmountString("priceSnapshot.amount", params.priceSnapshot.amount);
    validateRequired("priceSnapshot.taxCategory", params.priceSnapshot.taxCategory);
  }
  if (params.billingDetail) {
    validateBillingDetail(params.billingDetail);
  }
  if (params.expiresInSeconds !== void 0) {
    validatePositiveInteger("expiresInSeconds", params.expiresInSeconds);
  }
  validateMaxLength("orderMerchantExternalId", params.orderMerchantExternalId, 128);
  validateSessionDiscount(params);
}
function validatePlanChangeCommon(params) {
  validateCheckoutCommon(params);
  validateShortId("originOrderId", params.originOrderId, "ORD");
  if (params.changeAmount !== void 0) {
    validateAmountString("changeAmount", params.changeAmount);
  }
  if (params.changeCreditAmount !== void 0) {
    validateAmountString("changeCreditAmount", params.changeCreditAmount);
  }
}
function validateDiscountCode(field, value) {
  validateRequired(field, value);
  if (!DISCOUNT_CODE_REGEX.test(typeof value === "string" ? value.trim() : value)) {
    fail(`Invalid ${field}: expected 3-32 letters, digits or '-', got "${value}"`);
  }
}
function validateCodePrefix(field, value) {
  if (!CODE_PREFIX_REGEX.test(value)) {
    fail(`Invalid ${field}: expected 1-12 letters, digits or '-', got "${value}"`);
  }
}
var AuthResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Issue a session token for a customer.
   *
   * @param params - Token issuance parameters
   * @returns Issued session token with expiration
   *
   * @example
   * // By store ID
   * const { token, expiresAt } = await client.auth.issueSessionToken({
   *   storeId: "STO_xxx",
   *   buyerIdentity: "customer@example.com",
   * });
   *
   * @example
   * // By product ID (store derived automatically)
   * const { token, expiresAt } = await client.auth.issueSessionToken({
   *   productId: "PROD_xxx",
   *   buyerIdentity: "customer@example.com",
   * });
   */
  async issueSessionToken(params, options) {
    if (!params.storeId && !params.productId) {
      throw new WaffoPancakeError(400, [{ message: "Missing required field: provide storeId or productId", layer: "sdk" }]);
    }
    if (params.storeId) {
      validateShortId("storeId", params.storeId, "STO");
    }
    if (params.productId) {
      validateShortId("productId", params.productId, "PROD");
    }
    validateRequired("buyerIdentity", params.buyerIdentity);
    return unwrapAction(await this.http.post("/v1/actions/auth/issue-session-token", params, options));
  }
  /**
   * Create a customer portal link that signs the customer straight into your
   * store's Pancake customer portal — no email verification step.
   *
   * Behavior:
   * - Calls `issue-session-token` with `purpose: "portal"`; the platform issues a
   *   portal-scoped session token for (`storeId`, `buyerIdentity`) and returns the
   *   portal page URL
   * - Appends the token to that URL as a fragment (`#token=...`), the same way
   *   `checkout.authenticated.create()` builds `checkoutUrl`. Fragments are not
   *   sent in HTTP requests or `Referer` headers
   * - The portal environment is the environment of the API Key this client signs
   *   with (test key → test portal, prod key → prod portal); there is no
   *   environment parameter
   *
   * Side effects:
   * - One signed API request; issues a new session on every call
   *
   * Boundary conditions:
   * - `storeId` must be a Store Short ID (`STO_xxx`); `buyerIdentity` must be non-empty.
   *   Both are checked before any request is sent (`WaffoPancakeError`, 400, `layer: "sdk"`)
   * - Throws `WaffoPancakeError` (`layer: "sdk"`) when the platform response has no
   *   `portalUrl` (e.g. an API that predates portal links) or no `token`
   *
   * Security: `buyerIdentity` and `storeId` must come from your backend's own
   * authenticated session for the signed-in customer, never from request
   * parameters the browser controls. Call this server-side, redirect right away,
   * and do not log or cache the returned URL — it carries a bearer token.
   *
   * @param params - Store and customer identity from your authenticated session
   * @param options - Per-request options (e.g. `idempotencyKey`)
   * @returns Portal URL with `#token=...` appended, and the token expiry
   * @throws {WaffoPancakeError} On invalid input, API errors, or a response without `portalUrl` or `token`
   *
   * @example
   * // In your authenticated route handler
   * const user = await requireSignedInUser(request); // your own session check
   * const { portalUrl } = await client.auth.createCustomerPortalLink({
   *   storeId: "STO_xxx",
   *   buyerIdentity: user.id,
   * });
   * return new Response(null, {
   *   status: 302,
   *   headers: { Location: portalUrl, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
   * });
   * // portalUrl => "https://pancake.waffo.ai/consumer/portal/store/STO_xxx#token=eyJ..."
   */
  async createCustomerPortalLink(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("buyerIdentity", params.buyerIdentity);
    const result = await this.http.post(
      "/v1/actions/auth/issue-session-token",
      { storeId: params.storeId, buyerIdentity: params.buyerIdentity, purpose: "portal" },
      options
    );
    const data = unwrapAction(result);
    if (typeof data.portalUrl !== "string" || data.portalUrl === "") {
      throw new WaffoPancakeError(result.status, [
        { message: 'Missing portalUrl in issue-session-token response for purpose "portal"', layer: "sdk" }
      ]);
    }
    if (typeof data.token !== "string" || data.token === "") {
      throw new WaffoPancakeError(result.status, [
        { message: 'Missing token in issue-session-token response for purpose "portal"', layer: "sdk" }
      ]);
    }
    return {
      portalUrl: `${data.portalUrl}#token=${data.token}`,
      expiresAt: data.expiresAt,
      ...data.warnings ? { warnings: data.warnings } : {}
    };
  }
};
var CheckoutAnonymousResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Create an anonymous checkout session.
   *
   * @param params - Checkout parameters (no customer identity required)
   * @returns Session ID, checkout URL, and expiration
   *
   * @example
   * // Minimal — customer fills everything on the page
   * const result = await client.checkout.anonymous.create({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   * });
   *
   * @example
   * // Pre-fill email + billing + attach business-side order reference
   * const result = await client.checkout.anonymous.create({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   *   buyerEmail: "customer@example.com",
   *   billingDetail: { country: "US", isBusiness: false, postcode: "10001" },
   *   orderMerchantExternalId: "ORDER-2026-00891",
   * });
   */
  async create(params, options) {
    validateCheckoutCommon(params);
    return unwrapAction(await this.http.post("/v1/actions/checkout/create-session", params, options));
  }
};
var CheckoutAuthenticatedResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Create an authenticated checkout session.
   *
   * Behavior:
   * - Issues a session token via `issue-session-token` (receives `buyerIdentity` + `productId` only)
   * - Creates a checkout session via `create-session` (receives every other field unchanged)
   * - Appends the token to the checkout URL as a URL fragment (`#token=...`)
   * - An `idempotencyKey` you pass applies to the `create-session` call only. One key
   *   cannot address two endpoints, and re-issuing a token is harmless, so the token
   *   call is always sent without one
   *
   * `buyerIdentity` and `buyerEmail` are independent inputs: identity is for the JWT,
   * email is for pre-filling the checkout page. The SDK forwards each to its own endpoint.
   *
   * @param params - Checkout parameters including customer identity
   * @returns Session details with token-appended checkout URL
   *
   * @example
   * const result = await client.checkout.authenticated.create({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   *   buyerIdentity: "user-123",
   *   buyerEmail: "customer@example.com",
   *   orderMerchantExternalId: "ORDER-2026-00891",
   * });
   * // Redirect to result.checkoutUrl (includes #token=...)
   */
  async create(params, options) {
    validateCheckoutCommon(params);
    validateRequired("buyerIdentity", params.buyerIdentity);
    const { buyerIdentity, ...sessionParams } = params;
    const [tokenResult, sessionResult] = await Promise.all([
      this.http.post("/v1/actions/auth/issue-session-token", {
        productId: params.productId,
        buyerIdentity
      }),
      this.http.post("/v1/actions/checkout/create-session", sessionParams, options)
    ]);
    const token = unwrapAction(tokenResult);
    const session2 = unwrapAction(sessionResult);
    const warnings = [...token.warnings ?? [], ...session2.warnings ?? []];
    return {
      sessionId: session2.sessionId,
      checkoutUrl: `${session2.checkoutUrl}#token=${token.token}`,
      expiresAt: session2.expiresAt,
      token: token.token,
      tokenExpiresAt: token.expiresAt,
      ...session2.checkoutVersion ? { checkoutVersion: session2.checkoutVersion } : {},
      ...warnings.length > 0 ? { warnings } : {}
    };
  }
  /**
   * Create an authenticated plan-change link for an existing subscription.
   *
   * Behavior:
   * - Same two-call split as `create()`: `buyerIdentity` goes to
   *   `issue-session-token`, everything else to `create-session`
   * - `originOrderId` puts the session into plan change mode, so the returned URL
   *   is the change confirmation page (`…/store/{slug}/change/{sessionId}`) with
   *   the token appended as a URL fragment (`#token=...`)
   * - The request is signed with the merchant API Key, so `changeAmount`,
   *   `changeCreditAmount` and `withTrial` are honored here; a customer credential
   *   calling the endpoint directly would have them silently dropped
   * - `changeAmount` and `changeCreditAmount` are mutually exclusive — the platform
   *   rejects both-at-once with a 400
   * - An `idempotencyKey` you pass applies to the `create-session` call only, for the
   *   same reason as in `create()`
   *
   * @param params - Plan change parameters including customer identity
   * @returns Session details with token-appended confirmation URL
   *
   * @example
   * const result = await client.checkout.authenticated.createPlanChange({
   *   originOrderId: "ORD_xxx",
   *   productId: "PROD_target_plan",
   *   currency: "USD",
   *   buyerIdentity: "user-123",
   *   changeTiming: ChangeTiming.NextPeriod,
   * });
   * // Redirect to result.checkoutUrl (includes #token=...)
   */
  async createPlanChange(params, options) {
    validatePlanChangeCommon(params);
    validateRequired("buyerIdentity", params.buyerIdentity);
    const { buyerIdentity, ...sessionParams } = params;
    const [tokenResult, sessionResult] = await Promise.all([
      this.http.post("/v1/actions/auth/issue-session-token", {
        productId: params.productId,
        buyerIdentity
      }),
      this.http.post("/v1/actions/checkout/create-session", sessionParams, options)
    ]);
    const token = unwrapAction(tokenResult);
    const session2 = unwrapAction(sessionResult);
    const warnings = [...token.warnings ?? [], ...session2.warnings ?? []];
    return {
      sessionId: session2.sessionId,
      checkoutUrl: `${session2.checkoutUrl}#token=${token.token}`,
      expiresAt: session2.expiresAt,
      token: token.token,
      tokenExpiresAt: token.expiresAt,
      ...session2.checkoutVersion ? { checkoutVersion: session2.checkoutVersion } : {},
      ...warnings.length > 0 ? { warnings } : {}
    };
  }
};
var CheckoutResource = class {
  constructor(http) {
    this.http = http;
    this.anonymous = new CheckoutAnonymousResource(http);
    this.authenticated = new CheckoutAuthenticatedResource(http);
  }
  /** Anonymous checkout — no customer identity, empty form. */
  anonymous;
  /** Authenticated checkout — merchant provides customer identity. */
  authenticated;
  /**
   * Create a checkout session (low-level). Returns a URL to redirect the customer to.
   *
   * For most use cases, prefer `checkout.anonymous.create()` or
   * `checkout.authenticated.create()` which handle the full flow automatically.
   *
   * Validates the same fields as those two methods, including that `couponId` is a
   * `CPN_` Short ID and is not combined with `promotionCode` or `allowPromotionCodes`,
   * and that `promotionCode` is a non-empty string.
   *
   * @param params - Checkout session parameters
   * @returns Session ID, checkout URL, and expiration
   *
   * @example
   * const session = await client.checkout.createSession({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   *   buyerEmail: "customer@example.com",
   * });
   * // Redirect to session.checkoutUrl
   *
   * @example
   * // Apply a coupon the customer cannot change
   * await client.checkout.createSession({ productId: "PROD_xxx", currency: "USD", couponId: "CPN_xxx" });
   *
   * // Or let the customer enter a code on the checkout page
   * await client.checkout.createSession({ productId: "PROD_xxx", currency: "USD", allowPromotionCodes: true });
   *
   * // Prefill a promotion code; allowPromotionCodes: true lets the customer change or remove it,
   * // leave it out to lock the code
   * await client.checkout.createSession({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   *   promotionCode: "SPRING-20",
   *   allowPromotionCodes: true,
   * });
   */
  async createSession(params, options) {
    validateCheckoutCommon(params);
    return unwrapAction(await this.http.post("/v1/actions/checkout/create-session", params, options));
  }
  /**
   * Create a plan-change session for an existing subscription. Returns a URL to
   * send the customer to, where they confirm the change.
   *
   * Behavior:
   * - Hits the same `create-session` endpoint as `createSession()`; `originOrderId`
   *   is what puts the request into plan change mode
   * - Pass `{ idempotencyKey }` to have a retry return the first session instead of
   *   issuing a second one; without a key nothing is deduplicated
   * - The returned `checkoutUrl` points at the change confirmation page
   *   (`…/store/{slug}/change/{sessionId}`), not the new-purchase cashier
   * - `changeAmount`, `changeCreditAmount` and `withTrial` are merchant-credential
   *   only; the platform silently drops them for any other credential
   * - `changeAmount` and `changeCreditAmount` are mutually exclusive, and the
   *   platform rejects both-at-once with a 400 — the SDK forwards what you pass
   * - Discounts: `couponId` (locked), `promotionCode` (prefilled; changeable only with
   *   `allowPromotionCodes: true`) or `allowPromotionCodes` alone (code entry field).
   *   A coupon or code replaces the subscription's current discount; without one the
   *   current discount carries over with the periods already used, unless it has no
   *   periods left, its coupon's `redeemBy` is within 60 seconds, or the coupon is
   *   deactivated. `couponId` with `promotionCode` or `allowPromotionCodes` throws
   *   `WaffoPancakeError` (400, `layer: "sdk"`) before sending
   * - Issued with your API Key, so the platform checks only that the subscription is
   *   yours: any target plan is allowed, in the group or not. For the customer-driven
   *   half (same group + `selfServicePlanChange` on), see
   *   `client.customer(token).createPlanChangeSession()`
   *
   * @param params - Plan change parameters; `originOrderId` identifies the subscription
   * @returns Session ID, confirmation page URL, and expiration
   *
   * @example
   * const session = await client.checkout.createPlanChangeSession({
   *   originOrderId: "ORD_xxx",
   *   productId: "PROD_target_plan",
   *   currency: "USD",
   *   changeTiming: ChangeTiming.Immediate,
   *   changeCreditAmount: "8.00", // or changeAmount — never both
   * });
   * // Send the customer to session.checkoutUrl
   */
  async createPlanChangeSession(params, options) {
    validatePlanChangeCommon(params);
    return unwrapAction(await this.http.post("/v1/actions/checkout/create-session", params, options));
  }
  /**
   * Close (expire) a one-page checkout session the customer has not paid.
   *
   * Only one-page checkout sessions (`checkoutVersion` `v2`) can be closed; pass the
   * `sessionId` returned when the session was created as `checkoutSessionId`.
   *
   * A successful result only confirms that the session is now `expired`; it does not
   * guarantee that the pending order has been voided or the discount reservation
   * released. The session may not have created an order yet; when it has, a one-time
   * order moves to `canceled` and a subscription order to `closed` — rely on the
   * order's own status. The `checkout.expired` webhook is delivered asynchronously: it
   * may arrive after this call returns and is retried on failure. A customer who
   * already had the payment form open may still be charged; that payment is refunded
   * automatically.
   *
   * Behavior:
   * - A session that has already expired returns the same result and does not send
   *   `checkout.expired` again
   * - The platform rejects with `WaffoPancakeError`; `errors[0].message` is the code to
   *   branch on and `errors[0].aiHint` explains it:
   *   - 404 `SESSION_NOT_FOUND` — not in your stores in this environment, or a legacy session
   *   - 409 `SESSION_COMPLETED` — the customer already paid
   *   - 409 `SESSION_FALLEN_BACK` — the customer moved to the legacy checkout
   *   - 409 `SYNC_IN_PROGRESS` — retry with backoff
   *   - 409 `VERSION_CONFLICT` — retry
   *   - 409 `PAYMENT_IN_FLIGHT` — a submitted payment has not finished; wait for
   *     `checkout.completed` or retry later
   *   - 502 `PSP_INQUIRY_FAILED` — nothing was changed; retry, and do not treat the session as expired
   *
   * @param params - Session to close
   * @returns Session ID and status (`"expired"`)
   *
   * @example
   * const { status } = await client.checkout.expireSession({
   *   checkoutSessionId: "cs_3f2b9c1e-7a4d-4e8b-9c21-5d6f0a1b2c3d",
   * });
   * // status: "expired"
   */
  async expireSession(params, options) {
    validateRequired("checkoutSessionId", params.checkoutSessionId);
    return unwrapAction(await this.http.post("/v1/actions/checkout/session/expire", params, options));
  }
};
var ContentSafetyResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Scan a user's text prompt for content-safety compliance before AIGC
   * generation. Call this before invoking your image/video model and continue
   * only when `action` is `allow`.
   *
   * Stateless — the check never stores prompt text. If the safety service is
   * briefly unavailable, the verdict fails closed to `review` so an
   * unmoderated prompt is never let through.
   *
   * @param params - Scan parameters (prompt required; locale / semantic optional)
   * @returns Redacted scan verdict
   *
   * @example
   * const verdict = await client.contentSafety.scanPrompt({ prompt: "a cat riding a bike" });
   * if (verdict.action !== "allow") {
   *   // do not generate
   * }
   */
  async scanPrompt(params, options) {
    validateRequired("prompt", params.prompt);
    return unwrapAction(await this.http.post("/v1/actions/verification/scan-prompt", params, options));
  }
};
var CouponDiscountType = /* @__PURE__ */ ((CouponDiscountType2) => {
  CouponDiscountType2["Percentage"] = "percentage";
  CouponDiscountType2["FixedAmount"] = "fixed_amount";
  return CouponDiscountType2;
})(CouponDiscountType || {});
var CouponDuration = /* @__PURE__ */ ((CouponDuration2) => {
  CouponDuration2["Once"] = "once";
  CouponDuration2["Repeating"] = "repeating";
  CouponDuration2["Forever"] = "forever";
  return CouponDuration2;
})(CouponDuration || {});
var CouponsResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a coupon with its own code, optionally with up to 20 promotion codes in the same request.
   *
   * Buyers enter the coupon's `code` (random when omitted) or one of its promotion codes; `couponId` applies the
   * coupon without a code. A coupon only limits redemptions by `redeemBy` and `maxRedemptions`; put buyer
   * restrictions (emails, per-buyer limit, minimum amount) on promotion codes. The
   * returned `status` is always `active` and `coupon.promotionCodes` lists the codes created with it. When the
   * payment provider rejects the coupon or does not confirm it, the request fails with 502 and every code is
   * released, so it can be created again with the same codes. A code already used by an active code of the store
   * fails with 409 and the message names it. If the request itself fails on your side (timeout, network), retry with the same
   * idempotency key: a creation that succeeded is returned instead of a 409 for the codes it already took.
   *
   * @param params - Coupon creation parameters
   * @returns Created coupon with its promotion codes
   *
   * @example
   * const { coupon } = await client.coupons.create(
   *   {
   *     storeId: "STO_xxx",
   *     name: "Black Friday 20% off",
   *     discount: { type: CouponDiscountType.Percentage, percentOff: 20 },
   *     duration: CouponDuration.Repeating,
   *     durationInPeriods: 3,
   *     code: "BF2026",
   *     maxRedemptions: 1000,
   *     promotionCodes: [{ code: "BF-VIP" }, { restrictions: { maxRedemptions: 100, perCustomerLimit: 1 } }],
   *   },
   *   { idempotencyKey: "coupon-bf2026" },
   * );
   * // coupon.code => "BF2026"
   * // coupon.promotionCodes.map((p) => p.code) => ["BF-VIP", "X7K2M9PQ4R"]
   *
   * @example
   * // No code given: a random one is generated; the coupon can also be applied with `couponId`
   * const { coupon } = await client.coupons.create({
   *   storeId: "STO_xxx",
   *   name: "Partner discount",
   *   discount: { type: CouponDiscountType.FixedAmount, amountOff: { USD: "5.00" } },
   * });
   * // coupon.code => "K7Q2M9X4PA", coupon.promotionCodes => []
   */
  async create(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("name", params.name);
    validateMaxLength("name", params.name.trim(), 64);
    const seen = /* @__PURE__ */ new Set();
    if (params.code !== void 0) {
      validateDiscountCode("code", params.code);
      seen.add(params.code.trim().toUpperCase());
    }
    if (params.promotionCodes !== void 0) {
      if (!Array.isArray(params.promotionCodes) || params.promotionCodes.length > 20) {
        throw new WaffoPancakeError(400, [{ message: "Invalid promotionCodes: expected an array of at most 20 entries", layer: "sdk" }]);
      }
      params.promotionCodes.forEach((promotionCode, index) => {
        if (promotionCode?.code === void 0) return;
        validateDiscountCode(`promotionCodes[${index}].code`, promotionCode.code);
        const normalized = promotionCode.code.trim().toUpperCase();
        if (seen.has(normalized)) {
          throw new WaffoPancakeError(400, [{ message: `Duplicate promotionCodes code: "${normalized}"`, layer: "sdk" }]);
        }
        seen.add(normalized);
      });
    }
    validateRequired("discount", params.discount);
    validateEnum("discount.type", params.discount.type, Object.values(CouponDiscountType));
    if (params.discount.type === "percentage") {
      validateRequired("discount.percentOff", params.discount.percentOff);
      const percentOff = params.discount.percentOff;
      if (!(percentOff > 0 && percentOff <= 100)) {
        throw new WaffoPancakeError(400, [
          { message: `Invalid discount.percentOff: expected a value above 0 and up to 100, got ${percentOff}`, layer: "sdk" }
        ]);
      }
    } else {
      const entries = Object.entries(params.discount.amountOff ?? {});
      if (entries.length === 0) validateRequired("discount.amountOff", void 0);
      for (const [currency, amount] of entries) {
        validateCurrencyCode(`discount.amountOff.${currency} (key)`, currency);
        validatePositiveAmountString(`discount.amountOff.${currency}`, amount);
      }
    }
    if (params.duration !== void 0) validateEnum("duration", params.duration, Object.values(CouponDuration));
    if (params.duration === "repeating") {
      validateRequired("durationInPeriods", params.durationInPeriods);
      validatePositiveInteger("durationInPeriods", params.durationInPeriods);
    } else if (params.durationInPeriods !== void 0 && params.durationInPeriods !== null) {
      throw new WaffoPancakeError(400, [{ message: "durationInPeriods is only allowed when duration is repeating", layer: "sdk" }]);
    }
    for (const productId of params.productIds ?? []) validateShortId("productIds[]", productId, "PROD");
    return unwrapAction(await this.http.post("/v1/actions/coupon/create-coupon", params, options));
  }
  /**
   * Rename a coupon. The name is the only field that can change; create a new coupon to change the discount.
   *
   * @param params - Coupon ID and new name
   * @returns Updated coupon
   *
   * @example
   * const { coupon } = await client.coupons.update({ id: "CPN_xxx", name: "Black Friday (extended)" });
   */
  async update(params, options) {
    validateShortId("id", params.id, "CPN");
    validateRequired("name", params.name);
    validateMaxLength("name", params.name.trim(), 64);
    return unwrapAction(await this.http.post("/v1/actions/coupon/update-coupon", params, options));
  }
  /**
   * Deactivate a coupon permanently. All its promotion codes are deactivated and their codes released.
   * Discounts already attached to subscriptions continue until the subscription's next plan change.
   * Calling it again returns the coupon unchanged.
   *
   * @param params - Coupon ID
   * @returns Deactivated coupon
   *
   * @example
   * const { coupon } = await client.coupons.deactivate({ id: "CPN_xxx" });
   * // coupon.status === CouponStatus.Inactive
   */
  async deactivate(params, options) {
    validateShortId("id", params.id, "CPN");
    return unwrapAction(await this.http.post("/v1/actions/coupon/deactivate-coupon", params, options));
  }
};
var CustomerSession = class {
  constructor(http) {
    this.http = http;
    this.graphql = new CustomerGraphQL(http);
  }
  /** GraphQL query access scoped to the customer's data. */
  graphql;
  /**
   * Cancel a subscription order.
   *
   * @param params - Order to cancel
   * @returns Order ID and resulting status
   *
   * @example
   * const { orderId, status } = await customer.cancelSubscription({ orderId: "ORD_xxx" });
   * // status: "canceled" (was pending)
   * //      or "canceling" (was active — stops at the end of the current period)
   * //      or "canceling" (was past_due — stops immediately)
   */
  async cancelSubscription(params, options) {
    validateShortId("orderId", params.orderId, "ORD");
    return unwrapAction(await this.http.post("/v1/actions/subscription-order/cancel-order", params, options));
  }
  /**
   * Cancel a one-time order (only while payment is still pending).
   *
   * @param params - Order to cancel
   * @returns Order ID and resulting status
   *
   * @example
   * const { orderId, status } = await customer.cancelOnetimeOrder({ orderId: "ORD_xxx" });
   */
  async cancelOnetimeOrder(params, options) {
    validateShortId("orderId", params.orderId, "ORD");
    return unwrapAction(await this.http.post("/v1/actions/onetime-order/cancel-order", params, options));
  }
  /**
   * Reactivate a subscription that is in `canceling` status.
   *
   * A subscription that had an unpaid charge at the moment cancellation was
   * requested is refused with 400 (`Subscription with an unpaid balance cannot
   * be reactivated`), which is worded differently from the 400 returned when
   * the order is not in `canceling` status. Cancelling a `past_due`
   * subscription always falls into the former category.
   *
   * @param params - Order to reactivate
   * @returns Order ID and resulting status
   *
   * @example
   * const { orderId, status } = await customer.reactivateSubscription({ orderId: "ORD_xxx" });
   * // status: "active"
   */
  async reactivateSubscription(params, options) {
    validateShortId("orderId", params.orderId, "ORD");
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-order/reactivate-order", params, options)
    );
  }
  /**
   * Submit a refund request for a payment.
   *
   * @param params - Refund ticket details
   * @returns Created refund ticket
   *
   * @example
   * const { ticket } = await customer.createRefundTicket({
   *   paymentId: "PAY_xxx",
   *   reason: "Product not as described",
   *   requestedAmount: { amount: "29.00", currency: "USD" },
   *   refundTicketMerchantExternalId: "REF-2026-00891",
   * });
   */
  async createRefundTicket(params, options) {
    validateShortId("paymentId", params.paymentId, "PAY");
    validateRequired("reason", params.reason);
    validateAmountString("requestedAmount.amount", params.requestedAmount.amount);
    validateCurrencyCode("requestedAmount.currency", params.requestedAmount.currency);
    validateMaxLength("refundTicketMerchantExternalId", params.refundTicketMerchantExternalId, 128);
    return unwrapAction(await this.http.post("/v1/actions/refund-ticket/create-ticket", params, options));
  }
  /**
   * Resubmit a previously rejected refund ticket with updated details.
   *
   * @param params - Updated ticket details
   * @returns Updated refund ticket
   *
   * @example
   * const { ticket } = await customer.resubmitRefundTicket({
   *   ticketId: "TKT_xxx",
   *   paymentId: "PAY_xxx",
   *   reason: "Updated reason with more detail",
   *   requestedAmount: { amount: "29.00", currency: "USD" },
   * });
   */
  async resubmitRefundTicket(params, options) {
    validateShortId("ticketId", params.ticketId, "TKT");
    validateShortId("paymentId", params.paymentId, "PAY");
    validateRequired("reason", params.reason);
    validateAmountString("requestedAmount.amount", params.requestedAmount.amount);
    validateCurrencyCode("requestedAmount.currency", params.requestedAmount.currency);
    return unwrapAction(await this.http.post("/v1/actions/refund-ticket/resubmit-ticket", params, options));
  }
  /**
   * Create a plan-change session for one of the customer's own subscriptions —
   * the self-service half of a plan change. Returns a URL to send them to, where
   * they confirm the change.
   *
   * The platform applies three checks to a customer-issued link that it does not
   * apply to a merchant-issued one, each with its own 403:
   * - **Ownership** — the subscription must belong to this session's customer
   *   (its `buyerIdentity` and store must match the token), else
   *   `Subscription order does not belong to this credential`
   * - **Same group** — the target plan must sit in the same product group as the
   *   current plan, else `Target plan is not in the same product group as the current plan`
   * - **Switch on** — that group's `selfServicePlanChange` rule must be on, else
   *   `Self-service plan change is not enabled for this product group`.
   *   Open it with `client.subscriptionProductGroups.update()`
   *
   * A merchant issuing the link with the API Key
   * (`client.checkout.createPlanChangeSession()`) is subject to none of the three
   * and may switch a subscription to any plan, group or not.
   *
   * The API-Key-only fields are absent from the params by construction — the
   * platform would drop them here without saying so. As everywhere else, this call
   * is deduplicated only if you pass an `idempotencyKey`; without one a retry after
   * a timeout issues a second session.
   *
   * @param params - Plan change parameters; `originOrderId` identifies the subscription
   * @returns Session ID, confirmation page URL, and expiration
   *
   * @example
   * const session = await customer.createPlanChangeSession({
   *   originOrderId: "ORD_xxx",
   *   productId: "PROD_target_plan",
   *   currency: "USD",
   * });
   * // Send the customer to session.checkoutUrl
   */
  async createPlanChangeSession(params, options) {
    validateShortId("originOrderId", params.originOrderId, "ORD");
    validateShortId("productId", params.productId, "PROD");
    validateCurrencyCode("currency", params.currency);
    return unwrapAction(await this.http.post("/v1/actions/checkout/create-session", params, options));
  }
};
var CustomerGraphQL = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Execute a GraphQL query scoped to the customer's data.
   *
   * @param params - GraphQL query and variables
   * @returns GraphQL response
   *
   * @example
   * const result = await customer.graphql.query({
   *   query: `query { orders { id status } }`,
   * });
   */
  async query(params) {
    validateRequired("query", params.query);
    const result = await this.http.post("/v1/graphql", params);
    return { data: result.data, errors: result.errors, warnings: result.warnings };
  }
};
var GraphQLResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Execute a GraphQL query (Query only, no Mutations).
   *
   * @param params - GraphQL query and optional variables
   * @returns GraphQL response with data and optional errors
   *
   * @example
   * const result = await client.graphql.query<{ stores: Array<{ id: string; name: string }> }>({
   *   query: `query { stores { id name status } }`,
   * });
   * console.log(result.data?.stores);
   *
   * @example
   * const result = await client.graphql.query({
   *   query: `query ($id: String!) { onetimeProduct(id: $id) { id name prices { currency priceInfo { amount } } } }`,
   *   variables: { id: "PROD_xxx" },
   * });
   */
  async query(params) {
    validateRequired("query", params.query);
    const result = await this.http.post("/v1/graphql", params);
    return { data: result.data, errors: result.errors, warnings: result.warnings };
  }
};
var OnetimeProductsResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a one-time product with multi-currency pricing.
   *
   * @param params - Product creation parameters
   * @returns Created product detail
   *
   * @example
   * const { product } = await client.onetimeProducts.create({
   *   storeId: "STO_xxx",
   *   name: "E-Book",
   *   prices: { USD: { amount: "29.00", taxCategory: "digital_goods" } },
   * });
   */
  async create(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("name", params.name);
    validatePrices("prices", params.prices);
    return unwrapAction(
      await this.http.post("/v1/actions/onetime-product/create-product", params, options)
    );
  }
  /**
   * Update a one-time product. Creates a new version; skips if unchanged.
   *
   * @param params - Product update parameters (only `id` is required)
   * @returns Updated product detail
   *
   * @example
   * // Update only the name
   * const { product } = await client.onetimeProducts.update({
   *   id: "PROD_xxx",
   *   name: "E-Book v2",
   * });
   *
   * @example
   * // Update prices while preserving other fields
   * const { product } = await client.onetimeProducts.update({
   *   id: "PROD_xxx",
   *   prices: { USD: { amount: "39.00", taxCategory: "digital_goods" } },
   * });
   */
  async update(params, options) {
    validateShortId("id", params.id, "PROD");
    if (params.name !== void 0) validateRequired("name", params.name);
    if (params.prices) validatePrices("prices", params.prices);
    return unwrapAction(
      await this.http.post("/v1/actions/onetime-product/update-product", params, options)
    );
  }
  /**
   * Publish a one-time product's test version to production.
   *
   * @param params - Product to publish
   * @returns Published product detail
   *
   * @example
   * const { product } = await client.onetimeProducts.publish({ id: "PROD_xxx" });
   */
  async publish(params, options) {
    validateShortId("id", params.id, "PROD");
    return unwrapAction(
      await this.http.post("/v1/actions/onetime-product/publish-product", params, options)
    );
  }
  /**
   * Update a one-time product's status (active/inactive).
   *
   * @param params - Status update parameters
   * @returns Updated product detail
   *
   * @example
   * const { product } = await client.onetimeProducts.updateStatus({
   *   id: "PROD_xxx",
   *   status: ProductVersionStatus.Inactive,
   * });
   */
  async updateStatus(params, options) {
    validateShortId("id", params.id, "PROD");
    validateEnum("status", params.status, ["active", "inactive"]);
    return unwrapAction(
      await this.http.post("/v1/actions/onetime-product/update-status", params, options)
    );
  }
};
var OrdersResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Cancel a subscription order.
   *
   * - pending -> canceled (immediate, no PSP call)
   * - active/trialing -> canceling (PSP cancel scheduled for the end of the
   *   current billing period; the subscription stays usable until then)
   * - past_due -> canceling (PSP cancel dispatched immediately; the billing
   *   period has already lapsed, so nothing is left to use)
   *
   * In both canceling cases the terminal `canceled` status is written when the
   * PSP cancellation webhook arrives, not by this call.
   *
   * @param params - Order to cancel
   * @returns Order ID and resulting status
   *
   * @example
   * const { orderId, status } = await client.orders.cancelSubscription({
   *   orderId: "ORD_xxx",
   * });
   * // status: "canceled" or "canceling"
   */
  async cancelSubscription(params, options) {
    validateShortId("orderId", params.orderId, "ORD");
    return unwrapAction(await this.http.post("/v1/actions/subscription-order/cancel-order", params, options));
  }
};
var PromotionCodesResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a promotion code for a coupon. A random code is generated when `code` is omitted.
   *
   * @param params - Coupon ID, optional code and restrictions
   * @returns Created promotion code
   *
   * @example
   * const { promotionCode } = await client.promotionCodes.create({
   *   couponId: "CPN_xxx",
   *   code: "KOL-ALICE",
   *   restrictions: { maxRedemptions: 100, minimumAmount: { USD: "50.00" } },
   * });
   */
  async create(params, options) {
    validateShortId("couponId", params.couponId, "CPN");
    if (params.code !== void 0) validateDiscountCode("code", params.code);
    return unwrapAction(
      await this.http.post("/v1/actions/promotion-code/create-promotion-code", params, options)
    );
  }
  /**
   * Generate 1–500 random promotion codes for a coupon in one call.
   *
   * Always retry with the same idempotency key: codes are random, so a retry without it generates another batch.
   *
   * @param params - Coupon ID, count, optional prefix / length / restrictions
   * @returns Batch ID and the generated promotion codes
   *
   * @example
   * const { batchId, promotionCodes } = await client.promotionCodes.generate(
   *   { couponId: "CPN_xxx", count: 100, prefix: "KOL-", restrictions: { maxRedemptions: 1 } },
   *   { idempotencyKey: "kol-batch-2026-11" },
   * );
   */
  async generate(params, options) {
    validateShortId("couponId", params.couponId, "CPN");
    validateRequired("count", params.count);
    if (!Number.isInteger(params.count) || params.count < 1 || params.count > 500) {
      throw new WaffoPancakeError(400, [
        { message: `Invalid count: expected integer between 1 and 500, got ${params.count}`, layer: "sdk" }
      ]);
    }
    if (params.prefix !== void 0) validateCodePrefix("prefix", params.prefix);
    if (params.length !== void 0 && (!Number.isInteger(params.length) || params.length < 8 || params.length > 16)) {
      throw new WaffoPancakeError(400, [
        { message: `Invalid length: expected integer between 8 and 16, got ${params.length}`, layer: "sdk" }
      ]);
    }
    return unwrapAction(
      await this.http.post(
        "/v1/actions/promotion-code/generate-promotion-codes",
        params,
        options
      )
    );
  }
  /**
   * Deactivate a promotion code permanently. Its code is released and can be used by a new promotion code.
   * The coupon itself stays active; deactivate the coupon to stop all of its codes.
   *
   * @param params - Promotion code ID
   * @returns Deactivated promotion code
   *
   * @example
   * const { promotionCode } = await client.promotionCodes.deactivate({ id: "PMC_xxx" });
   * // promotionCode.status === PromotionCodeStatus.Inactive
   */
  async deactivate(params, options) {
    validateShortId("id", params.id, "PMC");
    return unwrapAction(
      await this.http.post("/v1/actions/promotion-code/deactivate-promotion-code", params, options)
    );
  }
};
var StoreMerchantsResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Add a merchant to a store.
   *
   * @param params - Merchant addition parameters
   * @returns Added merchant details
   *
   * @example
   * const result = await client.storeMerchants.add({
   *   storeId: "STO_xxx",
   *   email: "member@example.com",
   *   role: "admin",
   * });
   */
  async add(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("email", params.email);
    validateEnum("role", params.role, ["admin", "member"]);
    return unwrapAction(await this.http.post("/v1/actions/store-merchant/add-merchant", params, options));
  }
  /**
   * Remove a merchant from a store.
   *
   * @param params - Merchant removal parameters
   * @returns Removal confirmation
   *
   * @example
   * const result = await client.storeMerchants.remove({
   *   storeId: "STO_xxx",
   *   merchantId: "MER_xxx",
   * });
   */
  async remove(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateShortId("merchantId", params.merchantId, "MER");
    return unwrapAction(await this.http.post("/v1/actions/store-merchant/remove-merchant", params, options));
  }
  /**
   * Update a merchant's role in a store.
   *
   * @param params - Role update parameters
   * @returns Updated role details
   *
   * @example
   * const result = await client.storeMerchants.updateRole({
   *   storeId: "STO_xxx",
   *   merchantId: "MER_xxx",
   *   role: "member",
   * });
   */
  async updateRole(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateShortId("merchantId", params.merchantId, "MER");
    validateEnum("role", params.role, ["admin", "member"]);
    return unwrapAction(await this.http.post("/v1/actions/store-merchant/update-role", params, options));
  }
};
var StoresResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a new store. Slug is auto-generated from the name.
   *
   * @param params - Store creation parameters
   * @returns Created store entity
   *
   * @example
   * const { store } = await client.stores.create({ name: "My Store" });
   */
  async create(params, options) {
    validateRequired("name", params.name);
    return unwrapAction(await this.http.post("/v1/actions/store/create-store", params, options));
  }
  /**
   * Update an existing store's settings.
   *
   * Settings objects (`notificationSettings`, `checkoutSettings`) support
   * partial updates: omitted sub-fields keep existing values, `null` clears a
   * field. Pass the entire settings object as `null` to clear all fields.
   *
   * `notificationSettings` accepts the merchant-writable keys only — every
   * `notify*` toggle plus the two customer reminders `emailUpcomingCharge` and
   * `emailTrialEnding`. Other `email*` keys are dropped and named in `warnings`.
   * Passing `notificationSettings: null` clears the writable keys back to their
   * default of on, so send a partial update to keep a reminder switched off.
   *
   * **BREAKING (2026-05)**: the legacy `webhookSettings` parameter is removed.
   * Use `client.webhooks.add / update / remove` to manage webhook endpoints,
   * and query the configured webhook list via GraphQL `Store.storeWebhooks`.
   *
   * @param params - Fields to update (only provided fields are changed)
   * @returns Updated store entity
   *
   * @example
   * // Update name
   * const { store } = await client.stores.update({
   *   id: "STO_xxx",
   *   name: "Updated Name",
   * });
   *
   * @example
   * // Toggle a notification preference
   * const { store } = await client.stores.update({
   *   id: "STO_xxx",
   *   notificationSettings: { notifyNewOrders: false },
   * });
   *
   * @example
   * // Stop reminding this store's buyers that their trial is about to end
   * const { store } = await client.stores.update({
   *   id: "STO_xxx",
   *   notificationSettings: { emailTrialEnding: false },
   * });
   */
  async update(params, options) {
    validateShortId("id", params.id, "STO");
    return unwrapAction(await this.http.post("/v1/actions/store/update-store", params, options));
  }
  /**
   * Soft-delete a store. Only the owner can delete.
   *
   * @param params - Store to delete
   * @returns Deleted store entity (with `deletedAt` set)
   *
   * @example
   * const { store } = await client.stores.delete({ id: "STO_xxx" });
   */
  async delete(params, options) {
    validateShortId("id", params.id, "STO");
    return unwrapAction(await this.http.post("/v1/actions/store/delete-store", params, options));
  }
};
var SubscriptionProductGroupsResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a subscription product group for shared-trial or plan switching.
   *
   * Both `rules` switches are optional; one left out is created off.
   * `selfServicePlanChange` is what lets customers switch plans within the group
   * from the customer portal — without it their plan-change links are rejected.
   *
   * @param params - Group creation parameters
   * @returns Created group entity
   *
   * @example
   * const { group } = await client.subscriptionProductGroups.create({
   *   storeId: "STO_xxx",
   *   name: "Pro Plans",
   *   rules: { sharedTrial: true, selfServicePlanChange: true },
   *   productIds: ["PROD_aaa", "PROD_bbb"],
   * });
   */
  async create(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("name", params.name);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product-group/create-group", params, options)
    );
  }
  /**
   * Update a subscription product group. `productIds` is a full replacement;
   * `rules` is merged switch by switch, so sending one switch leaves the other
   * at its stored value. The returned entity always carries both switches.
   *
   * @param params - Group update parameters
   * @returns Updated group entity
   *
   * @example
   * const { group } = await client.subscriptionProductGroups.update({
   *   id: "GRP_xxx",
   *   productIds: ["PROD_aaa", "PROD_bbb", "PROD_ccc"],
   * });
   *
   * @example
   * // Open self-service plan change; sharedTrial keeps whatever it was
   * const { group } = await client.subscriptionProductGroups.update({
   *   id: "GRP_xxx",
   *   rules: { selfServicePlanChange: true },
   * });
   */
  async update(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product-group/update-group", params, options)
    );
  }
  /**
   * Hard-delete a subscription product group.
   *
   * @param params - Group to delete
   * @returns Deleted group entity
   *
   * @example
   * const { group } = await client.subscriptionProductGroups.delete({ id: "GRP_xxx" });
   */
  async delete(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product-group/delete-group", params, options)
    );
  }
  /**
   * Publish a test-environment group to production (upsert).
   *
   * @param params - Group to publish
   * @returns Published group entity
   *
   * @example
   * const { group } = await client.subscriptionProductGroups.publish({ id: "GRP_xxx" });
   */
  async publish(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product-group/publish-group", params, options)
    );
  }
};
var SubscriptionProductsResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a subscription product with billing period and multi-currency pricing.
   *
   * @param params - Product creation parameters
   * @returns Created product detail
   *
   * @example
   * const { product } = await client.subscriptionProducts.create({
   *   storeId: "STO_xxx",
   *   name: "Pro Plan",
   *   billingPeriod: "monthly",
   *   prices: { USD: { amount: "9.99", taxCategory: "saas" } },
   * });
   */
  async create(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("name", params.name);
    validateEnum("billingPeriod", params.billingPeriod, ["weekly", "monthly", "quarterly", "yearly"]);
    validatePrices("prices", params.prices);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product/create-product", params, options)
    );
  }
  /**
   * Update a subscription product. Creates a new version; skips if unchanged.
   *
   * @param params - Product update parameters (only `id` is required)
   * @returns Updated product detail
   *
   * @example
   * // Update only the name
   * const { product } = await client.subscriptionProducts.update({
   *   id: "PROD_xxx",
   *   name: "Pro Plan v2",
   * });
   *
   * @example
   * // Update prices and billing period
   * const { product } = await client.subscriptionProducts.update({
   *   id: "PROD_xxx",
   *   billingPeriod: "yearly",
   *   prices: { USD: { amount: "99.00", taxCategory: "saas" } },
   * });
   */
  async update(params, options) {
    validateShortId("id", params.id, "PROD");
    if (params.name !== void 0) validateRequired("name", params.name);
    if (params.billingPeriod !== void 0)
      validateEnum("billingPeriod", params.billingPeriod, ["weekly", "monthly", "quarterly", "yearly"]);
    if (params.prices) validatePrices("prices", params.prices);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product/update-product", params, options)
    );
  }
  /**
   * Publish a subscription product's test version to production.
   *
   * @param params - Product to publish
   * @returns Published product detail
   *
   * @example
   * const { product } = await client.subscriptionProducts.publish({ id: "PROD_xxx" });
   */
  async publish(params, options) {
    validateShortId("id", params.id, "PROD");
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product/publish-product", params, options)
    );
  }
  /**
   * Update a subscription product's status (active/inactive).
   *
   * @param params - Status update parameters
   * @returns Updated product detail
   *
   * @example
   * const { product } = await client.subscriptionProducts.updateStatus({
   *   id: "PROD_xxx",
   *   status: ProductVersionStatus.Active,
   * });
   */
  async updateStatus(params, options) {
    validateShortId("id", params.id, "PROD");
    validateEnum("status", params.status, ["active", "inactive"]);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product/update-status", params, options)
    );
  }
};
var DEFAULT_TOLERANCE_MS = 45 * 60 * 1e3;
var DEFAULT_FUTURE_TOLERANCE_MS = 60 * 1e3;
var TEST_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxnmRY6yMMA3lVqmAU6ZG
b1sjL/+r/z6E+ZjkXaDAKiqOhk9rpazni0bNsGXwmftTPk9jy2wn+j6JHODD/WH/
SCnSfvKkLIjy4Hk7BuCgB174C0ydan7J+KgXLkOwgCAxxB68t2tezldwo74ZpXgn
F49opzMvQ9prEwIAWOE+kV9iK6gx/AckSMtHIHpUesoPDkldpmFHlB2qpf1vsFTZ
5kD6DmGl+2GIVK01aChy2lk8pLv0yUMu18v44sLkO5M44TkGPJD9qG09wrvVG2wp
OTVCn1n5pP8P+HRLcgzbUB3OlZVfdFurn6EZwtyL4ZD9kdkQ4EZE/9inKcp3c1h4
xwIDAQAB
-----END PUBLIC KEY-----`;
var PROD_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAz+xApdTIb4ua+DgZKQ54
iBsD82ybyhGCLRETONW4Jgbb3A8DUM1LqBk6r/CmTOCHqLalTQHNigvP3R5zkDNX
iRJz6gA4MJ/+8K0+mnEE2RISQzN+Qu65TNd6svb+INm/kMaftY4uIXr6y6kchtTJ
dwnQhcKdAL2v7h7IFnkVelQsKxDdb2PqX8xX/qwd01iXvMcpCCaXovUwZsxH2QN5
ZKBTseJivbhUeyJCco4fdUyxOMHe2ybCVhyvim2uxAl1nkvL5L8RCWMCAV55LLo0
9OhmLahz/DYNu13YLVP6dvIT09ZFBYU6Owj1NxdinTynlJCFS9VYwBgmftosSE1U
dwIDAQAB
-----END PUBLIC KEY-----`;
function parseSignatureHeader(header) {
  let t = "";
  let v1 = "";
  for (const pair of header.split(",")) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim();
    const value = pair.slice(eqIdx + 1).trim();
    if (key === "t") t = value;
    else if (key === "v1") v1 = value;
  }
  return { t, v1 };
}
async function rsaVerify(signatureInput, v1, publicKey) {
  const key = await crypto.subtle.importKey("spki", pemBytes(publicKey), {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"}, false, ["verify"]);
  const signature = Uint8Array.from(atob(v1), (character) => character.charCodeAt(0));
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, encoder.encode(signatureInput));
}
function resolveKeyForEnv(env, configKeys) {
  if (typeof configKeys === "string") {
    return normalizePublicKey(configKeys);
  }
  if (configKeys?.[env]) {
    return normalizePublicKey(configKeys[env]);
  }
  const envSpecific = env === "test" ? process.env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY : process.env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY;
  if (envSpecific) {
    return normalizePublicKey(envSpecific);
  }
  const generic = process.env.WAFFO_WEBHOOK_PUBLIC_KEY;
  if (generic) {
    return normalizePublicKey(generic);
  }
  return env === "test" ? TEST_PUBLIC_KEY : PROD_PUBLIC_KEY;
}
async function verifyWebhook(payload, signatureHeader, options) {
  if (!signatureHeader) {
    throw new Error("Missing X-Waffo-Signature header");
  }
  const { t, v1 } = parseSignatureHeader(signatureHeader);
  if (!t || !v1) {
    throw new Error("Malformed X-Waffo-Signature header: missing t or v1");
  }
  const toleranceMs = options?.toleranceMs ?? DEFAULT_TOLERANCE_MS;
  if (toleranceMs > 0) {
    const timestampMs = Number(t);
    if (Number.isNaN(timestampMs)) {
      throw new Error("Invalid timestamp in X-Waffo-Signature header");
    }
    const futureToleranceMs = options?.futureToleranceMs ?? DEFAULT_FUTURE_TOLERANCE_MS;
    const ageMs = Date.now() - timestampMs;
    if (ageMs > toleranceMs || ageMs < -futureToleranceMs) {
      throw new Error("Webhook timestamp outside tolerance window (possible replay attack)");
    }
  }
  const signatureInput = `${t}.${payload}`;
  const directKey = options?.publicKey;
  if (directKey) {
    const normalizedKey = normalizePublicKey(directKey);
    if (!await rsaVerify(signatureInput, v1, normalizedKey)) {
      throw new Error("Invalid webhook signature (custom key)");
    }
  } else {
    const configKeys = options?.publicKeys;
    const env = options?.environment;
    if (env === "test" || env === "prod") {
      const key = resolveKeyForEnv(env, configKeys);
      if (!await rsaVerify(signatureInput, v1, key)) {
        throw new Error(`Invalid webhook signature (${env} key)`);
      }
    } else {
      const prodKey = resolveKeyForEnv("prod", configKeys);
      if (!await rsaVerify(signatureInput, v1, prodKey)) {
        const testKey = resolveKeyForEnv("test", configKeys);
        if (!await rsaVerify(signatureInput, v1, testKey)) {
          throw new Error("Invalid webhook signature (tried both prod and test keys)");
        }
      }
    }
  }
  return JSON.parse(payload);
}
var WebhooksResource = class {
  /**
   * @param http - HTTP client (used for add/update/remove)
   * @param publicKeys - Optional config-level public key(s) from WaffoPancakeConfig
   */
  constructor(http, publicKeys) {
    this.http = http;
    this.publicKeys = publicKeys;
  }
  /**
   * Add a webhook endpoint to a store.
   *
   * @param params - Webhook configuration
   * @returns Created webhook entity
   *
   * @example
   * // HTTP webhook (RSA-signed envelope, default)
   * const { webhook } = await client.webhooks.add({
   *   storeId: "STO_xxx",
   *   channel: "http",
   *   url: "https://example.com/webhook",
   *   events: ["order.completed", "refund.succeeded"],
   *   testMode: false,
   * });
   *
   * @example
   * // Discord webhook (uses Discord embed format)
   * await client.webhooks.add({
   *   storeId: "STO_xxx",
   *   channel: "discord",
   *   url: "https://discord.com/api/webhooks/...",
   *   events: ["order.completed"],
   *   testMode: false,
   * });
   *
   * @example
   * // Telegram bot — chat_id goes in `secret`; URL is the bot's sendMessage endpoint
   * await client.webhooks.add({
   *   storeId: "STO_xxx",
   *   channel: "telegram",
   *   url: "https://api.telegram.org/bot123:ABC/sendMessage",
   *   events: ["order.completed"],
   *   testMode: false,
   *   secret: "8737101383",
   * });
   */
  async add(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("channel", params.channel);
    validateRequired("url", params.url);
    return unwrapAction(await this.http.post("/v1/actions/store/add-webhook", params, options));
  }
  /**
   * Update an existing webhook (only `url`, `events`, and `secret` are mutable).
   *
   * `channel` and `testMode` cannot be changed — remove the webhook and
   * re-add it instead. URL changes must remain on the same channel host
   * whitelist.
   *
   * @param params - Fields to update
   * @returns Updated webhook entity
   *
   * @example
   * await client.webhooks.update({
   *   id: "11111111-2222-3333-4444-555555555555",
   *   events: ["order.completed", "refund.succeeded", "subscription.canceled"],
   * });
   */
  async update(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(await this.http.post("/v1/actions/store/update-webhook", params, options));
  }
  /**
   * Hard-delete a webhook. Historical `webhook_deliveries` rows are retained
   * (with `storeWebhookId` set to null) for audit purposes.
   *
   * @param params - Webhook to remove
   * @returns The removed webhook entity (snapshot before deletion)
   *
   * @example
   * await client.webhooks.remove({ id: "11111111-..." });
   */
  async remove(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(await this.http.post("/v1/actions/store/remove-webhook", params, options));
  }
  /**
   * Verify and parse an incoming webhook event.
   *
   * Key resolution order:
   * 1. `options.publicKey` — per-call override (highest priority)
   * 2. `config.webhookPublicKey[env]` or `config.webhookPublicKey` (string)
   * 3. `WAFFO_WEBHOOK_{TEST|PROD}_PUBLIC_KEY` environment variable
   * 4. `WAFFO_WEBHOOK_PUBLIC_KEY` environment variable
   * 5. Built-in hardcoded key
   *
   * @param payload - Raw request body string (must be unparsed)
   * @param signatureHeader - Value of the `X-Waffo-Signature` header
   * @param options - Verification options (optional)
   * @returns Parsed webhook event
   * @throws Error if signature is invalid, header is malformed, or timestamp is stale
   *
   * @example
   * const event = client.webhooks.verify(rawBody, signatureHeader);
   *
   * @example
   * // Specify environment
   * const event = client.webhooks.verify(rawBody, sig, { environment: "test" });
   *
   * @example
   * // Per-call key override
   * const event = client.webhooks.verify(rawBody, sig, { publicKey: oneOffKey });
   */
  async verify(payload, signatureHeader, options) {
    const mergedOptions = {
      ...options,
      publicKeys: options?.publicKeys ?? this.publicKeys
    };
    return verifyWebhook(payload, signatureHeader, mergedOptions);
  }
};
var WaffoPancake = class {
  http;
  config;
  auth;
  stores;
  storeMerchants;
  onetimeProducts;
  subscriptionProducts;
  subscriptionProductGroups;
  coupons;
  promotionCodes;
  orders;
  checkout;
  graphql;
  webhooks;
  contentSafety;
  constructor(config) {
    validateShortId("merchantId", config.merchantId, "MER");
    this.config = config;
    this.http = new HttpClient(config);
    this.auth = new AuthResource(this.http);
    this.stores = new StoresResource(this.http);
    this.storeMerchants = new StoreMerchantsResource(this.http);
    this.onetimeProducts = new OnetimeProductsResource(this.http);
    this.subscriptionProducts = new SubscriptionProductsResource(this.http);
    this.subscriptionProductGroups = new SubscriptionProductGroupsResource(this.http);
    this.coupons = new CouponsResource(this.http);
    this.promotionCodes = new PromotionCodesResource(this.http);
    this.orders = new OrdersResource(this.http);
    this.checkout = new CheckoutResource(this.http);
    this.graphql = new GraphQLResource(this.http);
    this.webhooks = new WebhooksResource(this.http, config.webhookPublicKey);
    this.contentSafety = new ContentSafetyResource(this.http);
  }
  /**
   * Create a customer session for self-service operations.
   *
   * The returned session uses Bearer token authentication and provides
   * methods for order cancellation, subscription management, refund tickets,
   * and scoped GraphQL queries.
   *
   * Session tokens expire 5 minutes after issuance, so issue one right before
   * use rather than caching it.
   *
   * @param token - Session token from `client.auth.issueSessionToken()`
   * @param options - Per-session overrides
   * @returns A customer session with self-service methods
   * @throws {WaffoPancakeError} When no environment is available from either
   *   `options.environment` or `WaffoPancakeConfig.environment`
   *
   * @example
   * const { token } = await client.auth.issueSessionToken({
   *   storeId: "STO_xxx",
   *   buyerIdentity: "customer@example.com",
   * });
   * const customer = client.customer(token, { environment: "test" });
   * await customer.cancelSubscription({ orderId: "ORD_xxx" });
   *
   * @example
   * // Set the environment once on the client instead
   * const client = new WaffoPancake({ merchantId, privateKey, environment: "test" });
   * const customer = client.customer(token);
   */
  customer(token, options) {
    const environment = options?.environment ?? this.config.environment;
    if (environment === void 0) {
      throw new WaffoPancakeError(400, [
        {
          message: "Missing required field: environment \u2014 set it on the client config or pass client.customer(token, { environment: 'test' | 'prod' })",
          layer: "sdk"
        }
      ]);
    }
    validateEnum("environment", environment, ["test", "prod"]);
    const customerHttp = new CustomerHttpClient(token, environment, {
      baseUrl: this.config.baseUrl,
      fetch: this.config.fetch
    });
    return new CustomerSession(customerHttp);
  }
  /**
   * Create a customer session for self-service operations.
   *
   * @param token - Session token from `client.auth.issueSessionToken()`
   * @param options - Per-session overrides
   * @returns A customer session with self-service methods
   *
   * @example
   * ```typescript
   * const session = client.buyer(token); // prefer client.customer(token)
   * ```
   *
   * @deprecated Use {@link WaffoPancake.customer} instead.
   */
  buyer(token, options) {
    return this.customer(token, options);
  }
};

// waffo.mjs
var TEST_STORE = "STO_4A5pkiGWRQxnH2FAZZ9Kv6";
var TEST_PRODUCT = "PROD_1pVctsx7eRYnJFBNaCbYcE";
function response(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
async function recordSiteEvent(db, name, props, seed) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed));
    const id = "evt_" + Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
    await db.prepare(
      "INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(id, name, "/account", JSON.stringify(props), (/* @__PURE__ */ new Date()).toISOString()).run();
  } catch (error) {
    console.error("Unable to record payment site event", error);
  }
}
function paymentConfig(env, mode) {
  if (mode === "test" && env.WAFFO_ENV === "test") return { mode, store: TEST_STORE, product: TEST_PRODUCT, provider: "waffo-test" };
  if (mode === "prod" && env.WAFFO_ENV === "prod" && /^STO_[A-Za-z0-9]+$/.test(env.WAFFO_LIVE_STORE_ID || "")) {
    return { mode, store: env.WAFFO_LIVE_STORE_ID, product: env.WAFFO_LIVE_PRODUCT_ID, provider: "waffo-prod" };
  }
  return null;
}
function publicPaymentConfiguration(env, account) {
  const mode = env.WAFFO_ENV === "prod" ? "prod" : env.WAFFO_ENV === "test" ? "test" : "disabled";
  const config = paymentConfig(env, mode);
  const enabled = Boolean(config && env.ACCOUNTS_DB && env.WAFFO_MERCHANT_ID && env.WAFFO_PRIVATE_KEY && (mode === "test" || env.WAFFO_LIVE_CHECKOUT_ENABLED === "true" && /^PROD_[A-Za-z0-9]+$/.test(config.product || "") && config.product !== TEST_PRODUCT && (env.WAFFO_LIVE_CHECKOUT_OWNER_ONLY !== "true" || env.ADMIN_GOOGLE_SUB && account?.sub === env.ADMIN_GOOGLE_SUB)));
  return { mode, checkoutEnabled: enabled };
}
function createTestCheckout(request, env, account, clientOverride) {
  return createCheckout(request, env, account, "test", clientOverride);
}
function createLiveCheckout(request, env, account, clientOverride) {
  return createCheckout(request, env, account, "prod", clientOverride);
}
async function createCheckout(request, env, account, mode, clientOverride) {
  if (request.method !== "POST") return response({ error: "Method not allowed" }, 405);
  if (request.headers.get("Origin") !== new URL(request.url).origin) return response({ error: "Forbidden" }, 403);
  if (!account?.sub) return response({ error: "Sign in required" }, 401);
  const config = paymentConfig(env, mode);
  if (mode === "prod" && env.WAFFO_LIVE_CHECKOUT_OWNER_ONLY === "true" && (!env.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB)) return response({ error: "Checkout is not configured" }, 503);
  if (!config || !env.ACCOUNTS_DB || !env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY || mode === "prod" && (env.WAFFO_LIVE_CHECKOUT_ENABLED !== "true" || !/^PROD_[A-Za-z0-9]+$/.test(config.product || "") || config.product === TEST_PRODUCT)) {
    return response({ error: "Checkout is not configured" }, 503);
  }
  const orderId = crypto.randomUUID();
  const db = env.ACCOUNTS_DB;
  await db.prepare(
    `INSERT INTO orders (id, user_id, provider, currency, amount_minor, status)
     VALUES (?, ?, ?, 'USD', NULL, 'pending')`
  ).bind(orderId, account.sub, config.provider).run();
  try {
    const client = clientOverride || new WaffoPancake({ merchantId: env.WAFFO_MERCHANT_ID, privateKey: env.WAFFO_PRIVATE_KEY });
    const result = await client.checkout.createSession({
      productId: config.product,
      currency: "USD",
      orderMerchantExternalId: orderId,
      metadata: { localOrderId: orderId },
      successUrl: new URL("/account?payment=returned", request.url).href
    });
    const checkoutUrl = new URL(result.checkoutUrl);
    const allowedHosts = /* @__PURE__ */ new Set(["pancake.waffo.ai", "checkout.waffo.ai"]);
    if (checkoutUrl.protocol !== "https:" || !allowedHosts.has(checkoutUrl.hostname) || checkoutUrl.username || checkoutUrl.password || checkoutUrl.port) {
      throw new Error("Unexpected checkout URL");
    }
    await db.prepare("UPDATE orders SET checkout_session_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(result.sessionId, orderId).run();
    await recordSiteEvent(db, "checkout_started", { plan_id: config.product, offer_id: "support-project", order_id: orderId, provider: config.provider }, `checkout_started:${config.provider}:${orderId}`);
    return response({ checkoutUrl: checkoutUrl.href });
  } catch {
    await db.prepare("UPDATE orders SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").bind(orderId).run();
    return response({ error: "Unable to create checkout" }, 502);
  }
}
function receiveTestWebhook(request, env, verifier = verifyWebhook) {
  return receiveWebhook(request, env, "test", verifier);
}
function receiveLiveWebhook(request, env, verifier = verifyWebhook) {
  return receiveWebhook(request, env, "prod", verifier);
}
async function receiveWebhook(request, env, mode, verifier) {
  if (request.method !== "POST") return response({ error: "Method not allowed" }, 405);
  const config = paymentConfig(env, mode);
  if (!config || !env.ACCOUNTS_DB) return response({ error: "Webhook unavailable" }, 503);
  const signature = request.headers.get("X-Waffo-Signature");
  if (!signature) return response({ error: "Missing signature" }, 401);
  const body = await request.text();
  if (body.length > 262144) return response({ error: "Payload too large" }, 413);
  let event;
  try {
    event = await verifier(body, signature, { environment: mode });
  } catch {
    return response({ error: "Invalid signature" }, 401);
  }
  if (event.mode !== mode || event.storeId !== config.store || !event.eventType || !event.eventId) {
    return response({ error: "Invalid event scope" }, 403);
  }
  if (!["order.completed", "refund.succeeded"].includes(event.eventType)) return response({ received: true });
  const data = event.data || {};
  const orderId = data.orderMerchantExternalId || data.orderMetadata?.localOrderId;
  const isRefund = event.eventType === "refund.succeeded";
  const amount = isRefund ? data.refundedAmount : data.chargedAmount;
  if (!orderId || !data.orderId || data.currency !== "USD" || amount != null && !/^\d{1,9}(\.\d{1,2})?$/.test(amount)) {
    return response({ error: "Incomplete payment data" }, 400);
  }
  const order = await env.ACCOUNTS_DB.prepare("SELECT id, provider_order_id FROM orders WHERE id = ? AND provider = ?").bind(orderId, config.provider).first();
  if (!order) return response({ error: "Order not found" }, 503);
  if (order.provider_order_id && order.provider_order_id !== data.orderId) return response({ error: "Order mismatch" }, 409);
  if (isRefund && (!order.provider_order_id || amount == null)) return response({ error: "Refund requires completed order and amount" }, 503);
  const [whole, fraction = ""] = (amount || "").split(".");
  const amountMinor = amount == null ? null : Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  const record = env.ACCOUNTS_DB.prepare(
    "INSERT OR IGNORE INTO payment_events (provider, event_type, event_id, order_id, refunded_minor) VALUES (?, ?, ?, ?, ?)"
  ).bind(config.provider, event.eventType, event.eventId, orderId, isRefund ? amountMinor : null);
  const update = isRefund ? env.ACCOUNTS_DB.prepare(
    `UPDATE orders SET refunded_minor = (SELECT COALESCE(SUM(refunded_minor), 0) FROM payment_events WHERE order_id = ? AND provider = '${config.provider}' AND event_type = 'refund.succeeded'),
       status = CASE WHEN amount_minor IS NOT NULL AND amount_minor > 0 AND
         (SELECT COALESCE(SUM(refunded_minor), 0) FROM payment_events WHERE order_id = ? AND provider = '${config.provider}' AND event_type = 'refund.succeeded') >= amount_minor
         THEN 'refunded' ELSE status END, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND provider = '${config.provider}' AND provider_order_id = ?
         AND EXISTS (SELECT 1 FROM payment_events WHERE provider = '${config.provider}' AND event_type = ? AND event_id = ? AND order_id = ?)`
  ).bind(orderId, orderId, orderId, data.orderId, event.eventType, event.eventId, orderId) : env.ACCOUNTS_DB.prepare(
    `UPDATE orders SET provider_order_id = ?, amount_minor = ?, status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND provider = '${config.provider}' AND status IN ('pending', 'failed') AND (provider_order_id IS NULL OR provider_order_id = ?) AND EXISTS (SELECT 1 FROM payment_events WHERE provider = '${config.provider}' AND event_type = ? AND event_id = ? AND order_id = ?)`
  ).bind(data.orderId, amountMinor, orderId, data.orderId, event.eventType, event.eventId, orderId);
  await env.ACCOUNTS_DB.batch([record, update]);
  const amountProps = amountMinor == null ? {} : { amount_minor: amountMinor };
  if (isRefund) await recordSiteEvent(env.ACCOUNTS_DB, "refund", { order_id: orderId, provider: config.provider, ...amountProps }, `refund:${config.provider}:${event.eventId}`);
  else await recordSiteEvent(env.ACCOUNTS_DB, "purchase", { order_id: orderId, provider: config.provider, ...amountProps }, `purchase:${config.provider}:${event.eventId}`);
  return response({ received: true });
}

// cloud-voice.mjs
// Free cloud narration proxy. Text leaves the device only when the visitor explicitly picks a
// cloud voice; the browser never sees the upstream endpoint or its client token.
var CLOUD_TTS = {
  // Microsoft returns no audio to Cloudflare's egress while the same request works from a
  // residential IP, so this free proxy is switched off rather than shipped half-broken.
  // Flip to true only after a provider is verified working from the Worker.
  enabled: false,
  socket: "wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1",
  token: "6A5AA1D4EAFF4E9FB37E23D68491D6F4",
  version: "1-155.0.4283.45",
  format: "audio-24khz-48kbitrate-mono-mp3",
  maxChars: 1200,
  timeoutMs: 25e3
};
var cloudVoiceIndex = null;
async function cloudVoiceCatalog(env, origin) {
  if (cloudVoiceIndex) return cloudVoiceIndex;
  const response = await env.ASSETS.fetch(new Request(new URL("/cloud-voices.json", origin)));
  if (!response.ok) return null;
  const list = await response.json();
  cloudVoiceIndex = new Map(Array.isArray(list) ? list.map((entry) => [entry.id, entry]) : []);
  return cloudVoiceIndex;
}
async function cloudSignature() {
  const ticks = Math.floor(Date.now() / 1e3) + 11644473600;
  const rounded = ticks - ticks % 300;
  const stamp = String(rounded * 1e7);
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(stamp + CLOUD_TTS.token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}
function cloudEscape(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function cloudRate(value) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return "+0%";
  return (percent >= 0 ? "+" : "") + Math.max(-50, Math.min(100, Math.round(percent))) + "%";
}
async function cloudSpeak(text, voice, rate) {
  const signature = await cloudSignature();
  const target = CLOUD_TTS.socket + "?Ocp-Apim-Subscription-Key=" + CLOUD_TTS.token + "&Sec-MS-GEC=" + signature + "&Sec-MS-GEC-Version=" + CLOUD_TTS.version + "&ConnectionId=" + crypto.randomUUID();
  return await new Promise((resolve, reject) => {
    let socket;
    try {
      socket = new WebSocket(target);
    } catch (error) {
      reject(error);
      return;
    }
    const parts = [];
    let settled = false;
    const finish = (error, audio) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {}
      if (error) reject(error);
      else resolve(audio);
    };
    const timer = setTimeout(() => finish(Error("cloud_voice_timeout")), CLOUD_TTS.timeoutMs);
    const collect = () => {
      const size = parts.reduce((total, part) => total + part.length, 0);
      if (!size) return finish(Error("cloud_voice_empty"));
      const audio = new Uint8Array(size);
      let offset = 0;
      for (const part of parts) {
        audio.set(part, offset);
        offset += part.length;
      }
      finish(null, audio);
    };
    socket.addEventListener("open", () => {
      socket.send("X-Timestamp:" + (/* @__PURE__ */ new Date()).toISOString() + "\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n" + JSON.stringify({ context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: "false", wordBoundaryEnabled: "false" }, outputFormat: CLOUD_TTS.format } } } }));
      const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US"><voice name="${voice}"><prosody rate="${rate}">${cloudEscape(text)}</prosody></voice></speak>`;
      socket.send("X-RequestId:" + crypto.randomUUID() + "\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:" + (/* @__PURE__ */ new Date()).toISOString() + "\r\nPath:ssml\r\n\r\n" + ssml);
    });
    socket.addEventListener("message", (event) => {
      const data = event.data;
      if (typeof data === "string") {
        if (data.includes("Path:turn.end")) collect();
        return;
      }
      const bytes = new Uint8Array(data);
      if (bytes.length < 2) return;
      const headerLength = bytes[0] << 8 | bytes[1];
      if (bytes.length < 2 + headerLength) return;
      if (decoder.decode(bytes.subarray(2, 2 + headerLength)).includes("Path:audio")) parts.push(bytes.slice(2 + headerLength));
    });
    socket.addEventListener("error", () => finish(Error("cloud_voice_unavailable")));
    socket.addEventListener("close", () => finish(Error("cloud_voice_closed")));
  });
}
var cloudCalls = /* @__PURE__ */ new Map();
function cloudAllowed(key) {
  const now = Date.now();
  if (cloudCalls.size > 5e3) cloudCalls.clear();
  const slot = cloudCalls.get(key);
  if (!slot || now - slot.start > 6e4) {
    cloudCalls.set(key, { start: now, count: 1 });
    return true;
  }
  slot.count += 1;
  return slot.count <= 300;
}
async function handleCloudVoice(request, url, env) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (!CLOUD_TTS.enabled) return Response.json({ error: "cloud_voice_disabled" }, { status: 503, headers });
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  if (request.headers.get("Origin") !== url.origin) return Response.json({ error: "cross_site" }, { status: 403, headers });
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "bad_body" }, { status: 400, headers });
  }
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const voice = typeof body?.voice === "string" ? body.voice : "";
  if (!text) return Response.json({ error: "empty_text" }, { status: 400, headers });
  if (text.length > CLOUD_TTS.maxChars) return Response.json({ error: "text_too_long", max: CLOUD_TTS.maxChars }, { status: 413, headers });
  const catalog = await cloudVoiceCatalog(env, url.origin);
  if (!catalog || !catalog.has(voice)) return Response.json({ error: "unknown_voice" }, { status: 400, headers });
  if (!cloudAllowed(request.headers.get("CF-Connecting-IP") || "anonymous")) return Response.json({ error: "rate_limited" }, { status: 429, headers });
  try {
    const audio = await cloudSpeak(text, voice, cloudRate(body?.rate));
    return new Response(audio, { headers: { ...headers, "Content-Type": "audio/mpeg", "Content-Length": String(audio.length) } });
  } catch (error) {
    console.error("Cloud voice failed", error && error.message);
    return Response.json({ error: "cloud_voice_unavailable" }, { status: 502, headers });
  }
}
async function handleCloudVoiceCatalog(url, env) {
  if (!CLOUD_TTS.enabled) return Response.json({ error: "cloud_voice_disabled" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  const catalog = await cloudVoiceCatalog(env, url.origin);
  if (!catalog) return Response.json({ error: "catalog_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  return Response.json([...catalog.values()], { headers: { "Cache-Control": "public, max-age=86400" } });
}

// messages.mjs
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

async function handleGuestMessageRequest(request, env) {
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

async function handleAdminMessagesRequest(request, env, account) {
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

// worker.mjs
var SITE_EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
var SITE_EVENT_SID = /^[a-f0-9]{16}$/;
var SITE_EVENT_PROPS_KEY = /^[a-z][a-z0-9_]{0,39}$/;
var SITE_EVENT_WORKER_ONLY = /* @__PURE__ */ new Set(["purchase", "refund", "checkout_started", "checkout_completed"]);
var SITE_EVENT_BODY_LIMIT = 8192;
var SITE_EVENT_PROPS_LIMIT = 2048;
function siteEventJson(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}
function siteEventId() {
  return `evt_${Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
function siteEventProps(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kept = {};
  let count = 0;
  for (const [key, item] of Object.entries(value)) {
    if (count >= 12 || !SITE_EVENT_PROPS_KEY.test(key)) continue;
    if (typeof item === "string") {
      if (item.length > 200) continue;
      kept[key] = item;
      count += 1;
    } else if (typeof item === "number" && Number.isFinite(item)) {
      kept[key] = item;
      count += 1;
    } else if (typeof item === "boolean") {
      kept[key] = item;
      count += 1;
    }
  }
  const text = JSON.stringify(kept);
  return text.length <= SITE_EVENT_PROPS_LIMIT ? text : null;
}
function siteEventPath(value) {
  return typeof value === "string" ? value.slice(0, 512) : "";
}
// One browser event in, one contract row out; never a 404 for this route. The
// Worker's declared D1 binding is ACCOUNTS_DB; DB is used only when unbound.
async function receiveSiteEvent(request, env) {
  try {
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { "Allow": "POST", "Cache-Control": "no-store" } });
    }
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return siteEventJson({ error: "Forbidden" }, 403);
    const declared = Number(request.headers.get("Content-Length") || "0");
    if (Number.isFinite(declared) && declared > SITE_EVENT_BODY_LIMIT) return siteEventJson({ error: "Payload too large" }, 413);
    const body = await request.text();
    if (body.length > SITE_EVENT_BODY_LIMIT) return siteEventJson({ error: "Payload too large" }, 413);
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return siteEventJson({ error: "Invalid request" }, 400);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return siteEventJson({ error: "Invalid request" }, 400);
    const name = typeof payload.name === "string" ? payload.name : "";
    if (!SITE_EVENT_NAME.test(name)) return siteEventJson({ error: "Invalid event name" }, 400);
    if (SITE_EVENT_WORKER_ONLY.has(name)) return siteEventJson({ error: "Event is written by the payment Worker" }, 400);
    const path = siteEventPath(payload.path);
    if (!path) return siteEventJson({ error: "Invalid path" }, 400);
    const db = env.ACCOUNTS_DB || env.DB || Object.values(env).find(value => value && typeof value.prepare === "function" && typeof value.batch === "function");
    if (!db) return siteEventJson({ error: "Event record unavailable" }, 503);
    const sid = typeof payload.sid === "string" && SITE_EVENT_SID.test(payload.sid) ? payload.sid : null;
    const occurredAt = new Date().toISOString();
    const props = siteEventProps(payload.props);
    try {
      await db.prepare(
        "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(siteEventId(), name, path, props, occurredAt, sid).run();
    } catch (error) {
      // A record created before the visit column existed still takes the event.
      console.error("Retrying site event without sid", error);
      await db.prepare(
        "INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(siteEventId(), name, path, props, occurredAt).run();
    }
    return siteEventJson({ ok: true });
  } catch (error) {
    console.error("Unable to record site event", error);
    return siteEventJson({ error: "Event record unavailable" }, 503);
  }
}
async function readSiteSettings(request, env) {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { "Allow": "GET" } });
  const db = env.ACCOUNTS_DB || env.DB || Object.values(env).find(value => value && typeof value.prepare === "function" && typeof value.batch === "function");
  if (!db) return siteEventJson({ error: "Settings unavailable" }, 503);
  try {
    const row = await db.prepare("SELECT value FROM site_settings WHERE key = ?").bind("analyticsTags").first();
    return siteEventJson({ analyticsTags: row ? JSON.parse(row.value) : {} });
  } catch (error) {
    console.error("Unable to read site settings", error);
    return siteEventJson({ error: "Settings unavailable" }, 503);
  }
}
// failures.mjs
var GENERATION_FAILED_EVENT = "generation_failed";
var FAILURE_CODE = /^[a-z][a-z0-9_]{0,39}$/;
var FAILURE_PAGE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%?#\/-]{0,511}$/;
var FAILURE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
var FAILURE_DURATION_LIMIT = 7 * 24 * 60 * 60 * 1e3;
var FAILURE_LIMIT = 100;
function failureCode(value) {
  return typeof value === "string" && FAILURE_CODE.test(value) ? value : "unknown";
}
function failurePage(value, fallback = "") {
  for (const candidate of [value, fallback]) {
    if (typeof candidate !== "string") continue;
    const page = candidate.trim().slice(0, 512);
    if (FAILURE_PAGE.test(page)) return page;
  }
  return "/";
}
function failureDuration(value) {
  if (typeof value === "string" && /^\d{1,12}$/.test(value)) value = Number(value);
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0 || value > FAILURE_DURATION_LIMIT) return null;
  return Math.round(value);
}
function failureTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value);
  if (typeof value === "string" && FAILURE_TIMESTAMP.test(value)) return value;
  return null;
}
function readFailureProps(value) {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
async function listRecentFailures(env) {
  const db = env?.ACCOUNTS_DB || env?.DB;
  if (!db || typeof db.prepare !== "function") throw new Error("Failure storage unavailable");
  const result = await db.prepare(
    `SELECT id, path, props, occurred_at FROM shipsite_events
     WHERE name = ? ORDER BY occurred_at DESC, id DESC LIMIT ${FAILURE_LIMIT}`
  ).bind(GENERATION_FAILED_EVENT).all();
  const rows = Array.isArray(result?.results) ? result.results : [];
  return rows.map((row) => {
    const props = readFailureProps(row?.props);
    return {
      id: typeof row?.id === "string" ? row.id : "",
      createdAt: typeof row?.occurred_at === "string" ? row.occurred_at : "",
      page: failurePage(props.page, typeof row?.path === "string" ? row.path : ""),
      path: failureCode(props.path),
      format: failureCode(props.format),
      reason: failureCode(props.reason),
      step: failureCode(props.step),
      durationMs: failureDuration(props.durationMs ?? props.duration_ms)
    };
  });
}
async function handleAdminFailuresRequest(request, env, account) {
  const headers = { "Cache-Control": "no-store" };
  if (!account || typeof account.sub !== "string") {
    return Response.json({ error: "Sign in required" }, { status: 401, headers });
  }
  if (!env?.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  if (request.method !== "GET") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: { ...headers, Allow: "GET" } });
  }
  try {
    const failures = await listRecentFailures(env);
    return Response.json({ failures }, { headers });
  } catch (error) {
    console.error("Unable to list generation failures", error);
    return Response.json({ error: "Failures unavailable" }, { status: 503, headers });
  }
}
var EVENT_LIMIT = 200;
// Read-only view of the newest site events, for an administrator only. It is
// served as text/plain so it can be inspected from any browser without a
// rendering step, and it exposes nothing a visitor typed: the table stores a
// fixed name, a page path and allow-listed props.
async function handleAdminEventsRequest(request, env, account) {
  const headers = { "Cache-Control": "no-store" };
  if (!account || typeof account.sub !== "string") {
    return new Response("Sign in required", { status: 401, headers });
  }
  if (!env?.ADMIN_GOOGLE_SUB || account.sub !== env.ADMIN_GOOGLE_SUB) {
    return new Response("Forbidden", { status: 403, headers });
  }
  if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405, headers: { ...headers, Allow: "GET" } });
  }
  const db = env.ACCOUNTS_DB || env.DB;
  if (!db || typeof db.prepare !== "function") {
    return new Response("Event record unavailable", { status: 503, headers });
  }
  const requested = Number(new URL(request.url).searchParams.get("limit"));
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(EVENT_LIMIT, Math.trunc(requested)) : 50;
  try {
    const result = await db.prepare(
      `SELECT name, path, props, occurred_at FROM shipsite_events ORDER BY occurred_at DESC, id DESC LIMIT ${limit}`
    ).all();
    const rows = Array.isArray(result?.results) ? result.results : [];
    const lines = rows.map((row) => [row?.occurred_at || "", row?.name || "", row?.path || "", row?.props || ""].map((cell) => String(cell).replace(/\s+/g, " ").slice(0, 300)).join("\t"));
    const header = "occurred_at\tname\tpath\tprops";
    return new Response([header, ...lines].join("\n") + "\n", { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
  } catch (error) {
    console.error("Unable to list site events", error);
    return new Response("Event record unavailable", { status: 503, headers });
  }
}
var worker_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/audiobook-maker" || url.pathname === "/audiobook-maker/" || url.pathname === "/audiobook-maker.html") return Response.redirect(new URL("/", url).toString(), 301);
    if (url.pathname === "/api/_site/settings") return readSiteSettings(request, env);
    if (url.pathname === "/api/tts/edge") return handleCloudVoice(request, url, env);
    if (url.pathname === "/api/tts/voices") return handleCloudVoiceCatalog(url, env);
    if (url.pathname === "/api/_site/events") return receiveSiteEvent(request, env);
    if (url.pathname === "/api/messages") return handleGuestMessageRequest(request, env);
    if (url.pathname === "/api/test/waffo/webhook") return receiveTestWebhook(request, env);
    if (url.pathname === "/api/waffo/webhook") return url.origin === env.AUTH_ORIGIN ? receiveLiveWebhook(request, env) : Response.json({ error: "Webhook unavailable" }, { status: 503 });
    if (url.pathname.startsWith("/api/account/") || url.pathname.startsWith("/api/admin/") || url.pathname === "/api/test/waffo/checkout" || url.pathname === "/api/waffo/checkout") {
      if (url.origin !== env.AUTH_ORIGIN || !env.AUTH_SESSION_SECRET || !env.ACCOUNTS_DB) {
        return Response.json({ error: "Account service unavailable" }, { status: 503 });
      }
      const account = await sessionAccount(request, env.AUTH_SESSION_SECRET);
      if (url.pathname === "/api/account/payment-config") {
        if (request.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405, headers: { "Cache-Control": "no-store" } });
        if (!account) return Response.json({ error: "Sign in required" }, { status: 401, headers: { "Cache-Control": "no-store" } });
        return Response.json(publicPaymentConfiguration(env, account), { headers: { "Cache-Control": "no-store" } });
      }
      if (url.pathname === "/api/test/waffo/checkout") {
        if (account) await saveSignedInUser(env.ACCOUNTS_DB, account);
        return createTestCheckout(request, env, account);
      }
      if (url.pathname === "/api/waffo/checkout") {
        if (account) await saveSignedInUser(env.ACCOUNTS_DB, account);
        return createLiveCheckout(request, env, account);
      }
      if (url.pathname === "/api/admin/messages") {
        return handleAdminMessagesRequest(request, env, account);
      }
      if (url.pathname === "/api/admin/failures") {
        return handleAdminFailuresRequest(request, env, account);
      }
      if (url.pathname === "/api/admin/events") {
        return handleAdminEventsRequest(request, env, account);
      }
      return handleAccountRequest(request, env, account);
    }
    const result = await auth_default.fetch(request, env);
    if (url.pathname === "/api/auth/callback" && env.ACCOUNTS_DB && env.AUTH_SESSION_SECRET) {
      const cookie2 = result.headers.get("Set-Cookie") || "";
      const session2 = cookie2.match(/__Host-audiobook-session=([^;,]+)/);
      if (session2) {
        const sessionRequest = new Request(url.origin, { headers: { Cookie: `__Host-audiobook-session=${session2[1]}` } });
        const account = await sessionAccount(sessionRequest, env.AUTH_SESSION_SECRET);
        if (account) {
          try {
            await saveSignedInUser(env.ACCOUNTS_DB, account);
          } catch (error) {
            console.error("Unable to save authenticated account", error);
          }
        }
      }
    }
    return result;
  }
};
export {
  worker_default as default
};

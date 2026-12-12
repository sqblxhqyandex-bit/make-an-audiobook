/* The site's single analytics loader — one component, mounted once per page.
 *
 * It renders nothing (every entry point returns null); its one effect appends
 * the owner's tags to document.head. Every tracker id comes from the owner's
 * settings in lib/site-config.json, key analyticsTags, so this file names no
 * address but the vendor URLs it appends, and an id the owner changes in the
 * settings needs no code change here. The effect runs on the production build
 * only: it obeys the build environment the build stamps on this script tag
 * (data-site-build-env) or publishes as window.__SITE_BUILD_ENV, and when the
 * page carries no build signal at all it loads only on the site's own domain,
 * so a preview gets nothing. Each vendor's bootstrap below is ordinary code,
 * never injected script text.
 */
(function () {
  'use strict';

  var PRODUCTION_HOST = 'makeanaudiobook.com';
  var GA4_SRC = 'https://www.googletagmanager.com/gtag/js';
  var GTM_SRC = 'https://www.googletagmanager.com/gtm.js';
  var CLARITY_SRC = 'https://www.clarity.ms/tag/';
  var CLOUDFLARE_SRC = 'https://static.cloudflareinsights.com/beacon.min.js';

  var installed = false; // the configured tags are appended once per page load
  var loaded = {};       // one script element per vendor, however often we are called

  function buildEnv() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return '';
    var env = '';
    try {
      if (typeof window.__SITE_BUILD_ENV === 'string') env = window.__SITE_BUILD_ENV.trim().toLowerCase();
    } catch (error) { env = ''; }
    if (env) return env;
    try {
      var tag = document.querySelector('script[data-site-build-env]');
      if (tag) env = String(tag.getAttribute('data-site-build-env') || '').trim().toLowerCase();
    } catch (error) { env = ''; }
    return env;
  }

  function onOwnHost() {
    var host = '';
    try { host = String(window.location.hostname || '').toLowerCase(); } catch (error) { host = ''; }
    return host === PRODUCTION_HOST || host === 'www.' + PRODUCTION_HOST;
  }

  // A build signal wins: a preview build loads nothing, whatever host serves it.
  function canLoadAnalytics() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    var env = buildEnv();
    if (env) return env === 'production';
    return onOwnHost();
  }

  // The settings arrive either from the page (window.__SITE_CONFIG, set by the
  // build-injected settings block or handed in by the page) or from the block
  // the build publishes as <script type="application/json" id="site-config">.
  function readSiteConfig() {
    if (typeof window === 'undefined') return null;
    try {
      if (window.__SITE_CONFIG && typeof window.__SITE_CONFIG === 'object') return window.__SITE_CONFIG;
    } catch (error) { /* fall through to the page's settings block */ }
    try {
      var block = document.getElementById('site-config');
      if (block) {
        var parsed = JSON.parse(block.textContent || '');
        if (parsed && typeof parsed === 'object') {
          window.__SITE_CONFIG = parsed;
          return parsed;
        }
      }
    } catch (error) { /* a broken settings block loads nothing */ }
    return null;
  }

  function inject(key, src, attributes, defer) {
    if (loaded[key]) return null;
    loaded[key] = true;
    var script = document.createElement('script');
    if (defer) script.defer = true;
    else script.async = true;
    script.src = src;
    if (attributes) {
      Object.keys(attributes).forEach(function (name) {
        script.setAttribute(name, attributes[name]);
      });
    }
    (document.head || document.documentElement).appendChild(script);
    return script;
  }

  function loadGa4(measurementId) {
    if (loaded.ga4) return;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', measurementId);
    inject('ga4', GA4_SRC + '?id=' + encodeURIComponent(measurementId));
  }

  function loadClarity(projectId) {
    if (loaded.clarity) return;
    window.clarity = window.clarity || function () {
      (window.clarity.q = window.clarity.q || []).push(arguments);
    };
    inject('clarity', CLARITY_SRC + encodeURIComponent(projectId));
  }

  function loadGtm(containerId) {
    if (loaded.gtm) return;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    inject('gtm', GTM_SRC + '?id=' + encodeURIComponent(containerId));
  }

  function loadCloudflare(token) {
    if (loaded.cloudflare) return;
    inject('cloudflare', CLOUDFLARE_SRC, { 'data-cf-beacon': JSON.stringify({ token: token }) }, true);
  }

  function loadPlausible(plausible) {
    if (loaded.plausible) return;
    if (!plausible || typeof plausible.src !== 'string' || !plausible.src) return;
    var attributes = {};
    if (plausible.domain) attributes['data-domain'] = plausible.domain;
    inject('plausible', plausible.src, attributes, true);
  }

  // Appends each tag the settings name, and only those.
  function install(siteConfig) {
    if (installed) return null;
    if (!siteConfig || typeof siteConfig !== 'object') return null;
    var analyticsTags = siteConfig.analyticsTags;
    if (!analyticsTags || typeof analyticsTags !== 'object') return null;
    installed = true;
    if (analyticsTags.ga4) loadGa4(String(analyticsTags.ga4));
    if (analyticsTags.clarity) loadClarity(String(analyticsTags.clarity));
    if (analyticsTags.gtm) loadGtm(String(analyticsTags.gtm));
    if (analyticsTags.cloudflare) loadCloudflare(String(analyticsTags.cloudflare));
    loadPlausible(analyticsTags.plausible);
    return null;
  }

  // The component's effect: renders nothing, and takes the settings either from
  // the caller or from the page. Safe to call twice by accident.
  function initAnalytics(siteConfig) {
    if (installed) return null;
    if (!canLoadAnalytics()) return null;
    var config = siteConfig || readSiteConfig();
    if (!config) return null;
    return install(config);
  }

  window.initAnalytics = initAnalytics;

  // The build inlines the owner's settings into every page. A deployment that
  // publishes the files exactly as they sit in the repository carries no such
  // block, so the loader reads the same settings from the published file.
  function fetchSiteConfig() {
    if (typeof fetch !== 'function') return null;
    return fetch('/lib/site-config.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (parsed) {
        if (!parsed || typeof parsed !== 'object' || !parsed.analyticsTags) return null;
        window.__SITE_CONFIG = parsed;
        return parsed;
      })
      .catch(function () { return null; });
  }

  function autoInit() {
    if (installed) return;
    var config = readSiteConfig();
    if (config) {
      initAnalytics(config);
      return;
    }
    if (!canLoadAnalytics()) return;
    var pending = fetchSiteConfig();
    if (!pending || typeof pending.then !== 'function') return;
    pending.then(function (fetched) {
      if (fetched) install(fetched);
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', autoInit, { once: true });
    } else {
      autoInit();
    }
  }
})();

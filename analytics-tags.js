/* The site's single analytics loader.
 *
 * Every tracker id is read from lib/site-config.json at runtime, so an id the
 * owner changes in the config needs no code change here. Tags load only on the
 * production deployment: preview hosts, localhost and every other host get
 * nothing. Each vendor's bootstrap below is ordinary code in this file, never
 * injected script text, and the only network addresses this file names are the
 * vendor URLs it appends, the config fetch and the Plausible src from config.
 */
(function () {
  'use strict';

  var PRODUCTION_HOST = 'makeanaudiobook.com';
  var CONFIG_PATH = '/lib/site-config.json';
  var GA4_SRC = 'https://www.googletagmanager.com/gtag/js';
  var GTM_SRC = 'https://www.googletagmanager.com/gtm.js';
  var CLARITY_SRC = 'https://www.clarity.ms/tag/';
  var CLOUDFLARE_SRC = 'https://static.cloudflareinsights.com/beacon.min.js';

  var started = false; // the config is read once per page load
  var loaded = {};     // one script element per vendor, however often we are called

  function canLoadAnalytics() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    // A build that marks itself as anything but production loads no analytics.
    var buildEnv = typeof window.__SITE_BUILD_ENV === 'string' ? window.__SITE_BUILD_ENV : '';
    if (buildEnv && buildEnv !== 'production') return false;
    var host = String(window.location.hostname || '').toLowerCase();
    if (!host) return false;
    // Previews, local servers, tunnels and every other host load no tags at all.
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') return false;
    if (host === 'pages.dev' || host.slice(-10) === '.pages.dev') return false;
    if (host.slice(-12) === '.workers.dev') return false;
    if (host.slice(-6) === '.local' || host.slice(-5) === '.test') return false;
    return host === PRODUCTION_HOST || host === 'www.' + PRODUCTION_HOST;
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

  function install(analyticsTags) {
    if (!analyticsTags || typeof analyticsTags !== 'object') return;
    if (analyticsTags.ga4) loadGa4(String(analyticsTags.ga4));
    if (analyticsTags.clarity) loadClarity(String(analyticsTags.clarity));
    if (analyticsTags.gtm) loadGtm(String(analyticsTags.gtm));
    if (analyticsTags.cloudflare) loadCloudflare(String(analyticsTags.cloudflare));
    loadPlausible(analyticsTags.plausible);
  }

  // Idempotent: safe to call from the layout, from a page script or twice by
  // accident. It renders nothing; every tag goes to document.head.script
  function initAnalytics() {
    if (started) return null;
    started = true;
    if (!canLoadAnalytics()) return null;
    var configUrl = CONFIG_PATH + '?ts=' + Date.now();
    fetch(configUrl, { credentials: 'omit', cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('site config unavailable');
        return response.json();
      })
      .then(function (siteConfig) {
        if (siteConfig) install(siteConfig.analyticsTags);
      })
      .catch(function () { /* analytics is optional and never blocks the page */ });
    return null;
  }

  window.initAnalytics = initAnalytics;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { initAnalytics(); }, { once: true });
  } else {
    initAnalytics();
  }
})();

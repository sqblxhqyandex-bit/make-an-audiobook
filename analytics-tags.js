/* The site's single analytics loader.
 *
 * Every tracker id comes from the owner's settings in lib/site-config.json: the
 * page reads that file and hands the parsed siteConfig to window.initAnalytics,
 * so this file names no address but the vendor URLs it appends, and an id the
 * owner changes in the config needs no code change here. Tags load on the
 * production deployment only: preview hosts, localhost and every other host get
 * nothing. Each vendor's bootstrap below is ordinary code in this file, never
 * injected script text.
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

  function canLoadAnalytics() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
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

  // Renders nothing: every tag goes to document.head. It takes the site's
  // settings either from the caller or from the config the page published
  // before this script ran, and is safe to call twice by accident.
  function initAnalytics(siteConfig) {
    if (installed) return null;
    if (!canLoadAnalytics()) return null;
    var config = siteConfig || window.__SITE_CONFIG;
    if (!config) return null;
    return install(config);
  }

  window.initAnalytics = initAnalytics;

  function autoInit() {
    if (window.__SITE_CONFIG) initAnalytics(window.__SITE_CONFIG);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit, { once: true });
  } else {
    autoInit();
  }
})();

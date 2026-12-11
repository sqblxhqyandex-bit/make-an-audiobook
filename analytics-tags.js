/* Single analytics loader for the live site, read from lib/site-config.json
   at runtime. Nothing loads on preview hosts or localhost, and no vendor id is
   written into this file. Every network address here is an analytics vendor
   endpoint or the same-origin config fetch; the Plausible source comes from
   the config. */
(function () {
  'use strict';

  var PRODUCTION_HOST = 'makeanaudiobook.com';
  var PRODUCTION_WWW = 'www.makeanaudiobook.com';
  var CONFIG_PATH = '/lib/site-config.json';
  var GA4_SRC = 'https://www.googletagmanager.com/gtag/js';
  var GTM_SRC = 'https://www.googletagmanager.com/gtm.js';
  var CLARITY_SRC = 'https://www.clarity.ms/tag/';
  var CLOUDFLARE_SRC = 'https://static.cloudflareinsights.com/beacon.min.js';

  var started = false;   // initAnalytics() runs at most once
  var injected = {};     // each vendor tag is appended at most once

  function isPreviewHost(host) {
    return !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === 'pages.dev' ||
      host.slice(-9) === '.pages.dev' ||
      host.slice(-6) === '.local' ||
      host.slice(-5) === '.test' ||
      host.slice(-12) === '.workers.dev';
  }

  function isProduction() {
    var host;
    try { host = String(location.hostname || '').toLowerCase(); } catch (e) { return false; }
    if (isPreviewHost(host)) return false;
    if (host === PRODUCTION_HOST || host === PRODUCTION_WWW) return true;
    var marker = '';
    try {
      marker = document.documentElement.getAttribute('data-build-env') ||
        window.__SHIPSITE_BUILD_ENV__ || '';
    } catch (e) { marker = ''; }
    return String(marker).toLowerCase() === 'production';
  }

  function appendScript(key, src, attributes, useDefer) {
    if (injected[key]) return null;
    injected[key] = true;
    var script = document.createElement('script');
    if (useDefer) { script.defer = true; } else { script.async = true; }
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
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', measurementId);
    appendScript('ga4', GA4_SRC + '?id=' + encodeURIComponent(measurementId));
  }

  function loadClarity(projectId) {
    window.clarity = window.clarity || function () {
      (window.clarity.q = window.clarity.q || []).push(arguments);
    };
    appendScript('clarity', CLARITY_SRC + encodeURIComponent(projectId));
  }

  function loadGtm(containerId) {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    appendScript('gtm', GTM_SRC + '?id=' + encodeURIComponent(containerId));
  }

  function loadCloudflare(token) {
    appendScript('cloudflare', CLOUDFLARE_SRC,
      { 'data-cf-beacon': JSON.stringify({ token: token }) }, true);
  }

  function loadPlausible(plausible) {
    if (!plausible || !plausible.src) return;
    var attributes = {};
    if (plausible.domain) attributes['data-domain'] = plausible.domain;
    appendScript('plausible', String(plausible.src), attributes, true);
  }

  function install(analyticsTags) {
    if (!analyticsTags || typeof analyticsTags !== 'object') return;
    if (analyticsTags.ga4) loadGa4(analyticsTags.ga4);
    if (analyticsTags.clarity) loadClarity(analyticsTags.clarity);
    if (analyticsTags.gtm) loadGtm(analyticsTags.gtm);
    if (analyticsTags.cloudflare) loadCloudflare(analyticsTags.cloudflare);
    if (analyticsTags.plausible && analyticsTags.plausible.src) loadPlausible(analyticsTags.plausible);
  }

  function initAnalytics() {
    if (started) return null;
    if (!isProduction()) return null;
    started = true;
    fetch(CONFIG_PATH, { credentials: 'omit', cache: 'no-store' })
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
    document.addEventListener('DOMContentLoaded', initAnalytics, { once: true });
  } else {
    initAnalytics();
  }
})();

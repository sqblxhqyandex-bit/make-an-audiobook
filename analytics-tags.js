/* Analytics tags for the live site, read from lib/site-config.json at runtime.
   Nothing loads on preview hosts, and no vendor id is written into this file. */
(function () {
  'use strict';

  var PRODUCTION_HOST = 'makeanaudiobook.com';
  var CONFIG_PATH = '/lib/site-config.json';
  var GA4_SRC = 'https://www.googletagmanager.com/gtag/js';
  var GTM_SRC = 'https://www.googletagmanager.com/gtm.js';
  var CLARITY_SRC = 'https://www.clarity.ms/tag/';
  var CLOUDFLARE_SRC = 'https://static.cloudflareinsights.com/beacon.min.js';

  function canLoadAnalytics() {
    var host = String(location.hostname || '').toLowerCase();
    // Previews (*.pages.dev), local servers and every other host load no tags at all.
    if (!host || host === 'pages.dev' || host.endsWith('.pages.dev')) return false;
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') return false;
    if (host.endsWith('.local') || host.endsWith('.test') || host.endsWith('.workers.dev')) return false;
    return host === PRODUCTION_HOST;
  }

  function appendScript(src, attributes) {
    var script = document.createElement('script');
    script.async = true;
    script.src = src;
    if (attributes) {
      Object.keys(attributes).forEach(function (name) {
        script.setAttribute(name, attributes[name]);
      });
    }
    document.head.appendChild(script);
    return script;
  }

  function loadGa4(measurementId) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', measurementId);
    appendScript(GA4_SRC + '?id=' + encodeURIComponent(measurementId));
  }

  function loadClarity(projectId) {
    window.clarity = window.clarity || function () {
      (window.clarity.q = window.clarity.q || []).push(arguments);
    };
    appendScript(CLARITY_SRC + encodeURIComponent(projectId));
  }

  function loadGtm(containerId) {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    appendScript(GTM_SRC + '?id=' + encodeURIComponent(containerId));
  }

  function loadCloudflare(token) {
    appendScript(CLOUDFLARE_SRC, { 'data-cf-beacon': JSON.stringify({ token: token }) }).defer = true;
  }

  function loadPlausible(plausible) {
    if (!plausible || !plausible.src) return;
    var attributes = {};
    if (plausible.domain) attributes['data-domain'] = plausible.domain;
    appendScript(plausible.src, attributes).defer = true;
  }

  function install(analyticsTags) {
    if (!analyticsTags || typeof analyticsTags !== 'object') return;
    // lib/site-config.json is the single home of these ids; expose what was read.
    window.ShipsiteAnalyticsTags = analyticsTags;
    if (analyticsTags.ga4) loadGa4(analyticsTags.ga4);
    if (analyticsTags.clarity) loadClarity(analyticsTags.clarity);
    if (analyticsTags.gtm) loadGtm(analyticsTags.gtm);
    if (analyticsTags.cloudflare) loadCloudflare(analyticsTags.cloudflare);
    loadPlausible(analyticsTags.plausible);
  }

  function start() {
    if (!canLoadAnalytics()) return;
    fetch(CONFIG_PATH, { credentials: 'omit', cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('site config unavailable');
        return response.json();
      })
      .then(function (siteConfig) {
        if (siteConfig) install(siteConfig.analyticsTags);
      })
      .catch(function () { /* analytics is optional and never blocks the page */ });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();

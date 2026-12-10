/* Owner-configured analytics tags and fixed site events; no book content or identity. */
(() => {
  'use strict';
  if (window.__shipsiteAnalytics) return;
  window.__shipsiteAnalytics = true;

  const safe = (fn) => { try { return fn(); } catch { return void 0; } };
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const record = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

  // The delivery Worker writes the owner's public analyticsTags onto this loader
  // element for production builds only. Without that element no vendor tag is
  // created, so previews and unset deployments stay unmeasured.
  const loader = document.querySelector('script[data-analytics-tags]');
  const analyticsTags = safe(() => JSON.parse(loader.dataset.analyticsTags));

  function appendScript(src, attributes) {
    if (!src) return;
    const node = document.createElement('script');
    node.async = true;
    node.src = src;
    for (const [name, value] of Object.entries(attributes || {})) node.setAttribute(name, value);
    document.head.appendChild(node);
  }

  function loadAnalyticsTags(tags) {
    if (!record(tags)) return;
    const ga4 = text(tags.ga4);
    const gtm = text(tags.gtm);
    const clarity = text(tags.clarity);
    const cloudflare = text(tags.cloudflare);
    const plausible = record(tags.plausible) ? tags.plausible : {};
    if (ga4) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', ga4);
      appendScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ga4));
    }
    if (clarity) {
      window.clarity = window.clarity || function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
      appendScript('https://www.clarity.ms/tag/' + encodeURIComponent(clarity));
    }
    if (gtm) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
      appendScript('https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(gtm));
    }
    if (cloudflare) {
      appendScript('https://static.cloudflareinsights.com/beacon.min.js', { 'data-cf-beacon': JSON.stringify({ token: cloudflare }) });
    }
    const plausibleSource = text(plausible.src);
    const plausibleDomain = text(plausible.domain);
    if (plausibleSource && plausibleDomain) appendScript(plausibleSource, { 'data-domain': plausibleDomain });
  }

  safe(() => loadAnalyticsTags(analyticsTags));

  const settings = document.querySelector('[data-analytics-config]');
  const button = settings ? settings.querySelector('[data-consent="analytics"]') : null;
  const decline = settings ? settings.querySelector('[data-consent="decline"]') : null;
  const isBanner = Boolean(settings && settings.classList.contains('consent-bar'));
  const consentKey = 'audiobook-analytics-consent';
  const actions = new Set(['import_succeeded','import_failed','text_paste_succeeded','text_paste_failed','chapters_confirmed','voice_preview_played','text_preview_played','generation_started','generation_succeeded','generation_failed','generation_canceled','download_clicked','sample_download_clicked','pp_v1_view','pp_v1_entry_done','pp_v1_entry_footer','pp_v1_voice_seen','pp_v1_voice_open','pp_v1_voice_p1','pp_v1_voice_p2','pp_v1_voice_p3','pp_v1_voice_none','pp_v1_cast_seen','pp_v1_cast_open','pp_v1_cast_p1','pp_v1_cast_p2','pp_v1_cast_p3','pp_v1_cast_none','pp_v1_bundle_seen','pp_v1_bundle_open','pp_v1_bundle_p1','pp_v1_bundle_p2','pp_v1_bundle_p3','pp_v1_bundle_none','pp_v1_cloud_seen','pp_v1_cloud_open','pp_v1_cloud_p1','pp_v1_cloud_p2','pp_v1_cloud_p3','pp_v1_cloud_none','pp_v1_text_seen','pp_v1_text_open','pp_v1_text_p1','pp_v1_text_p2','pp_v1_text_p3','pp_v1_text_none','pp_v1_translate_seen','pp_v1_translate_open','pp_v1_translate_p1','pp_v1_translate_p2','pp_v1_translate_p3','pp_v1_translate_none']);
  let allowed = false;

  const read = () => safe(() => localStorage.getItem(consentKey)) === 'yes';

  function forward(name) {
    safe(() => window.gtag && window.gtag('event', name));
    safe(() => window.plausible && window.plausible(name));
    safe(() => {
      if (!window.clarity) return;
      window.clarity('event', name);
      window.clarity('set', 'funnel_step', name);
    });
  }

  // Anonymous event record: one POST per real interaction, best effort, never on load.
  const siteEventId = () => 'evt_' + Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  function siteEvent(name, props) {
    if (!allowed) return;
    safe(() => {
      const body = { id: siteEventId(), name, path: location.pathname, props: props && typeof props === 'object' ? props : {}, occurred_at: new Date().toISOString(), sid: '' };
      fetch('/api/_site/events', { method: 'POST', mode: 'same-origin', credentials: 'omit', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then((response) => { response.body?.cancel().catch(() => {}); })
        .catch(() => {});
    });
  }
  window.trackAudiobookEvent = (name) => {
    if (!allowed || !actions.has(name)) return;
    safe(() => siteEvent(name));
    safe(() => forward(name));
  };

  function setBar(open) {
    if (!isBanner || !settings) return;
    settings.hidden = !open;
    document.body.classList.toggle('consent-open', open);
  }
  function update(value) {
    allowed = value;
    if (button) {
      button.textContent = allowed ? 'Turn off analytics' : 'Allow analytics';
      button.setAttribute('aria-pressed', String(allowed));
    }
  }

  button?.addEventListener('click', () => { safe(() => localStorage.setItem(consentKey, allowed ? 'no' : 'yes')); update(!allowed); setBar(false); });
  decline?.addEventListener('click', () => { safe(() => localStorage.setItem(consentKey, 'no')); update(false); setBar(false); });
  for (const opener of document.querySelectorAll('[data-consent-open]')) opener.addEventListener('click', (event) => { event.preventDefault(); setBar(true); safe(() => button?.focus()); });
  window.addEventListener('storage', (event) => { if (event.key === consentKey || event.key === null) update(read()); });

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null; if (!target) return;
    if (target.closest('a#export-link')) safe(() => window.trackAudiobookEvent('download_clicked'));
    if (target.closest('a[href="/samples/epub-audiobook.zip"]')) safe(() => window.trackAudiobookEvent('sample_download_clicked'));
  }, true);
  document.addEventListener('play', (event) => {
    const id = event.target instanceof HTMLElement ? event.target.id : '';
    if (id === 'voice-preview') safe(() => window.trackAudiobookEvent('voice_preview_played'));
    if (id === 'book-preview') safe(() => window.trackAudiobookEvent('text_preview_played'));
  }, true);

  window.AudiobookAnalytics = { state: () => ({ allowed, tagsLoaded: Boolean(analyticsTags), frameMounted: false, frameReady: false, clarityStarted: false, clarityReady: false, clarityPending: false }) };
  update(read());
  if (isBanner && safe(() => localStorage.getItem(consentKey)) === null) setBar(true);

  // Fixed, optional pricing-preview entry events; never interrupt a conversion.
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('[data-pricing-entry]');
    if (!link) return;
    const name = link.dataset.pricingEntry === 'done' ? 'pp_v1_entry_done' : link.dataset.pricingEntry === 'footer' ? 'pp_v1_entry_footer' : '';
    if (name) { try { window.trackAudiobookEvent?.(name); } catch {} }
  });
})();

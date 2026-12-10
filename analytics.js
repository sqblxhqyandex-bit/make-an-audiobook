/* The Worker supplies public settings on this script on the live site only. */
(() => {
  'use strict';
  const payload = document.currentScript?.dataset.siteConfig;
  if (!payload || window.AudiobookAnalytics) return;
  let siteConfig;
  try { siteConfig = JSON.parse(decodeURIComponent(payload)); } catch { return; }
  const tags = siteConfig.analyticsTags;
  if (!tags) return;

  const key = 'audiobook-analytics-consent';
  const safe = fn => { try { return fn(); } catch {} };
  const preference = () => safe(() => localStorage.getItem(key));
  const settings = document.querySelector('[data-analytics-settings]');
  const toggle = settings?.querySelector('[data-consent="analytics"]');
  const decline = settings?.querySelector('[data-consent="decline"]');
  const banner = settings?.classList.contains('consent-bar');
  let allowed = false;
  const loaded = new Set();
  const fixedEvents = new Set(['import_succeeded','import_failed','text_paste_succeeded','text_paste_failed','chapters_confirmed','voice_preview_played','text_preview_played','generation_started','generation_succeeded','generation_failed','generation_canceled','download_clicked','sample_download_clicked','pp_v1_view','pp_v1_entry_done','pp_v1_entry_footer']);
  for (const offer of ['voice','cast','bundle','cloud','text','translate']) {
    for (const choice of ['seen','open','p1','p2','p3','none']) fixedEvents.add(`pp_v1_${offer}_${choice}`);
  }

  function script(src, attributes = {}) {
    const node = document.createElement('script');
    node.async = true;
    node.src = src;
    node.referrerPolicy = 'no-referrer';
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    document.head.appendChild(node);
  }
  function once(name, start) {
    if (!tags[name] || loaded.has(name)) return;
    loaded.add(name);
    start(tags[name]);
  }
  function safeRecordingUrl() {
    if (location.search || location.hash) return false;
    if (!document.referrer) return true;
    const ref = safe(() => new URL(document.referrer));
    return ref && !ref.search && !ref.hash;
  }
  function start() {
    once('ga4', ga4 => {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('consent', 'default', {analytics_storage:'granted', ad_storage:'denied', ad_user_data:'denied', ad_personalization:'denied'});
      window.gtag('js', new Date());
      window.gtag('config', ga4, {page_location:location.origin + location.pathname, page_referrer:'', allow_google_signals:false, allow_ad_personalization_signals:false});
      script('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ga4));
    });
    if (safeRecordingUrl()) once('clarity', clarity => {
      window.clarity = window.clarity || function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
      window.clarity('consentv2', {ad_Storage:'denied', analytics_Storage:'granted'});
      script('https://www.clarity.ms/tag/' + encodeURIComponent(clarity));
    });
    once('gtm', gtm => {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({'gtm.start':Date.now(), event:'gtm.js'});
      script('https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(gtm));
    });
    once('cloudflare', token => script('https://static.cloudflareinsights.com/beacon.min.js', {'data-cf-beacon':JSON.stringify({ token })}));
    once('plausible', plausible => {
      window.plausible = window.plausible || function () { (window.plausible.q = window.plausible.q || []).push(arguments); };
      script(plausible.src, {'data-domain':plausible.domain});
    });
  }
  function setBar(open) {
    if (!banner) return;
    settings.hidden = !open;
    document.body.classList.toggle('consent-open', open);
  }
  function update(value) {
    allowed = value;
    if (toggle) {
      toggle.textContent = allowed ? 'Turn off analytics' : 'Allow analytics';
      toggle.setAttribute('aria-pressed', String(allowed));
    }
    if (allowed) start();
    else if (loaded.size) {
      if (tags.ga4) window['ga-disable-' + tags.ga4] = true;
      safe(() => window.gtag?.('consent','update',{analytics_storage:'denied'}));
      safe(() => window.clarity?.('consent', false));
      safe(() => window.clarity?.('stop'));
      for (const part of document.cookie.split(';')) {
        const name = part.split('=')[0].trim();
        if (!/^(?:_ga(?:_|$)|_clck$|_clsk$)/.test(name)) continue;
        for (const domain of ['', location.hostname, location.hostname.replace(/^www\./,'')]) document.cookie = name + '=; Max-Age=0; Path=/' + (domain ? '; Domain=' + domain : '');
      }
      // Removing a script element does not remove SDK listeners. Start a clean document.
      location.reload();
    }
  }
  function choose(value) {
    if (!value && loaded.size && !window.confirm('Turning off analytics reloads this page. Save any conversion result before continuing. Reload now?')) return;
    safe(() => localStorage.setItem(key, value ? 'yes' : 'no'));
    setBar(false);
    update(value);
  }
  window.AudiobookAnalytics = {state:() => ({allowed, frameMounted:false, frameReady:false, clarityStarted:allowed && loaded.has('clarity')})};
  window.trackAudiobookEvent = name => {
    if (!allowed || !fixedEvents.has(name)) return;
    safe(() => window.gtag?.('event', name));
    safe(() => window.plausible?.(name));
    safe(() => window.clarity?.('event', name));
    safe(() => window.clarity?.('set', 'funnel_step', name));
  };
  toggle?.addEventListener('click', () => choose(!allowed));
  decline?.addEventListener('click', () => choose(false));
  for (const opener of document.querySelectorAll('[data-consent-open]')) opener.addEventListener('click', event => { event.preventDefault(); setBar(true); toggle?.focus(); });
  window.addEventListener('storage', event => { if (event.key === null || event.key === key) update(preference() === 'yes'); });
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a');
    if (!link) return;
    if (link.id === 'export-link') window.trackAudiobookEvent('download_clicked');
    if (link.getAttribute('href') === '/samples/epub-audiobook.zip') window.trackAudiobookEvent('sample_download_clicked');
    if (['done','footer'].includes(link.dataset.pricingEntry)) window.trackAudiobookEvent('pp_v1_entry_' + link.dataset.pricingEntry);
  }, true);
  document.addEventListener('play', event => {
    if (event.target.id === 'voice-preview') window.trackAudiobookEvent('voice_preview_played');
    if (event.target.id === 'book-preview') window.trackAudiobookEvent('text_preview_played');
  }, true);
  update(preference() === 'yes');
  if (preference() == null) setBar(true);
})();

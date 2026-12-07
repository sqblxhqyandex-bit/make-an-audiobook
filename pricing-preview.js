(() => {
  'use strict';
  const root = document.querySelector('[data-pricing-preview]');
  if (!root) return;
  const seen = new Set(), submitted = new Set();
  const consent = () => window.AudiobookAnalytics?.state().allowed === true;
  const event = name => {
    if (!consent() || typeof window.trackAudiobookEvent !== 'function') return false;
    try { window.trackAudiobookEvent(name); return true; } catch { return false; }
  };
  const mark = (key, name) => { if (!seen.has(key) && event(name)) seen.add(key); };
  const cards = [...root.querySelectorAll('[data-offer]')];
  const visible = node => { const r = node.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; };
  const exposures = () => {
    if (!visible(root)) return;
    mark('view', 'pp_v1_view');
    for (const card of cards) if (visible(card)) mark('seen_' + card.dataset.offer, 'pp_v1_' + card.dataset.offer + '_seen');
  };
  for (const card of cards) {
    const id = card.dataset.offer, details = card.querySelector('details');
    details.addEventListener('toggle', () => { if (details.open) { exposures(); mark('open_' + id, 'pp_v1_' + id + '_open'); } });
    card.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      if (submitted.has(id)) return;
      const answer = card.querySelector('input:checked');
      if (!answer) return;
      const status = card.querySelector('[role="status"]');
      if (!consent()) {
        status.textContent = 'Your answer has not been sent. To send anonymous feedback, allow optional analytics below, then submit again.';
        card.querySelector('[data-enable-analytics]').hidden = false;
        return;
      }
      exposures();
      mark('open_' + id, 'pp_v1_' + id + '_open');
      if (event('pp_v1_' + id + '_' + answer.value)) {
        submitted.add(id);
        card.querySelector('button[type="submit"]').disabled = true;
        card.querySelector('fieldset').disabled = true;
        card.querySelector('[data-enable-analytics]').hidden = true;
        status.textContent = 'Thanks — your preference was submitted through optional analytics. This is not an order or reservation.';
      }
    });
    card.querySelector('[data-enable-analytics]').addEventListener('click', () => {
      const button = document.querySelector('[data-consent="analytics"]');
      if (!consent()) button?.click();
      exposures();
      card.querySelector('[role="status"]').textContent = consent() ? 'Optional analytics is on. Submit your answer when ready.' : 'Analytics could not be enabled. You can still use the free converter.';
    });
  }
  if ('IntersectionObserver' in window) { const observer = new IntersectionObserver(exposures); observer.observe(root); cards.forEach(card => observer.observe(card)); }
  else window.addEventListener('scroll', exposures, {passive:true});
  document.querySelector('[data-consent="analytics"]')?.addEventListener('click', () => queueMicrotask(exposures));
  window.addEventListener('storage', () => queueMicrotask(exposures));
  exposures();
})();

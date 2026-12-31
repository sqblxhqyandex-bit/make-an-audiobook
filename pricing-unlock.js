(() => {
  'use strict';
  // Purchase widget on the pricing page. The Production studio card used to
  // only link to /production-studio, where the sign-in and Waffo checkout box
  // lives; this makes /pricing itself a place you can actually pay from.
  const ENTITLEMENTS = '/api/account/entitlements';
  const CHECKOUT = '/api/waffo/studio-checkout';
  const STUDIO = '/production-studio';
  const CARD = document.getElementById('studio-plan');
  const SLOT = document.getElementById('studio-cta');
  if (!CARD || !SLOT) return;

  const track = (name, props) => { try { window.trackAudiobookEvent?.(name, props); } catch {} };
  const state = {mode: 'loading', checkoutEnabled: false, price: {currency: 'USD', amountMinor: 999}, busy: false, note: ''};

  function priceLabel(price) {
    const minor = price && typeof price.amountMinor === 'number' && Number.isFinite(price.amountMinor) ? price.amountMinor : 999;
    return (price && price.currency && price.currency !== 'USD' ? price.currency + ' ' : 'US$') + (minor / 100).toFixed(2);
  }

  function hint(text) {
    const p = document.createElement('p');
    p.className = 'pricing-cta-hint';
    p.textContent = text;
    return p;
  }

  function link(className, href, text, id) {
    const a = document.createElement('a');
    a.className = className;
    a.href = href;
    a.textContent = text;
    if (id) a.id = id;
    return a;
  }

  function render() {
    SLOT.textContent = '';
    const price = priceLabel(state.price);
    if (state.mode === 'loading') {
      SLOT.append(hint('Checking your account…'));
      return;
    }
    if (state.mode === 'signed_out') {
      const a = link('open-studio', '/api/auth/google?next=pricing', 'Sign in with Google to unlock', 'pricing-studio-signin');
      a.addEventListener('click', () => track('studio_signin_clicked', {source: 'pricing'}));
      SLOT.append(a, hint('No subscription. Sign in with Google first; payment comes after sign-in.'));
      return;
    }
    if (state.mode === 'locked' && state.checkoutEnabled) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'open-studio';
      button.id = 'pricing-studio-unlock';
      button.textContent = state.busy ? 'Opening checkout…' : 'Unlock for ' + price;
      button.disabled = state.busy;
      button.addEventListener('click', startCheckout);
      SLOT.append(button);
      SLOT.append(state.note ? Object.assign(hint(state.note), {className: 'pricing-cta-hint is-error'}) : hint('One-time payment through Waffo, the merchant of record. No subscription; you stay signed in and continue in the Production studio.'));
      return;
    }
    if (state.mode === 'unlocked') {
      SLOT.append(link('open-studio', STUDIO, 'Open the Production studio', 'pricing-studio-open'),
        hint('Unlocked with this Google account. Unlimited books; no subscription.'));
      return;
    }
    if (state.mode === 'locked') {
      SLOT.append(link('secondary-link', STUDIO, 'Open the Production studio'),
        hint('Checkout is not available right now. Please try again later.'));
      return;
    }
    SLOT.append(link('secondary-link', STUDIO, 'Open the Production studio'),
      hint('We could not check your access. You can still open the studio.'));
  }

  async function startCheckout() {
    if (state.busy) return;
    state.busy = true;
    state.note = '';
    render();
    track('cta_click', {moment: 'pricing', offer_id: 'production-studio', variant: 'one-time'});
    track('studio_unlock_clicked', {amount_minor: state.price.amountMinor || 999, source: 'pricing'});
    try {
      const response = await fetch(CHECKOUT, {method: 'POST', credentials: 'same-origin'});
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.checkoutUrl !== 'string') {
        throw new Error(response.status === 401 ? 'Sign in with Google first.' : 'Unable to start checkout. Please try again later.');
      }
      const destination = new URL(data.checkoutUrl);
      if (destination.protocol !== 'https:' || !['checkout.waffo.ai', 'pancake.waffo.ai'].includes(destination.hostname) || destination.username || destination.password || destination.port) {
        throw new Error('Unable to open checkout.');
      }
      location.assign(destination.href);
    } catch (error) {
      state.busy = false;
      state.note = (error && error.message) || 'Unable to start checkout. Please try again later.';
      track('studio_checkout_failed', {reason: (error && error.message ? error.message : 'unknown').slice(0, 80)});
      render();
    }
  }

  async function load() {
    try {
      const response = await fetch(ENTITLEMENTS, {cache: 'no-store', credentials: 'same-origin'});
      if (response.status === 401) { state.mode = 'signed_out'; render(); return; }
      if (!response.ok) throw new Error('Access check failed');
      const data = await response.json();
      if (data && data.price && typeof data.price.amountMinor === 'number') state.price = data.price;
      if (data && data.unlocked) { state.mode = 'unlocked'; render(); return; }
      state.checkoutEnabled = Boolean(data && data.checkoutEnabled === true);
      state.mode = 'locked';
      render();
    } catch {
      state.mode = 'error';
      render();
    }
  }

  // Arriving from the workbench cloud-limit CTA (?unlock=cloud): explain that
  // the same unlock removes the 20,000-character cloud cap and bring the plan
  // card (and its pay button) into view.
  function revealContext() {
    const note = document.getElementById('pricing-unlock-context');
    if (!note || !/[?&]unlock=cloud\b/.test(location.search)) return;
    note.hidden = false;
    CARD.classList.add('flash');
    try { CARD.scrollIntoView({block: 'center', behavior: 'smooth'}); } catch { CARD.scrollIntoView(); }
    setTimeout(() => CARD.classList.remove('flash'), 3200);
  }

  render();
  revealContext();
  load();
})();

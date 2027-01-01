/* Production studio: book import, characters, pronunciation dictionary and
   local generation. Reuses the shared import, cast, mode and worker modules. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const Store = window.AudiobookStudioStore;
  const CAST = window.AudiobookCast;
  const MODES = window.AudiobookModes;
  const DIALOGUE = window.AudiobookDialogue;
  const BOOKS = window.AudiobookBook;
  const WORKER_SRC = '/narration-worker.js?v=20270101b';
  const track = (name, props) => { try { window.trackAudiobookEvent?.(name, props); } catch {} };
  const setStatus = (id, text) => { const el = $(id); if (el) el.textContent = text || ''; };

  let engine = 'fast';
  let speed = 1;
  let multi = true;
  let book = null;
  let characters = CAST.defaultCharacters();
  let voices = {};
  let rules = [];
  let library = [];
  let busy = false, importing = false, gateChecking = false, gateNote = '';
  let worker = null, cancelActive = null, resultUrl = null;
  let saveTimer = null;
  let segChapterIndex = -1, segRenderToken = 0, segBatchToken = 0;
  let segView = {chapter: null, blocks: [], present: new Set()};
  let previewUrl = null;
  const SEGMENT_LIMIT_BYTES = (Store && Store.SEGMENT_LIMIT_BYTES) || 350 * 1024 * 1024;

  // ---- Access gate (US$9.99 founding price, one-time unlock) -------------------------------
  // Editing, importing, the character library and the dictionary are free.
  // Generating and downloading need a signed-in Google account with a completed
  // Production Studio order. GET /api/account/entitlements owns that decision.
  const ACCESS_ENDPOINT = '/api/account/entitlements';
  const OFFER_ID = 'production-studio';
  const OFFER_VARIANT = 'one-time';
  const gate = {state: 'loading', checkoutEnabled: false, priceInfo: {currency: 'USD', amountMinor: 999}, busy: false, poll: 0, timer: null, ready: null, orderId: null, paywallShown: false};
  let gateTracked = '';
  let unlockScrolled = false;

  // Arriving from the workbench cloud-limit CTA (?unlock=cloud): explain the
  // shared US$9.99 unlock and bring the sign-in / checkout box into view.
  function revealUnlockContext() {
    const note = $('studio-unlock-context');
    if (!note || !/[?&]unlock=cloud\b/.test(location.search)) return;
    note.hidden = false;
    const box = $('studio-access');
    if (box && !box.hidden && !unlockScrolled) {
      unlockScrolled = true;
      box.classList.add('flash');
      try { box.scrollIntoView({block: 'center', behavior: 'smooth'}); } catch {}
      setTimeout(() => box.classList.remove('flash'), 3000);
    }
  }

  function priceLabel(price) {
    const minor = price && typeof price.amountMinor === 'number' && Number.isFinite(price.amountMinor) ? price.amountMinor : 999;
    const amount = (minor / 100).toFixed(2);
    return (price && price.currency && price.currency !== 'USD' ? price.currency + ' ' : 'US$') + amount;
  }

  function renderGate() {
    const box = $('studio-access');
    if (!box) return;
    revealUnlockContext();
    box.textContent = '';
    box.classList.remove('locked', 'flash');
    if (gate.state === 'loading') { box.hidden = true; return; }
    box.hidden = false;
    const line = document.createElement('p');
    const actions = document.createElement('div');
    actions.className = 'studio-access-actions';
    const hint = text => { const span = document.createElement('span'); span.className = 'work-hint'; span.textContent = text; return span; };
    const strong = text => { const el = document.createElement('strong'); el.textContent = text; return el; };
    const price = priceLabel(gate.priceInfo);
    if (gate.state === 'unlocked') {
      const link = document.createElement('a'); link.href = '/account'; link.textContent = 'Account and orders';
      line.append(strong('Production studio unlocked.'), ' Unlimited books with this Google account. ', link, '.');
      box.append(line);
      return;
    }
    box.classList.add('locked');
    if (gate.state === 'signed_out') {
      line.append(strong('Production studio — ' + price + ' founding price, one-time.'), ' Early-author price; the regular price is US$19.99. Importing a book, building characters, the character library and pronunciation rules are free to try. Sign in with Google to unlock narration and downloads for unlimited books.');
      const a = document.createElement('a'); a.className = 'primary'; a.href = '/api/auth/google?next=studio'; a.id = 'studio-signin'; a.textContent = 'Sign in with Google';
      a.addEventListener('click', () => track('studio_signin_clicked'));
      actions.append(a, hint('No subscription. Payment comes after sign-in.'));
      box.append(line, actions);
      return;
    }
    if (gate.state === 'confirming') {
      const slow = gate.poll >= 10;
      line.append(strong(slow ? 'Payment received — still confirming your unlock.' : 'Payment received — confirming your unlock…'), slow ? ' This is taking longer than usual. Check again in a minute; if it stays locked, contact support@makeanaudiobook.com.' : ' This usually takes a few seconds.');
      const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary'; button.id = 'studio-refresh'; button.textContent = 'Check again';
      button.addEventListener('click', () => { clearTimeout(gate.timer); checkReturned(0); });
      actions.append(button);
      box.append(line, actions);
      return;
    }
    if (gate.state === 'locked') {
      line.append(strong('Production studio — ' + price + ' founding price, one-time.'), ' Early-author price; the regular price is US$19.99. You are signed in. Unlock once to generate and download audiobooks for unlimited books with this Google account.');
      if (gate.checkoutEnabled) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'primary'; button.id = 'studio-unlock'; button.textContent = 'Unlock for ' + price;
        button.addEventListener('click', startCheckout);
        actions.append(button, hint('Checkout is handled by Waffo. One-time payment; no subscription. Founding price for early authors.'));
      } else {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary'; button.id = 'studio-refresh'; button.textContent = 'Check access again';
        button.addEventListener('click', () => refreshGate());
        actions.append(button, hint('Checkout is not available right now. Please try again later.'));
      }
      box.append(line, actions);
    } else {
      line.append(strong('Access could not be checked.'), ' Check your connection and try again. Editing, your library and your last project still work.');
      const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary'; button.textContent = 'Try again';
      button.addEventListener('click', () => refreshGate());
      actions.append(button);
      box.append(line, actions);
    }
    if (gateNote) {
      const note = document.createElement('p'); note.className = 'studio-access-note'; note.setAttribute('role', 'status'); note.textContent = gateNote;
      box.append(note);
    }
  }

  function setGateState(state) {
    gate.state = state;
    renderGate();
    if (state !== 'loading' && state !== 'unlocked' && gateTracked !== state) {
      gateTracked = state;
      track('studio_paywall_view', {state});
    }
    // Standard funnel step: the unlock offer was on screen in a locked state.
    // Once per page load, so a re-render or a retry cannot count twice.
    if ((state === 'signed_out' || state === 'locked') && !gate.paywallShown) {
      gate.paywallShown = true;
      track('paywall_shown', {moment: 'banner', offer_id: OFFER_ID, variant: OFFER_VARIANT});
    }
  }

  async function fetchEntitlements() {
    const response = await fetch(ACCESS_ENDPOINT, {cache: 'no-store', credentials: 'same-origin'});
    if (response.status === 401) return {signedOut: true};
    if (!response.ok) throw new Error('Access check failed');
    return await response.json();
  }

  function applyPrice(data) {
    if (data && data.price && typeof data.price.amountMinor === 'number') gate.priceInfo = data.price;
  }

  function settleReturned() {
    try {
      const url = new URL(location.href);
      if (url.searchParams.has('payment')) {
        url.searchParams.delete('payment');
        history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
      }
    } catch {}
  }

  async function refreshGate() {
    gateNote = '';
    try {
      const data = await fetchEntitlements();
      if (data.signedOut) { setGateState('signed_out'); return; }
      applyPrice(data);
      if (data.unlocked) { gate.orderId = typeof data.orderId === 'string' ? data.orderId : null; gate.checkoutEnabled = false; setGateState('unlocked'); return; }
      gate.checkoutEnabled = data.checkoutEnabled === true;
      setGateState('locked');
    } catch {
      if (gate.state !== 'confirming') setGateState('error');
    }
  }

  // After Waffo redirects back with ?payment=returned the webhook may still be
  // in flight, so check a few times before asking the visitor to retry.
  async function checkReturned(attempt) {
    clearTimeout(gate.timer);
    gate.poll = attempt;
    try {
      const data = await fetchEntitlements();
      if (data.signedOut) { setGateState('signed_out'); return; }
      applyPrice(data);
      if (data.unlocked) {
        settleReturned();
        gate.checkoutEnabled = false;
        gate.orderId = typeof data.orderId === 'string' ? data.orderId : null;
        setGateState('unlocked');
        track('studio_unlocked', {source: 'checkout'});
        setStatus('studio-book-status', 'Payment received. The studio is unlocked.');
        return;
      }
      gate.checkoutEnabled = data.checkoutEnabled === true;
      setGateState('confirming');
      if (attempt < 10) gate.timer = setTimeout(() => checkReturned(attempt + 1), 3000);
      else renderGate();
    } catch {
      setGateState('confirming');
      if (attempt < 10) gate.timer = setTimeout(() => checkReturned(attempt + 1), 3500);
      else renderGate();
    }
  }

  async function startCheckout() {
    if (gate.busy) return;
    gate.busy = true;
    gateNote = '';
    renderGate();
    const button = $('studio-unlock');
    if (button) { button.disabled = true; button.textContent = 'Opening checkout…'; }
    track('cta_click', {moment: 'banner', offer_id: OFFER_ID, variant: OFFER_VARIANT});
    track('studio_unlock_clicked', {amount_minor: gate.priceInfo.amountMinor || 999});
    try {
      const response = await fetch('/api/waffo/studio-checkout', {method: 'POST', credentials: 'same-origin'});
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
      gate.busy = false;
      gateNote = (error && error.message) || 'Unable to start checkout. Please try again later.';
      track('studio_checkout_failed', {reason: (error && error.message ? error.message : 'unknown').slice(0, 80)});
      renderGate();
    }
  }

  function promptUnlock() {
    const box = $('studio-access');
    if (!box) return;
    if (gate.state === 'loading') setGateState('error');
    box.hidden = false;
    box.classList.add('flash');
    setTimeout(() => box.classList.remove('flash'), 1800);
    try { box.scrollIntoView({behavior: 'smooth', block: 'center'}); } catch { box.scrollIntoView(); }
    const target = box.querySelector('#studio-unlock, #studio-signin, button, a');
    if (target && target.focus) { try { target.focus({preventScroll: true}); } catch {} }
  }

  async function ensureGateDecision() {
    if (gate.state === 'loading' || gate.state === 'confirming') {
      await Promise.race([gate.ready || Promise.resolve(), new Promise(resolve => setTimeout(resolve, 5000))]);
    }
    if (gate.state === 'unlocked') return true;
    if (gate.state === 'loading') setGateState('error');
    promptUnlock();
    return false;
  }

  // Mark the paid order as used on the server when a generation starts. The
  // row powers the refund rule (unused purchases only); a failed report never
  // blocks local generation and is retried on the next run.
  let useReported = false;
  function reportStudioUse() {
    if (useReported || !gate.orderId) return;
    useReported = true;
    try {
      fetch('/api/account/studio-usage', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orderId: gate.orderId}),
        credentials: 'same-origin',
        keepalive: true,
      }).then(response => { if (!response.ok) useReported = false; }).catch(() => { useReported = false; });
    } catch { useReported = false; }
  }

  function initGate() {
    const returned = new URLSearchParams(location.search).get('payment') === 'returned';
    return returned ? checkReturned(0) : refreshGate();
  }

  window.AudiobookStudioGate = {
    canUse: () => gate.state === 'unlocked',
    prompt: promptUnlock,
    refresh: refreshGate,
    state: () => gate.state,
  };

  // ---- Voices --------------------------------------------------------------
  const voiceList = () => MODES.voices(engine);
  const genderOf = id => /^[ab]m_/.test(id) ? 'male' : /^[ab]f_/.test(id) ? 'female' : '';
  const voiceLabel = id => (voiceList().find(([value]) => value === id) || [id, id])[1];
  const voiceLabelFor = (mode, id) => (MODES.voices(mode).find(([value]) => value === id) || [id, id])[1];
  const modeLabel = () => engine === 'enhanced' ? 'Enhanced (Kokoro)' : 'Fast';

  function defaultVoiceFor(character, list, used) {
    const base = DIALOGUE.voices(engine, 'af_heart');
    const gender = character.id === 'Male dialogue' ? 'male' : character.id === 'Female dialogue' ? 'female' : '';
    const choices = gender ? list.filter(([id]) => genderOf(id) === gender) : list;
    const preferred = character.builtin ? base[character.id] : null;
    if (preferred && !used.has(preferred) && choices.some(([id]) => id === preferred)) return preferred;
    return (choices.find(([id]) => !used.has(id)) || choices[0] || list[0])[0];
  }

  // Keeps every chosen voice that exists in the current mode, then fills the
  // remaining characters with that role's default or an unused voice. A voice
  // the user assigned to more than one character (or restored from a saved
  // project / .cast script / library entry) is kept as chosen, not deduplicated,
  // so reopening a project never silently changes a character's voice.
  function remapVoices(seed) {
    const list = voiceList();
    const allowed = new Set(list.map(([id]) => id));
    const used = new Set();
    const next = {};
    for (const character of characters) {
      const want = seed && character.id in seed ? seed[character.id] : voices[character.id];
      if (want && allowed.has(want)) { next[character.id] = want; used.add(want); }
    }
    for (const character of characters) {
      if (!next[character.id]) {
        next[character.id] = defaultVoiceFor(character, list, used);
        used.add(next[character.id]);
      }
    }
    voices = next;
  }

  // ---- Characters ----------------------------------------------------------
  function normalizeCharacters(list) {
    const base = CAST.defaultCharacters();
    const incoming = Array.isArray(list) ? list : [];
    const out = base.map(role => ({...role, aliases: Array.isArray(incoming.find(c => c && c.id === role.id)?.aliases) ? incoming.find(c => c && c.id === role.id).aliases : []}));
    for (const raw of incoming) {
      if (!raw || typeof raw.id !== 'string' || !raw.id || CAST.isBuiltin(raw.id)) continue;
      if (out.some(item => item.id === raw.id)) continue;
      const tag = String(raw.tag || raw.id).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || raw.id;
      const name = CAST.cleanName(raw.name || tag) || tag;
      out.push({id: raw.id, tag, name, builtin: false, aliases: Array.isArray(raw.aliases) ? raw.aliases.slice(0, 8) : []});
    }
    return out;
  }

  function charById(id) { return characters.find(character => character.id === id) || null; }

  function addCharacter(rawName, options = {}) {
    const name = CAST.cleanName(rawName);
    if (!name) { setStatus('studio-cast-status', 'Type a character name first.'); return null; }
    if (characters.some(character => character.name.toLowerCase() === name.toLowerCase())) {
      setStatus('studio-cast-status', 'A character named ' + name + ' already exists.');
      return null;
    }
    const id = CAST.nextTag(characters);
    const character = {id, tag: id, name, builtin: false, aliases: Array.isArray(options.aliases) ? options.aliases.slice(0, 8) : []};
    characters.push(character);
    const list = voiceList();
    const allowed = new Set(list.map(([vid]) => vid));
    const used = new Set(Object.values(voices));
    let voice = options.voice && allowed.has(options.voice) ? options.voice : '';
    if (!voice) voice = (list.find(([vid]) => !used.has(vid)) || list[0])[0];
    voices[id] = voice;
    renderCharacters(); renderLibrary(); renderSummary(); saveProjectSoon();
    markResultStale('Cast changed — generate again to update the download.');
    renderSegments();
    setStatus('studio-cast-status', 'Added ' + name + ' (' + id + ') with ' + voiceLabel(voice) + '.');
    return character;
  }

  function removeCharacter(id) {
    const character = charById(id);
    if (!character || character.builtin) return;
    let moved = 0;
    for (const chapter of book?.chapters || []) {
      for (const segment of chapter.segments || []) {
        if (segment.voiceType === id) { segment.voiceType = 'Narrator'; moved++; }
      }
    }
    characters = characters.filter(item => item.id !== id);
    delete voices[id];
    renderCharacters(); renderLibrary(); renderSummary(); saveProjectSoon();
    markResultStale('Character removed — generate again to update the download.');
    renderSegments();
    setStatus('studio-cast-status', 'Removed ' + character.name + '.' + (moved ? ' ' + moved + ' line(s) in the opened script were set back to the narrator.' : ''));
    track('studio_cast_edit', {origin: 'remove'});
  }

  function renderCharacters() {
    const wrap = $('studio-characters');
    wrap.replaceChildren();
    const list = voiceList();
    for (const character of characters) {
      const row = document.createElement('div');
      row.className = 'studio-character-row';
      row.dataset.kind = character.builtin ? character.id : 'custom';
      row.setAttribute('role', 'listitem');
      const badge = document.createElement('span');
      badge.className = 'studio-badge';
      badge.textContent = character.tag;
      badge.setAttribute('aria-hidden', 'true');
      const nameWrap = document.createElement('div');
      nameWrap.className = 'studio-character-name';
      if (character.builtin) {
        const strong = document.createElement('strong');
        strong.textContent = character.name;
        nameWrap.append(strong);
      } else {
        const input = document.createElement('input');
        input.type = 'text'; input.value = character.name; input.maxLength = 40;
        input.setAttribute('aria-label', 'Name for character ' + character.tag);
        input.autocomplete = 'off';
        input.addEventListener('change', () => {
          const next = CAST.cleanName(input.value);
          if (!next) { input.value = character.name; setStatus('studio-cast-status', 'Type a name for this character.'); return; }
          if (characters.some(other => other.id !== character.id && other.name.toLowerCase() === next.toLowerCase())) {
            input.value = character.name;
            setStatus('studio-cast-status', 'Another character is already named ' + next + '.');
            return;
          }
          character.name = next;
          setStatus('studio-cast-status', 'Renamed to ' + next + '.');
          renderLibrary(); renderSummary(); saveProjectSoon();
          track('studio_cast_edit', {origin: 'rename'});
        });
        input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); input.blur(); } });
        nameWrap.append(input);
      }
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Voice for ' + character.name);
      let choices = list;
      if (character.id === 'Male dialogue') choices = list.filter(([id]) => genderOf(id) === 'male');
      else if (character.id === 'Female dialogue') choices = list.filter(([id]) => genderOf(id) === 'female');
      if (!choices.length) choices = list;
      for (const [id, label] of choices) select.add(new Option(label, id));
      if (!choices.some(([id]) => id === voices[character.id])) voices[character.id] = choices[0][0];
      select.value = voices[character.id];
      select.addEventListener('change', () => {
        voices[character.id] = select.value;
        setStatus('studio-cast-status', character.name + ' now uses ' + voiceLabel(select.value) + '.');
        renderSummary(); saveProjectSoon();
        markResultStale('Voice changed — only paragraphs read by ' + character.name + ' need new audio.');
        renderSegments();
        track('studio_cast_edit', {origin: character.builtin ? 'builtin' : 'custom'});
      });
      row.append(badge, nameWrap, select);
      if (!character.builtin) {
        const remove = document.createElement('button');
        remove.type = 'button'; remove.className = 'text-button'; remove.textContent = 'Remove';
        remove.setAttribute('aria-label', 'Remove character ' + character.name);
        remove.addEventListener('click', () => removeCharacter(character.id));
        row.append(remove);
      }
      wrap.append(row);
    }
  }

  // ---- Character library ---------------------------------------------------
  function renderLibrary() {
    const list = $('studio-library-list');
    list.replaceChildren();
    $('studio-library-hint').textContent = library.length
      ? 'Saved characters can be added to any book. Library entries stay in this browser only.'
      : 'No saved characters yet. Add a named character above, then click Save cast to library.';
    for (const entry of library) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'studio-lib-name';
      name.textContent = entry.name;
      const summary = ['fast', 'enhanced'].map(mode => entry.voices?.[mode] ? (mode === 'fast' ? 'Fast' : 'Enhanced') + ': ' + voiceLabelFor(mode, entry.voices[mode]) : null).filter(Boolean).join(' · ') || 'no saved voice yet';
      const voicesEl = document.createElement('span');
      voicesEl.className = 'studio-lib-voices';
      voicesEl.textContent = summary;
      const exists = characters.some(character => character.name.toLowerCase() === entry.name.toLowerCase());
      const add = document.createElement('button');
      add.type = 'button'; add.className = 'secondary'; add.textContent = exists ? 'In this cast' : 'Add to cast';
      if (exists) { add.disabled = true; add.dataset.keepDisabled = '1'; }
      add.addEventListener('click', () => {
        const character = addCharacter(entry.name, {aliases: entry.aliases, voice: entry.voices?.[engine]});
        if (character) {
          library = library.map(item => item.id === entry.id ? {...item, usedAt: Date.now()} : item);
          track('studio_library_used', {mode: engine});
        }
      });
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'text-button'; remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + entry.name + ' from library');
      remove.addEventListener('click', async () => {
        try {
          await Store.deleteLibraryEntry(entry.id);
          library = library.filter(item => item.id !== entry.id);
          renderLibrary();
          setStatus('studio-cast-status', 'Removed ' + entry.name + ' from the library.');
        } catch (error) { setStatus('studio-cast-status', 'Could not update the library: ' + error.message); }
      });
      li.append(name, voicesEl, add, remove);
      list.append(li);
    }
  }

  async function saveCastToLibrary() {
    const custom = characters.filter(character => !character.builtin);
    if (!custom.length) { setStatus('studio-cast-status', 'Add at least one named character first.'); return; }
    try {
      for (const character of custom) {
        await Store.saveLibraryEntry({name: character.name, aliases: character.aliases || [], voices: {[engine]: voices[character.id]}});
      }
      library = await Store.loadLibrary();
      renderLibrary();
      setStatus('studio-cast-status', 'Saved ' + custom.length + ' character' + (custom.length === 1 ? '' : 's') + ' to the library (' + modeLabel() + ' voices).');
      track('studio_library_saved', {count: custom.length, mode: engine});
    } catch (error) {
      setStatus('studio-cast-status', 'The library could not be saved in this browser: ' + error.message);
    }
  }

  // ---- Dictionary ----------------------------------------------------------
  function addRule() {
    const from = $('studio-dict-from').value.replace(/\s+/g, ' ').trim();
    const to = $('studio-dict-to').value.replace(/\s+/g, ' ').trim();
    if (!from || !to) { setStatus('studio-dict-status', 'Fill in both the written word and how it should be said.'); return; }
    if (from.toLowerCase() === to.toLowerCase()) { setStatus('studio-dict-status', 'Write the pronunciation differently from the spelling.'); return; }
    const existing = rules.find(rule => rule.from.toLowerCase() === from.toLowerCase());
    if (existing) {
      existing.to = to.slice(0, 120);
      setStatus('studio-dict-status', 'Updated ' + from + ' → ' + existing.to + '.');
    } else {
      rules.push({id: Store.uid('rule'), from: from.slice(0, 80), to: to.slice(0, 120)});
      setStatus('studio-dict-status', 'Added ' + from + ' → ' + to + '.');
      track('studio_dictionary_rule_added');
    }
    $('studio-dict-from').value = '';
    $('studio-dict-to').value = '';
    renderDictionary(); saveProjectSoon(); renderSummary();
    markResultStale('Pronunciation rule added — only paragraphs that contain the word need new audio.');
    renderSegments();
    $('studio-dict-from').focus();
  }

  function renderDictionary() {
    const tbody = $('studio-dict-rows');
    tbody.replaceChildren();
    $('studio-dict-table').hidden = !rules.length;
    $('studio-dict-empty').hidden = rules.length > 0;
    for (const rule of rules) {
      const tr = document.createElement('tr');
      const fromTd = document.createElement('td');
      fromTd.textContent = rule.from;
      const toTd = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'text'; input.value = rule.to; input.maxLength = 120;
      input.setAttribute('aria-label', 'Say ' + rule.from + ' as');
      input.addEventListener('change', () => {
        const next = input.value.replace(/\s+/g, ' ').trim();
        if (!next) { input.value = rule.to; setStatus('studio-dict-status', 'A rule needs something to say.'); return; }
        rule.to = next.slice(0, 120);
        setStatus('studio-dict-status', 'Updated ' + rule.from + ' → ' + rule.to + '.');
        saveProjectSoon();
        markResultStale('Pronunciation rule changed — regenerate the affected paragraphs, then download again.');
        renderSegments();
      });
      toTd.append(input);
      const delTd = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'text-button'; remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove rule for ' + rule.from);
      remove.addEventListener('click', () => {
        rules = rules.filter(item => item.id !== rule.id);
        renderDictionary(); saveProjectSoon(); renderSummary();
        setStatus('studio-dict-status', 'Removed the rule for ' + rule.from + '.');
        markResultStale('Pronunciation rule removed — regenerate the affected paragraphs, then download again.');
        renderSegments();
      });
      delTd.append(remove);
      tr.append(fromTd, toTd, delTd);
      tbody.append(tr);
    }
  }

  // ---- Book and chapters ---------------------------------------------------
  function chapterText(chapter) {
    return chapter.text || (chapter.segments || []).map(segment => segment.text).join(' ') || '';
  }
  const wordsOf = text => BOOKS.words(String(text || ''));
  const minutesOf = words => Math.max(1, Math.round((words / 150) / speed));
  function formatMinutes(minutes) {
    if (minutes < 60) return minutes + ' min';
    const hours = Math.floor(minutes / 60), rest = minutes % 60;
    return hours + ' h' + (rest ? ' ' + rest + ' min' : '');
  }
  const selectedChapters = () => book ? book.chapters.filter(chapter => chapter.selected !== false) : [];
  const safeName = value => String(value || 'audiobook').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 70) || 'audiobook';

  function renderChapters() {
    const list = $('studio-chapters');
    list.replaceChildren();
    if (!book) return;
    book.chapters.forEach((chapter, index) => {
      const li = document.createElement('li');
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox'; input.checked = chapter.selected !== false;
      input.addEventListener('change', () => { chapter.selected = input.checked; renderChapters(); renderSummary(); saveProjectSoon(); markResultStale('Chapter selection changed — generate again to update the download.'); renderSegments(); });
      const name = document.createElement('span');
      name.className = 'chapter-name';
      name.textContent = (chapter.supplementary ? 'Extra: ' : '') + (chapter.title || ('Section ' + (index + 1)));
      label.append(input, name);
      const meta = document.createElement('span');
      meta.className = 'chapter-meta';
      const words = wordsOf(chapterText(chapter));
      meta.textContent = words.toLocaleString('en-US') + ' words · ' + formatMinutes(minutesOf(words));
      li.append(label, meta);
      list.append(li);
    });
    const selected = selectedChapters().length;
    $('studio-chapters-summary').textContent = 'Chapters (' + selected + ' of ' + book.chapters.length + ' selected)';
  }

  function renderBook() {
    const has = !!(book && book.chapters.length);
    $('studio-book-empty').hidden = has;
    $('studio-book-loaded').hidden = !has;
    if (!has) return;
    const words = book.chapters.reduce((sum, chapter) => sum + wordsOf(chapterText(chapter)), 0);
    $('studio-book-name').textContent = book.title || 'Untitled';
    $('studio-book-meta').textContent = (book.author ? book.author + ' · ' : '') + book.chapters.length + ' chapter' + (book.chapters.length === 1 ? '' : 's') + ' · ' + words.toLocaleString('en-US') + ' words';
    $('studio-book-hint').textContent = book.fromCast ? 'This book was opened from a .cast script, so its lines and speaker tags are kept.' : '';
    renderChapters();
  }

  function updateModeNote() {
    const note = MODES.note(engine).replace(/\s*Both modes are free\.?\s*$/i, '').trim();
    $('studio-mode-note').textContent = note + ' Generating in the studio needs the one-time unlock.';
  }

  function renderSummary() {
    const el = $('studio-summary');
    if (!book) { el.textContent = 'Open a book to see the summary.'; return; }
    const chapters = selectedChapters();
    const words = chapters.reduce((sum, chapter) => sum + wordsOf(chapterText(chapter)), 0);
    const named = characters.filter(character => !character.builtin);
    const names = named.map(character => character.name);
    el.textContent = chapters.length + ' of ' + book.chapters.length + ' chapter' + (book.chapters.length === 1 ? '' : 's') + ' selected · about ' + formatMinutes(minutesOf(words)) + ' at ' + speed + '× · ' + modeLabel() + (multi ? ' · dialogue voices on' : ' · single narrator') + ' · ' + named.length + ' named character' + (named.length === 1 ? '' : 's') + (names.length ? ' (' + names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : '') + ')' : '') + (rules.length ? ' · ' + rules.length + ' pronunciation rule' + (rules.length === 1 ? '' : 's') : '');
  }

  function renderAll() {
    renderBook();
    renderCharacters();
    renderLibrary();
    renderDictionary();
    updateModeNote();
    renderSummary();
    renderSegments();
  }

  // ---- Project persistence -------------------------------------------------
  function projectSnapshot() {
    if (!book) return null;
    return {
      title: book.title || '', author: book.author || '', fromCast: !!book.fromCast,
      chapters: book.chapters.map(chapter => ({
        title: chapter.title || 'Section', text: chapter.text || '', selected: chapter.selected !== false,
        ...(chapter.supplementary ? {supplementary: true} : {}),
        ...(chapter.edits && Object.keys(chapter.edits).length ? {edits: {...chapter.edits}} : {}),
        ...(chapter.audioManifest && Object.keys(chapter.audioManifest).length ? {audioManifest: {...chapter.audioManifest}} : {}),
        ...(chapter.segments ? {segments: chapter.segments.map(segment => ({text: segment.text, voiceType: segment.voiceType, dialogue: !!segment.dialogue, speaker: segment.speaker || '', cue: segment.cue || '', manual: !!segment.manual}))} : {}),
      })),
      characters: characters.map(character => ({id: character.id, tag: character.tag, name: character.name, builtin: !!character.builtin, ...(character.aliases?.length ? {aliases: character.aliases} : {})})),
      voices: {...voices},
      rules: rules.map(rule => ({id: rule.id, from: rule.from, to: rule.to})),
      settings: {engine, speed, multi},
    };
  }

  async function saveProjectNow() {
    const snapshot = projectSnapshot();
    if (!snapshot) return;
    try { await Store.saveProject(snapshot); } catch { /* storage unavailable: keep working in memory */ }
  }

  function saveProjectSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveProjectNow(); }, 350);
  }

  async function restore() {
    try { library = await Store.loadLibrary(); } catch { library = []; }
    renderLibrary();
    let saved = null;
    try { saved = await Store.loadProject(); } catch { saved = null; }
    if (!saved || !Array.isArray(saved.chapters) || !saved.chapters.length) {
      renderAll();
      track('studio_open', {origin: 'new'});
      return;
    }
    engine = ['fast', 'enhanced'].includes(saved.settings?.engine) ? saved.settings.engine : 'fast';
    speed = Number(saved.settings?.speed) || 1;
    multi = saved.settings?.multi !== false;
    $('studio-engine').value = engine;
    $('studio-speed').value = String(speed);
    if (!$('studio-speed').value) { speed = 1; $('studio-speed').value = '1'; }
    $('studio-multi').checked = multi;
    characters = normalizeCharacters(saved.characters);
    rules = Store.normalizeRules(saved.rules);
    voices = {};
    remapVoices(saved.voices || {});
    book = {
      title: saved.title || '', author: saved.author || '', fromCast: !!saved.fromCast,
      chapters: saved.chapters.map(chapter => ({
        title: String(chapter.title || 'Section'), text: String(chapter.text || ''), selected: chapter.selected !== false,
        ...(chapter.supplementary ? {supplementary: true} : {}),
        ...(chapter.edits && typeof chapter.edits === 'object' ? {edits: Object.fromEntries(Object.entries(chapter.edits).filter(([key, value]) => /^\d+$/.test(key) && typeof value === 'string'))} : {}),
        ...(chapter.audioManifest && typeof chapter.audioManifest === 'object' ? {audioManifest: Object.fromEntries(Object.entries(chapter.audioManifest).filter(([key, value]) => /^\d+$/.test(key) && typeof value === 'string'))} : {}),
        ...(Array.isArray(chapter.segments) ? {segments: chapter.segments.map(segment => ({...segment}))} : {}),
      })),
    };
    segChapterIndex = -1;
    stopPreview();
    renderAll();
    $('studio-book-hint').textContent = 'Restored your last project from this browser.';
    track('studio_open', {origin: 'restore'});
  }

  // ---- Book import ---------------------------------------------------------
  const KINDS = ['epub', 'pdf', 'docx', 'md', 'markdown', 'txt', 'abm'];
  function fileKind(file) {
    const name = String(file?.name || '');
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    return KINDS.includes(ext) ? ext : '';
  }
  function baseNameOf(file) { return String(file?.name || 'Imported book').replace(/\.[^.]+$/, '') || 'Imported book'; }

  async function readBookFile(file) {
    let kind = fileKind(file);
    if (!kind && BOOKS.detect) kind = await BOOKS.detect(file);
    if (!kind) throw new Error('This file could not be recognized. Choose an EPUB, PDF, TXT, DOCX or Markdown file, or a .cast script.');
    const base = baseNameOf(file);
    let result;
    if (kind === 'epub') result = await BOOKS.epub(file);
    else if (kind === 'docx') result = await BOOKS.docx(file);
    else if (kind === 'abm') result = await BOOKS.reviewArchive(file);
    else if (kind === 'pdf') {
      if (typeof window.readAudiobookPdf !== 'function') throw new Error('PDF support did not load. Reload the page and try again.');
      const pdf = await window.readAudiobookPdf(file, message => setStatus('studio-book-status', message || ''));
      result = {title: base, author: '', language: 'unknown', chapters: pdf.pages};
    } else if (kind === 'txt') {
      const text = BOOKS.decode ? BOOKS.decode(await file.arrayBuffer()) : await file.text();
      result = BOOKS.plain(text, base, false);
    } else {
      result = BOOKS.plain(await file.text(), base, true);
    }
    return {kind, result};
  }

  function nonEnglishNote(text) {
    const sample = String(text || '').slice(0, 40000);
    const cjk = (sample.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
    const letters = (sample.match(/\p{L}/gu) || []).length || 1;
    return cjk / letters > 0.2 ? ' This text is mostly non-English; the local voices read it with English pronunciation.' : '';
  }

  function applyBook(result, kind, origin) {
    if (!result || !Array.isArray(result.chapters) || !result.chapters.length) throw new Error('No readable chapters were found.');
    const chapters = result.chapters.map(chapter => ({
      title: String(chapter.title || 'Section').replace(/\s+/g, ' ').trim() || 'Section',
      text: String(chapter.text || ''),
      selected: !chapter.supplementary,
      ...(chapter.supplementary ? {supplementary: true} : {}),
    }));
    if (!chapters.some(chapter => chapter.text.trim())) throw new Error('The file has no readable text.');
    book = {title: result.title || 'Untitled', author: result.author || '', chapters};
    segChapterIndex = -1;
    stopPreview();
    markResultStale();
    renderAll();
    const note = nonEnglishNote(chapters.map(chapter => chapter.text).join(' '));
    setStatus('studio-book-status', 'Opened ' + (book.title || 'the book') + '.' + note);
    saveProjectNow();
    track('studio_imported', {kind: kind || 'text', chapters: chapters.length, origin: origin || 'file'});
  }

  async function importFile(file) {
    if (!file || importing) return;
    importing = true;
    setStatus('studio-book-status', 'Reading ' + (file.name || 'the file') + '…');
    try {
      const {kind, result} = await readBookFile(file);
      applyBook(result, kind, 'file');
    } catch (error) {
      setStatus('studio-book-status', error.message || 'The file could not be read.');
      track('studio_import_failed', {kind: fileKind(file) || 'other'});
    } finally {
      importing = false;
      $('studio-file').value = '';
    }
  }

  // ---- .cast scripts -------------------------------------------------------
  function applySpeakerNames(segments) {
    for (const segment of segments || []) {
      if (!segment.dialogue || !segment.speaker) continue;
      const speaker = String(segment.speaker).trim().toLowerCase();
      const match = characters.find(character => !character.builtin && (character.name.toLowerCase() === speaker || (character.aliases || []).some(alias => alias.toLowerCase() === speaker)));
      if (match) segment.voiceType = match.id;
    }
    return segments;
  }

  function derivedSegments(chapter) {
    return applySpeakerNames(CAST.detect(chapter.text || ''));
  }
  function chapterSegments(chapter) {
    return chapter.segments ? chapter.segments : derivedSegments(chapter);
  }

  function applyParsedCast(parsed) {
    characters = normalizeCharacters(parsed.characters);
    const declared = parsed.voices || {};
    const fastIds = new Set(MODES.voices('fast').map(([id]) => id));
    let note = '';
    if (Object.values(declared).some(id => id && !fastIds.has(id)) && engine !== 'enhanced') {
      engine = 'enhanced';
      $('studio-engine').value = 'enhanced';
      note = ' Narration mode switched to Enhanced to keep the voices in this script.';
    }
    const allowed = new Set(voiceList().map(([id]) => id));
    const seed = {};
    for (const character of characters) {
      const wanted = declared[character.id];
      if (wanted && allowed.has(wanted)) seed[character.id] = wanted;
    }
    voices = {};
    remapVoices(seed);
    return note;
  }

  async function openCastFile(file) {
    try {
      const parsed = CAST.parse(await file.text());
      if (!parsed.chapters.length) throw new Error('No readable passages were found in this file.');
      const engineNote = applyParsedCast(parsed);
      const wasOpen = !!book;
      let note;
      if (!book) {
        book = {
          title: parsed.meta.title || baseNameOf(file), author: parsed.meta.author || '', fromCast: true,
          chapters: parsed.chapters.map(chapter => ({
            title: chapter.title || 'Section', text: chapter.segments.map(segment => segment.text).join(' '), selected: true,
            segments: chapter.segments.map(segment => ({...segment})),
          })),
        };
        note = 'Opened the script as a book with ' + parsed.chapters.length + ' chapter' + (parsed.chapters.length === 1 ? '' : 's') + '.';
      } else {
        const applied = Math.min(book.chapters.length, parsed.chapters.length);
        for (let index = 0; index < applied; index++) {
          book.chapters[index].segments = parsed.chapters[index].segments.map(segment => ({...segment}));
          book.chapters[index].selected = true;
        }
        note = 'Applied the script to ' + applied + ' of ' + book.chapters.length + ' chapter' + (book.chapters.length === 1 ? '' : 's') + '.';
        if (parsed.chapters.length !== book.chapters.length) {
          note += ' The script has ' + parsed.chapters.length + ' section' + (parsed.chapters.length === 1 ? '' : 's') + '; only the matching chapters were replaced.';
        }
      }
      const warnings = parsed.warnings?.length ? ' ' + parsed.warnings.join(' ') : '';
      setStatus('studio-cast-status', (note + engineNote + warnings).trim());
      if (!wasOpen) { segChapterIndex = -1; stopPreview(); }
      markResultStale('Cast script applied — generate again to update the download.');
      renderAll();
      saveProjectNow();
      track('studio_cast_loaded', {chapters: parsed.chapters.length, named: Math.max(0, characters.length - 3), mode: engine});
    } catch (error) {
      setStatus('studio-cast-status', error.message || 'The .cast file could not be read.');
    }
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function exportCast() {
    if (!book) { setStatus('studio-cast-status', 'Open a book or a .cast script first.'); return; }
    const casts = new Map();
    book.chapters.forEach((chapter, index) => casts.set(index, {segments: chapterSegments(chapter).map(segment => ({...segment}))}));
    const text = CAST.serialize({
      book: {title: book.title || 'Untitled', author: book.author || '', chapters: book.chapters.map(chapter => ({title: chapter.title}))},
      casts, characters, voices,
    });
    downloadBlob(new Blob([text], {type: 'text/plain;charset=utf-8'}), safeName(book.title) + '.cast');
    setStatus('studio-cast-status', 'Exported a .cast script. Open it in the free multi-voice editor to edit individual lines.');
    track('studio_cast_exported', {chapters: book.chapters.length});
  }

  // ---- Passages and generation --------------------------------------------
  // Shared with the worker: each chapter carries its passages with text and
  // voice already resolved. Dictionary rules change only this text.
  function buildChapters(chapterList) {
    const list = voiceList();
    const allowed = new Set(list.map(([id]) => id));
    const fallback = allowed.has(voices.Narrator) ? voices.Narrator : list[0][0];
    const apply = rules.length ? Store.compileRules(rules) : null;
    const say = text => apply ? apply(text) : String(text || '');
    return (chapterList || []).map(chapter => {
      let passages = [];
      if (!multi) {
        const text = say(chapterText(chapter));
        if (text.trim()) passages = [{text, voice: fallback}];
      } else {
        for (const segment of chapterSegments(chapter)) {
          const text = say(segment.text || '');
          if (!text.trim()) continue;
          const chosen = voices[segment.voiceType];
          passages.push({text, voice: allowed.has(chosen) ? chosen : fallback});
        }
        if (!passages.length) {
          const text = say(chapterText(chapter));
          if (text.trim()) passages = [{text, voice: fallback}];
        }
      }
      return {title: chapter.title || 'Section', passages};
    });
  }

  // ---- Paragraph-level repairs ---------------------------------------------
  // The studio treats each paragraph (or each line of an opened .cast script)
  // as the smallest unit of audio. Every unit is content-addressed by its
  // engine, speed and spoken passages (dictionary rules already applied), so
  // editing one paragraph changes only that paragraph's key and only that
  // paragraph is synthesised again. Audio lives in IndexedDB (studio-library.js)
  // instead of the worker's 7-day chapter cache.
  const FAST_MODEL_TAG = 'paradee-1.3-b569f5e-f68ed875-e2m9b15f691cec3-spellophone0.2.1-ed86c28d848c-8a8e35e21895-mp3-v1';
  const MAX_BLOCK_CHARS = 900;

  function splitSentences(text) {
    const parts = String(text || '').match(/[^.!?\n]+[.!?]+["'”’)\]]*\s*|[^.!?\n]+$/g);
    return (parts || [text]).map(part => part.trim()).filter(Boolean);
  }

  // Paragraphs follow blank lines. Line-wrapped or very long paragraphs are
  // packed into blocks of at most ~900 characters at sentence boundaries so a
  // single repair never re-reads a whole page of text.
  function splitParagraphs(text) {
    const clean = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!clean) return [];
    const out = [];
    for (const raw of clean.split(/\n[ \t]*\n+/)) {
      const block = raw.replace(/[ \t]+\n/g, '\n').trim();
      if (!block) continue;
      if (block.length <= MAX_BLOCK_CHARS) { out.push(block); continue; }
      let buf = '';
      const push = () => { if (buf.trim()) out.push(buf.trim()); buf = ''; };
      for (const line of block.split('\n').map(value => value.trim()).filter(Boolean)) {
        const pieces = line.length > MAX_BLOCK_CHARS ? splitSentences(line) : [line];
        for (const piece of pieces) {
          if (!piece) continue;
          if (buf && buf.length + piece.length + 1 > MAX_BLOCK_CHARS) push();
          buf = buf ? buf + ' ' + piece : piece;
        }
      }
      push();
    }
    return out;
  }

  function blockVoiceSummary(block) {
    const ids = [...new Set(block.passages.map(passage => passage.voice))];
    if (ids.length === 1) return voiceLabel(ids[0]);
    const names = [...new Set(block.passages.map(passage => {
      if (passage.voice === voices.Narrator) return 'Narrator';
      const match = characters.find(character => voices[character.id] === passage.voice);
      return match ? match.name : voiceLabel(passage.voice);
    }))];
    return ids.length + ' voices · ' + names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '');
  }

  // Builds the current paragraph list for a chapter without touching storage.
  // A paragraph edited in this browser keeps its slot through chapter.edits[paragraphIndex];
  // the manuscript text stored on the chapter is never rewritten.
  function chapterBlocks(chapter, chapterIndex) {
    const list = voiceList();
    const allowed = new Set(list.map(([id]) => id));
    const fallback = allowed.has(voices.Narrator) ? voices.Narrator : list[0][0];
    const apply = rules.length ? Store.compileRules(rules) : null;
    const say = text => (apply ? apply(String(text || '')) : String(text || '')).replace(/\s+/g, ' ').trim();
    const voiceFor = type => allowed.has(voices[type]) ? voices[type] : fallback;
    const blocks = [];
    if (Array.isArray(chapter.segments) && chapter.segments.length) {
      for (const segment of chapter.segments) {
        const raw = String(segment.text || '').trim();
        const spoken = say(raw);
        if (!spoken) continue;
        blocks.push({
          chapterIndex, index: blocks.length, raw, original: raw, editable: false,
          passages: [{text: spoken, voice: multi ? voiceFor(segment.voiceType) : fallback}],
        });
      }
      return blocks;
    }
    for (const [index, raw] of splitParagraphs(chapter.text).entries()) {
      const edited = chapter.edits && typeof chapter.edits[index] === 'string' ? chapter.edits[index] : null;
      const text = edited !== null ? edited : raw;
      const spoken = say(text);
      if (!spoken) continue;
      let passages = [];
      if (!multi) passages = [{text: spoken, voice: fallback}];
      else {
        // Detect speakers on the manuscript text, then apply dictionary rules
        // once per passage. Running detection on already-respelled text and
        // respelling each passage again would double a rule whose reading
        // contains the original word (e.g. Mara → Mara Jay becomes Mara Jay Jay).
        const segments = applySpeakerNames(CAST.detect(text));
        for (const segment of segments) {
          const part = say(segment.text || '');
          if (part) passages.push({text: part, voice: voiceFor(segment.voiceType)});
        }
        if (!passages.length) passages = [{text: spoken, voice: fallback}];
      }
      blocks.push({chapterIndex, index, raw: text, original: raw, editable: true, edited: edited !== null, passages});
    }
    return blocks;
  }

  function hexOf(buffer) {
    return [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function sha256Hex(text) {
    if (!(globalThis.crypto && crypto.subtle)) throw new Error('This browser cannot save paragraph audio. Use a current Chrome, Edge, Firefox or Safari.');
    return hexOf(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  }

  function blockKey(block) {
    const engineTag = engine === 'fast' ? 'fast:' + FAST_MODEL_TAG : 'enhanced:kokoro-82m-q8-v1';
    return sha256Hex(JSON.stringify({v: 1, engine: engineTag, speed, passages: block.passages}));
  }

  // Computes a key for every paragraph of the given chapters. Returns
  // [{chapter, blocks}]; each block also carries its position in the chapter.
  async function planChapters(chapters) {
    const plans = [];
    for (const chapter of chapters) {
      const blocks = chapterBlocks(chapter, plans.length);
      for (const [pos, block] of blocks.entries()) {
        block.pos = pos;
        block.key = await blockKey(block);
      }
      plans.push({chapter, blocks});
    }
    return plans;
  }

  function allKeysOf(plans) {
    const keys = [];
    for (const plan of plans) for (const block of plan.blocks) keys.push(block.key);
    return keys;
  }

  function quotaMessage(error) {
    const name = error && error.name;
    const text = String(error && error.message || '');
    if (name === 'QuotaExceededError' || /quota|storage full|insufficient storage/i.test(text)) {
      return 'This browser is out of storage space for paragraph audio. Delete other browser data or free disk space, then try again — paragraphs already saved are kept.';
    }
    return '';
  }

  // Synthesises the given blocks through the existing worker (one chapter item
  // per paragraph) and stores each returned MP3 in the segments store.
  async function synthesizeBlocks(blocks, keepKeys, onProgress) {
    const items = blocks.map(block => ({title: 'Paragraph', passages: block.passages}));
    const blob = await runWorker(items, onProgress);
    const zip = await window.JSZip.loadAsync(blob);
    for (const [index, block] of blocks.entries()) {
      const entry = zip.file(String(index + 1).padStart(3, '0') + '.mp3');
      if (!entry) throw new Error('The audio engine returned an incomplete result. Try again.');
      const audio = await entry.async('blob');
      if (!audio.size) throw new Error('The audio engine returned an empty paragraph. Try again.');
      try {
        await Store.putSegment(block.key, audio, {keepKeys, limitBytes: SEGMENT_LIMIT_BYTES});
      } catch (error) {
        const message = quotaMessage(error);
        if (message) { const quotaError = new Error(message); quotaError.code = 'storage_quota'; throw quotaError; }
        throw error;
      }
    }
  }

  // Joins the saved paragraph clips of each chapter into one MP3 per chapter
  // (MP3 frame streams can be concatenated as-is) and packs them as a ZIP.
  async function zipFromSegments(plans, onProgress) {
    const zip = new window.JSZip();
    const tracks = [];
    for (const plan of plans) {
      const parts = [];
      for (const block of plan.blocks) {
        const audio = await Store.getSegment(block.key);
        if (!audio) return null;
        parts.push(audio);
      }
      if (!parts.length) continue;
      const file = String(tracks.length + 1).padStart(3, '0') + '.mp3';
      zip.file(file, await new Blob(parts, {type: 'audio/mpeg'}).arrayBuffer());
      tracks.push({file, title: plan.chapter.title || 'Section'});
    }
    if (!tracks.length) return null;
    zip.file('chapters.json', JSON.stringify(tracks, null, 2) + '\n');
    return await zip.generateAsync({type: 'blob'}, update => { if (onProgress) onProgress(update.percent); });
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    return value >= 1024 * 1024 ? (value / (1024 * 1024)).toFixed(1) + ' MB' : Math.max(1, Math.round(value / 1024)) + ' KB';
  }

  function stopPreview() {
    const audio = $('studio-seg-audio');
    if (audio) { try { audio.pause(); } catch {} audio.removeAttribute('src'); audio.hidden = true; try { audio.load(); } catch {} }
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    const now = $('studio-seg-now');
    if (now) now.textContent = 'Preview plays the saved audio for one paragraph.';
  }

  function markResultStale(message) {
    if (resultUrl) { URL.revokeObjectURL(resultUrl); resultUrl = null; }
    const result = $('studio-result');
    const link = $('studio-download');
    if (result) result.hidden = true;
    if (link) link.removeAttribute('href');
    if (message) setStatus('studio-status', message);
  }

  async function previewBlock(block) {
    const audio = $('studio-seg-audio');
    const label = $('studio-seg-now');
    try {
      const blob = await Store.getSegment(block.key);
      if (!blob) { setStatus('studio-seg-status', 'Generate paragraph ' + (block.pos + 1) + ' first.'); return; }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(blob);
      audio.hidden = false;
      audio.src = previewUrl;
      audio.load();
      label.textContent = 'Paragraph ' + (block.pos + 1) + ' · ' + formatBytes(blob.size) + ' MP3';
      try { await audio.play(); } catch {}
      track('studio_paragraph_previewed');
    } catch (error) {
      setStatus('studio-seg-status', 'Could not play this paragraph: ' + (error.message || 'unknown error'));
    }
  }

  async function updateSegBatchButton() {
    const button = $('studio-seg-sync');
    if (!button) return;
    const token = ++segBatchToken;
    let missing = 0;
    try {
      const present = await Store.listSegmentKeys();
      for (const chapter of selectedChapters()) {
        for (const block of chapterBlocks(chapter, 0)) {
          const key = await blockKey(block);
          if (!present.has(key)) missing++;
        }
      }
    } catch { missing = 0; }
    if (token !== segBatchToken) return;
    button.disabled = missing === 0 || busy;
    if (missing === 0) button.dataset.keepDisabled = '1'; else delete button.dataset.keepDisabled;
    button.textContent = missing ? 'Regenerate ' + missing + ' paragraph' + (missing === 1 ? '' : 's') + ' needing audio' : 'All selected paragraphs saved';
    button.title = 'Applies to every selected chapter';
  }

  function renderSegmentList(blocks) {
    const list = $('studio-seg-list');
    list.replaceChildren();
    const saved = blocks.filter(block => block.status === 'saved').length;
    const pending = blocks.length - saved;
    $('studio-seg-summary').textContent = blocks.length + ' paragraph' + (blocks.length === 1 ? '' : 's') + ' in this chapter · ' + saved + ' saved' + (pending ? ' · ' + pending + ' need' + (pending === 1 ? 's' : '') + ' audio' : '');
    $('studio-seg-list-empty').hidden = blocks.length > 0;
    for (const block of blocks) {
      const li = document.createElement('li');
      li.className = 'studio-seg-item';
      li.dataset.status = block.status;
      li.dataset.pos = String(block.pos);
      const head = document.createElement('div');
      head.className = 'studio-seg-head';
      const no = document.createElement('span');
      no.className = 'studio-seg-no';
      no.textContent = '¶ ' + (block.pos + 1);
      const badge = document.createElement('span');
      badge.className = 'studio-seg-badge';
      badge.textContent = block.status === 'saved' ? 'Saved' : block.status === 'changed' ? 'Changed' : 'No audio';
      const meta = document.createElement('span');
      meta.className = 'studio-seg-meta';
      meta.textContent = blockVoiceSummary(block) + (block.passages.length > 1 ? ' · ' + block.passages.length + ' passages' : '');
      const actions = document.createElement('div');
      actions.className = 'studio-seg-actions';
      const play = document.createElement('button');
      play.type = 'button'; play.className = 'secondary studio-seg-play'; play.textContent = 'Preview';
      play.disabled = !block.hasAudio;
      if (!block.hasAudio) play.dataset.keepDisabled = '1';
      play.setAttribute('aria-label', 'Preview paragraph ' + (block.pos + 1));
      play.addEventListener('click', () => previewBlock(block));
      actions.append(play);
      if (!block.hasAudio) {
        const regen = document.createElement('button');
        regen.type = 'button'; regen.className = 'secondary studio-seg-regen';
        regen.textContent = block.status === 'changed' ? 'Regenerate' : 'Generate';
        regen.setAttribute('aria-label', regen.textContent + ' paragraph ' + (block.pos + 1));
        regen.addEventListener('click', () => regenerateBlock(block));
        actions.append(regen);
      }
      head.append(no, badge, meta, actions);
      li.append(head);
      if (block.editable) {
        const area = document.createElement('textarea');
        area.className = 'studio-seg-text';
        area.rows = Math.min(10, Math.max(3, Math.ceil(block.raw.length / 60)));
        area.value = block.raw;
        area.spellcheck = false;
        area.setAttribute('aria-label', 'Text of paragraph ' + (block.pos + 1));
        area.addEventListener('change', () => commitBlockEdit(block, area));
        li.append(area);
      } else {
        const p = document.createElement('p');
        p.className = 'studio-seg-readonly';
        p.textContent = block.raw;
        li.append(p);
      }
      list.append(li);
    }
  }

  async function renderSegments() {
    const section = $('studio-seg-section');
    if (!section) return;
    const token = ++segRenderToken;
    const chapters = selectedChapters();
    if (!book || !chapters.length) {
      section.hidden = true;
      segView = {chapter: null, blocks: [], present: new Set()};
      return;
    }
    section.hidden = false;
    if (segChapterIndex < 0 || segChapterIndex >= book.chapters.length || book.chapters[segChapterIndex].selected === false) {
      segChapterIndex = book.chapters.findIndex(chapter => chapter.selected !== false);
    }
    const select = $('studio-seg-chapter');
    const options = book.chapters.map((chapter, index) => ({index, chapter})).filter(item => item.chapter.selected !== false);
    const signature = options.map(item => item.index + ':' + (item.chapter.title || '')).join('|');
    if (select.dataset.signature !== signature) {
      select.replaceChildren();
      for (const item of options) {
        const option = document.createElement('option');
        option.value = String(item.index);
        option.textContent = (item.index + 1) + '. ' + (item.chapter.title || 'Section');
        select.add(option);
      }
      select.dataset.signature = signature;
    }
    select.value = String(segChapterIndex);
    const chapter = book.chapters[segChapterIndex];
    const blocks = chapterBlocks(chapter, segChapterIndex);
    for (const [pos, block] of blocks.entries()) {
      block.pos = pos;
      block.key = await blockKey(block);
    }
    if (token !== segRenderToken) return;
    let present = new Set();
    try { present = await Store.listSegmentKeys(); } catch { present = new Set(); }
    if (token !== segRenderToken) return;
    const manifest = chapter.audioManifest && typeof chapter.audioManifest === 'object' ? chapter.audioManifest : {};
    for (const block of blocks) {
      block.chapter = chapter;
      block.hasAudio = present.has(block.key);
      block.status = block.hasAudio ? 'saved' : (manifest[block.pos] && manifest[block.pos] !== block.key ? 'changed' : 'missing');
    }
    segView = {chapter, blocks, present};
    renderSegmentList(blocks);
    updateSegBatchButton();
  }

  function commitBlockEdit(block, area) {
    const chapter = segView.chapter;
    if (!chapter) return;
    const value = area.value.replace(/\r\n?/g, '\n').trim();
    if (!value) {
      area.value = block.raw;
      setStatus('studio-seg-status', 'A paragraph cannot be empty. Keep at least one word.');
      return;
    }
    if (value === block.original) {
      if (chapter.edits) {
        delete chapter.edits[block.index];
        if (!Object.keys(chapter.edits).length) delete chapter.edits;
      }
    } else {
      chapter.edits = {...(chapter.edits || {}), [block.index]: value};
    }
    saveProjectSoon();
    markResultStale('Paragraph ' + (block.pos + 1) + ' changed — regenerate it to update the audio, then download again.');
    setStatus('studio-seg-status', 'Paragraph ' + (block.pos + 1) + ' text saved. Only paragraphs whose text, voice or rules changed need new audio.');
    track('studio_paragraph_edited');
    renderSummary();
    renderSegments();
  }

  async function refreshDownloadAfterRepair() {
    const chapters = selectedChapters();
    if (!chapters.length) return;
    const plans = await planChapters(chapters);
    $('studio-progress').value = 94;
    setStatus('studio-status', 'Rebuilding your download with the repaired paragraph…');
    const blob = await zipFromSegments(plans, percent => { $('studio-progress').value = 94 + Math.round(percent * 0.05); });
    if (!blob) {
      markResultStale('Paragraph updated. Generate the remaining paragraphs to build the download again.');
      return;
    }
    $('studio-progress').value = 100;
    showResult(blob, plans);
  }

  async function regenerateBlock(block) {
    if (busy || gateChecking) return;
    gateChecking = true;
    let allowed = false;
    try { allowed = await ensureGateDecision(); } finally { gateChecking = false; }
    if (!allowed) return;
    if (!segView.chapter) return;
    const chapter = segView.chapter;
    $('studio-progress-wrap').hidden = false;
    $('studio-progress').value = 5;
    setBusy(true);
    $('studio-cancel').hidden = false;
    setStatus('studio-seg-status', 'Preparing paragraph ' + (block.pos + 1) + '…');
    try {
      const plans = await planChapters(selectedChapters());
      const plan = plans.find(item => item.chapter === chapter);
      const target = plan && plan.blocks[block.pos];
      if (!target) throw new Error('This paragraph is no longer in the chapter.');
      const present = await Store.listSegmentKeys();
      const needsAudio = !present.has(target.key);
      if (needsAudio) {
        const keepKeys = allKeysOf(plans);
        setStatus('studio-seg-status', 'Synthesizing paragraph ' + (block.pos + 1) + ' with ' + modeLabel() + '…');
        setStatus('studio-status', 'Synthesizing paragraph ' + (block.pos + 1) + ' with ' + modeLabel() + '…');
        await synthesizeBlocks([target], keepKeys, percent => { $('studio-progress').value = 5 + Math.round(percent * 0.88); });
        chapter.audioManifest = {...(chapter.audioManifest || {}), [block.pos]: target.key};
        saveProjectSoon();
      }
      const totalParagraphs = plans.reduce((sum, item) => sum + item.blocks.length, 0);
      track('studio_paragraph_regenerated', {synthesized: needsAudio ? 1 : 0, reused: Math.max(0, totalParagraphs - (needsAudio ? 1 : 0)), mode: engine, editable: block.editable});
      setStatus('studio-seg-status', needsAudio ? 'Paragraph ' + (block.pos + 1) + ' regenerated. Other paragraphs were not re-synthesised.' : 'Paragraph ' + (block.pos + 1) + ' already had up-to-date audio.');
      await refreshDownloadAfterRepair();
    } catch (error) {
      if (error && error.name === 'AbortError') setStatus('studio-seg-status', 'Canceled. The paragraph was not changed.');
      else {
        const message = quotaMessage(error) || (error && error.message) || 'The paragraph could not be regenerated.';
        setStatus('studio-seg-status', message);
        setStatus('studio-status', message);
        const reason = (error && error.code) || 'worker_error';
        track('studio_generation_failed', {reason, mode: engine, scope: 'paragraph'});
      }
    } finally {
      setBusy(false);
      $('studio-cancel').hidden = true;
      cancelActive = null;
      renderSegments();
    }
  }

  function setBusy(value) {
    busy = value;
    document.querySelectorAll('#main button, #main input, #main select, #main textarea').forEach(el => {
      if (el.id === 'studio-cancel') { el.disabled = false; return; }
      el.disabled = value || el.dataset.keepDisabled === '1';
    });
  }

  function clearResult() {
    $('studio-result').hidden = true;
    if (resultUrl) { URL.revokeObjectURL(resultUrl); resultUrl = null; }
    $('studio-download').removeAttribute('href');
  }

  function showResult(blob, plans) {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = URL.createObjectURL(blob);
    const link = $('studio-download');
    link.href = resultUrl;
    link.download = safeName(book?.title) + '-audiobook.zip';
    const blocks = plans.reduce((sum, plan) => sum + plan.blocks.length, 0);
    const passages = plans.reduce((sum, plan) => sum + plan.blocks.reduce((count, block) => count + block.passages.length, 0), 0);
    $('studio-result-text').textContent = 'Ready: ' + plans.length + ' chapter' + (plans.length === 1 ? '' : 's') + ' · ' + blocks + ' paragraph' + (blocks === 1 ? '' : 's') + ' (' + passages + ' voice passage' + (passages === 1 ? '' : 's') + ') · ' + (blob.size / (1024 * 1024)).toFixed(1) + ' MB MP3 ZIP (' + modeLabel() + ').';
    $('studio-result').hidden = false;
    setStatus('studio-status', 'Audiobook ready.');
  }

  function runWorker(items, onProgress) {
    return new Promise((resolve, reject) => {
      if (!worker) worker = new Worker(WORKER_SRC);
      const current = worker;
      let settled = false;
      const finish = (error, blob) => {
        if (settled) return;
        settled = true;
        current.onmessage = null; current.onerror = null;
        cancelActive = null;
        if (error) reject(error); else resolve(blob);
      };
      cancelActive = () => {
        if (worker === current) { current.terminate(); worker = null; }
        finish(new DOMException('Canceled', 'AbortError'));
      };
      current.onmessage = ({data}) => {
        if (settled) return;
        if (data.error) {
          const error = new Error(typeof data.error === 'string' ? data.error : 'The audiobook could not be generated.');
          if (data.workerCode) error.code = String(data.workerCode);
          finish(error);
          return;
        }
        if (data.zip) { onProgress(100); finish(null, data.zip); return; }
        if (data.status) setStatus('studio-status', String(data.status).replace(/^Generating section /, 'Synthesizing paragraph ').replace(/^Reusing saved section /, 'Reusing saved paragraph '));
        if (data.progress) {
          const p = data.progress;
          let percent = 0;
          if (p.phase === 'complete') percent = 100;
          else if (p.phase === 'packaging') percent = 99;
          else if (p.totalChars) percent = Math.min(98, Math.max(0, Math.floor(100 * p.completedChars / p.totalChars)));
          onProgress(percent);
        }
      };
      current.onerror = () => {
        if (worker === current) worker = null;
        finish(new Error('The audio worker could not run. Try again.'));
      };
      const list = voiceList().map(([id]) => id);
      const fallback = list.includes(voices.Narrator) ? voices.Narrator : list[0];
      current.postMessage({engine, multiVoice: false, chapters: items, voice: fallback, speed});
    });
  }

  // Generates every paragraph of the selected chapters that has no saved audio
  // yet (new paragraphs, edited text, changed voice, changed rule, other mode
  // or speed) and reuses everything already stored. Then packs the download.
  async function generate() {
    if (busy || gateChecking) return;
    gateChecking = true;
    let allowed = false;
    try { allowed = await ensureGateDecision(); } finally { gateChecking = false; }
    if (!allowed) return;
    $('studio-progress-wrap').hidden = false;
    const chapters = selectedChapters();
    if (!book || !chapters.length) { setStatus('studio-status', 'Select at least one chapter first.'); return; }
    setBusy(true);
    $('studio-cancel').hidden = false;
    $('studio-generate').textContent = 'Generating…';
    $('studio-progress').value = 0;
    setStatus('studio-status', 'Preparing ' + modeLabel() + ' narration…');
    saveProjectNow();
    const started = performance.now();
    const step = {step: 'studio', path: engine, chapters: chapters.length};
    reportStudioUse();
    track('task_start', step);
    try {
      const plans = await planChapters(chapters);
      const keys = allKeysOf(plans);
      if (!keys.length) throw new Error('The selected chapters have no readable text with these settings.');
      const present = await Store.listSegmentKeys();
      const missing = [];
      const seen = new Set();
      for (const plan of plans) for (const block of plan.blocks) {
        if (present.has(block.key) || seen.has(block.key)) continue;
        seen.add(block.key);
        missing.push(block);
      }
      const reused = keys.length - missing.length;
      if (missing.length) {
        setStatus('studio-status', (reused ? 'Reusing ' + reused + ' saved paragraph' + (reused === 1 ? '' : 's') + ' · ' : '') + 'Synthesizing ' + missing.length + ' paragraph' + (missing.length === 1 ? '' : 's') + ' with ' + modeLabel() + '…');
        await synthesizeBlocks(missing, keys, percent => { $('studio-progress').value = Math.round(percent * 0.9); });
      } else {
        setStatus('studio-status', 'All ' + keys.length + ' paragraph' + (keys.length === 1 ? '' : 's') + ' are already saved — packaging your MP3 ZIP…');
      }
      for (const plan of plans) {
        plan.chapter.audioManifest = Object.fromEntries(plan.blocks.map((block, pos) => [pos, block.key]));
      }
      saveProjectSoon();
      $('studio-progress').value = 92;
      const blob = await zipFromSegments(plans, percent => { $('studio-progress').value = 92 + Math.round(percent * 0.07); });
      if (!blob) throw new Error('Some paragraphs still have no audio. Generate them again.');
      $('studio-progress').value = 100;
      showResult(blob, plans);
      const durationMs = Math.round(performance.now() - started);
      const voicesMode = multi ? 'dialogue' : 'single';
      track('studio_generated', {chapters: chapters.length, mode: engine, voices: voicesMode, rules: rules.length, named: Math.max(0, characters.length - 3), duration_s: Math.round(durationMs / 1000), paragraphs: keys.length, synthesized: missing.length, reused});
      track('task_complete', {...step, duration_ms: durationMs, voices: voicesMode});
      if (gate.orderId) {
        try {
          const key = 'audiobook-studio-paid-use-' + String(gate.orderId).slice(0, 60);
          if (!localStorage.getItem(key)) {
            localStorage.setItem(key, '1');
            track('first_paid_use', {offer_id: OFFER_ID, moment: 'generate'});
          }
        } catch {}
      }
    } catch (error) {
      if (error && error.name === 'AbortError') setStatus('studio-status', 'Canceled. Nothing was downloaded.');
      else {
        setStatus('studio-status', quotaMessage(error) || (error && error.message) || 'Generation failed.');
        const reason = (error && error.code) || 'worker_error';
        track('studio_generation_failed', {reason, mode: engine});
        track('task_error', {...step, reason});
      }
    } finally {
      setBusy(false);
      $('studio-cancel').hidden = true;
      $('studio-generate').textContent = 'Generate audiobook';
      cancelActive = null;
      renderSegments();
    }
  }

  // ---- Wiring --------------------------------------------------------------
  function wire() {
    $('studio-choose').addEventListener('click', () => $('studio-file').click());
    $('studio-file').addEventListener('change', event => { if (event.target.files[0]) importFile(event.target.files[0]); });
    for (const name of ['dragenter', 'dragover', 'dragleave', 'drop']) {
      $('studio-choose').addEventListener(name, event => {
        event.preventDefault();
        $('studio-choose').classList.toggle('drag-over', ['dragenter', 'dragover'].includes(name));
        if (name === 'drop' && event.dataTransfer?.files?.length === 1) importFile(event.dataTransfer.files[0]);
      });
    }
    $('studio-use-paste').addEventListener('click', () => {
      const text = $('studio-paste-text').value.trim();
      if (!text) { setStatus('studio-book-status', 'Paste some text first.'); return; }
      try { applyBook(BOOKS.plain(text, 'Pasted text'), 'text', 'paste'); track('studio_text_pasted'); }
      catch (error) { setStatus('studio-book-status', error.message); }
    });
    $('studio-change-book').addEventListener('click', () => {
      if (busy) return;
      book = null;
      segChapterIndex = -1;
      stopPreview();
      markResultStale();
      renderAll();
      setStatus('studio-book-status', 'Choose a book. Your characters and dictionary rules are kept.');
      track('studio_book_reset');
    });
    $('studio-select-all').addEventListener('click', () => { if (!book) return; book.chapters.forEach(chapter => { chapter.selected = true; }); renderChapters(); renderSummary(); saveProjectSoon(); renderSegments(); });
    $('studio-select-none').addEventListener('click', () => { if (!book) return; book.chapters.forEach(chapter => { chapter.selected = false; }); renderChapters(); renderSummary(); saveProjectSoon(); renderSegments(); });

    $('studio-add-character').addEventListener('click', () => {
      const input = $('studio-new-character');
      const added = addCharacter(input.value);
      if (added) { input.value = ''; track('studio_cast_edit', {origin: 'add'}); }
    });
    $('studio-new-character').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); $('studio-add-character').click(); } });
    $('studio-import-cast').addEventListener('click', () => $('studio-cast-file').click());
    $('studio-cast-file').addEventListener('change', async event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (file) await openCastFile(file);
    });
    $('studio-export-cast').addEventListener('click', exportCast);
    $('studio-save-library').addEventListener('click', saveCastToLibrary);

    $('studio-dict-add').addEventListener('click', addRule);
    for (const id of ['studio-dict-from', 'studio-dict-to']) {
      $(id).addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addRule(); } });
    }

    $('studio-engine').addEventListener('change', () => {
      if (busy) return;
      engine = $('studio-engine').value === 'enhanced' ? 'enhanced' : 'fast';
      remapVoices();
      markResultStale('Narration mode changed — saved paragraphs for the other mode are kept; generate again to update the download.');
      renderAll();
      saveProjectSoon();
      track('studio_setting', {setting: 'engine', value: engine});
    });
    $('studio-speed').addEventListener('change', () => {
      speed = Number($('studio-speed').value) || 1;
      renderChapters(); renderSummary(); saveProjectSoon();
      markResultStale('Reading speed changed — generate again to update the download.');
      renderSegments();
    });
    $('studio-multi').addEventListener('change', () => {
      multi = $('studio-multi').checked;
      renderSummary(); saveProjectSoon();
      markResultStale('Dialogue voice setting changed — generate again to update the download.');
      renderSegments();
    });

    $('studio-seg-chapter').addEventListener('change', event => {
      const index = Number(event.target.value);
      if (Number.isInteger(index) && book && book.chapters[index]) {
        segChapterIndex = index;
        stopPreview();
        setStatus('studio-seg-status', '');
        renderSegments();
      }
    });
    $('studio-seg-sync').addEventListener('click', () => { generate(); });

    $('studio-generate').addEventListener('click', generate);
    $('studio-cancel').addEventListener('click', () => { cancelActive?.(); });
    $('studio-download').addEventListener('click', () => track('studio_downloaded', {chapters: selectedChapters().length}));
  }

  // Exposed for tests and future gate wiring: nothing here touches the network.
  window.AudiobookStudio = {
    state: () => ({engine, speed, multi, rules: rules.map(rule => ({...rule})), characters: characters.map(character => ({...character})), voices: {...voices}, library: library.map(entry => ({...entry})), bookChapters: book ? book.chapters.length : 0, gate: {state: gate.state, checkoutEnabled: gate.checkoutEnabled}}),
    buildChapters: () => buildChapters(selectedChapters()),
    applyRuleText: (text, list) => Store.applyRules(text, list),
    segments: () => ({chapter: segChapterIndex, blocks: segView.blocks.map(block => ({pos: block.pos, index: block.index, key: block.key, status: block.status, editable: block.editable}))}),
    paragraphPlan: async () => (await planChapters(selectedChapters())).map(plan => ({title: plan.chapter.title, blocks: plan.blocks.map(block => ({pos: block.pos, key: block.key, text: block.raw, voices: block.passages.map(passage => passage.voice)}))})),
  };

  wire();
  remapVoices();
  renderAll();
  restore();
  gate.ready = initGate();
})();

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
  const WORKER_SRC = '/narration-worker.js?v=20261223c';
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

  // ---- Access gate (US$9.99 founding price, one-time unlock) -------------------------------
  // Editing, importing, the character library and the dictionary are free.
  // Generating and downloading need a signed-in Google account with a completed
  // Production Studio order. GET /api/account/entitlements owns that decision.
  const ACCESS_ENDPOINT = '/api/account/entitlements';
  const OFFER_ID = 'production-studio';
  const OFFER_VARIANT = 'one-time';
  const gate = {state: 'loading', checkoutEnabled: false, priceInfo: {currency: 'USD', amountMinor: 999}, busy: false, poll: 0, timer: null, ready: null, orderId: null, paywallShown: false};
  let gateTracked = '';

  function priceLabel(price) {
    const minor = price && typeof price.amountMinor === 'number' && Number.isFinite(price.amountMinor) ? price.amountMinor : 999;
    const amount = (minor / 100).toFixed(2);
    return (price && price.currency && price.currency !== 'USD' ? price.currency + ' ' : 'US$') + amount;
  }

  function renderGate() {
    const box = $('studio-access');
    if (!box) return;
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
  // remaining characters with that role's default or an unused voice.
  function remapVoices(seed) {
    const list = voiceList();
    const allowed = new Set(list.map(([id]) => id));
    const used = new Set();
    const next = {};
    for (const character of characters) {
      const want = seed && character.id in seed ? seed[character.id] : voices[character.id];
      if (want && allowed.has(want) && !used.has(want)) { next[character.id] = want; used.add(want); }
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
      input.addEventListener('change', () => { chapter.selected = input.checked; renderSummary(); saveProjectSoon(); });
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
  }

  // ---- Project persistence -------------------------------------------------
  function projectSnapshot() {
    if (!book) return null;
    return {
      title: book.title || '', author: book.author || '', fromCast: !!book.fromCast,
      chapters: book.chapters.map(chapter => ({
        title: chapter.title || 'Section', text: chapter.text || '', selected: chapter.selected !== false,
        ...(chapter.supplementary ? {supplementary: true} : {}),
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
        ...(Array.isArray(chapter.segments) ? {segments: chapter.segments.map(segment => ({...segment}))} : {}),
      })),
    };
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

  function showResult(blob, chapters, items) {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = URL.createObjectURL(blob);
    const link = $('studio-download');
    link.href = resultUrl;
    link.download = safeName(book?.title) + '-audiobook.zip';
    const passages = items.reduce((sum, item) => sum + item.passages.length, 0);
    $('studio-result-text').textContent = 'Ready: ' + chapters.length + ' chapter' + (chapters.length === 1 ? '' : 's') + ' · ' + passages + ' passage' + (passages === 1 ? '' : 's') + ' · ' + (blob.size / (1024 * 1024)).toFixed(1) + ' MB MP3 ZIP (' + modeLabel() + ').';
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
        if (data.status) setStatus('studio-status', data.status);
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

  async function generate() {
    if (busy || gateChecking) return;
    gateChecking = true;
    let allowed = false;
    try { allowed = await ensureGateDecision(); } finally { gateChecking = false; }
    if (!allowed) return;
    $('studio-progress-wrap').hidden = false;
    const chapters = selectedChapters();
    if (!book || !chapters.length) { setStatus('studio-status', 'Select at least one chapter first.'); return; }
    const items = buildChapters(chapters).filter(item => item.passages.length);
    if (!items.length) { setStatus('studio-status', 'The selected chapters have no readable text with these settings.'); return; }
    clearResult();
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
      const blob = await runWorker(items, percent => { $('studio-progress').value = percent; });
      showResult(blob, chapters, items);
      const durationMs = Math.round(performance.now() - started);
      const voicesMode = multi ? 'dialogue' : 'single';
      track('studio_generated', {chapters: chapters.length, mode: engine, voices: voicesMode, rules: rules.length, named: Math.max(0, characters.length - 3), duration_s: Math.round(durationMs / 1000)});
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
        setStatus('studio-status', (error && error.message) || 'Generation failed.');
        const reason = (error && error.code) || 'worker_error';
        track('studio_generation_failed', {reason, mode: engine});
        track('task_error', {...step, reason});
      }
    } finally {
      setBusy(false);
      $('studio-cancel').hidden = true;
      $('studio-generate').textContent = 'Generate audiobook';
      cancelActive = null;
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
      renderAll();
      setStatus('studio-book-status', 'Choose a book. Your characters and dictionary rules are kept.');
      track('studio_book_reset');
    });
    $('studio-select-all').addEventListener('click', () => { if (!book) return; book.chapters.forEach(chapter => { chapter.selected = true; }); renderChapters(); renderSummary(); saveProjectSoon(); });
    $('studio-select-none').addEventListener('click', () => { if (!book) return; book.chapters.forEach(chapter => { chapter.selected = false; }); renderChapters(); renderSummary(); saveProjectSoon(); });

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
      renderAll();
      saveProjectSoon();
      track('studio_setting', {setting: 'engine', value: engine});
    });
    $('studio-speed').addEventListener('change', () => {
      speed = Number($('studio-speed').value) || 1;
      renderChapters(); renderSummary(); saveProjectSoon();
    });
    $('studio-multi').addEventListener('change', () => {
      multi = $('studio-multi').checked;
      renderSummary(); saveProjectSoon();
    });

    $('studio-generate').addEventListener('click', generate);
    $('studio-cancel').addEventListener('click', () => { cancelActive?.(); });
    $('studio-download').addEventListener('click', () => track('studio_downloaded', {chapters: selectedChapters().length}));
  }

  // Exposed for tests and future gate wiring: nothing here touches the network.
  window.AudiobookStudio = {
    state: () => ({engine, speed, multi, rules: rules.map(rule => ({...rule})), characters: characters.map(character => ({...character})), voices: {...voices}, library: library.map(entry => ({...entry})), bookChapters: book ? book.chapters.length : 0, gate: {state: gate.state, checkoutEnabled: gate.checkoutEnabled}}),
    buildChapters: () => buildChapters(selectedChapters()),
    applyRuleText: (text, list) => Store.applyRules(text, list),
  };

  wire();
  remapVoices();
  renderAll();
  restore();
  gate.ready = initGate();
})();

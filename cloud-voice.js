/* Free cloud narration picker.

   Off by default: nothing leaves the device until the visitor ticks the box.
   Selected passages go to the same-origin /api/narrate relay, which forwards
   them to Microsoft's speech service for every modern browser; local voices
   always stay available as the fallback. */
(() => {
  const $ = id => document.getElementById(id);
  const say = text => { const el = $('cloud-voice-status'); if (el) el.textContent = text; };
  let catalog = null, loading = null;
  let rolesBuilt = false, roleWanted = null, unlocked = false, manualLocale = false;
  // Single-voice cloud narration is free up to 10,000 characters per run;
  // multi-voice is capped at 5,000 for every account while rate limits are
  // tested. The Production studio unlock lifts the single-voice cap.
  const FREE_LIMIT = 10000;
  const MULTI_LIMIT = 5000;
  // Preferred region per language when the book only carries a bare code.
  const DEFAULT_LOCALE = {
    en: 'en-US', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR', de: 'de-DE', fr: 'fr-FR', es: 'es-ES',
    pt: 'pt-BR', it: 'it-IT', ru: 'ru-RU', uk: 'uk-UA', ar: 'ar-SA', hi: 'hi-IN', tr: 'tr-TR',
    pl: 'pl-PL', sv: 'sv-SE', nl: 'nl-NL', da: 'da-DK', nb: 'nb-NO', fi: 'fi-FI', cs: 'cs-CZ',
    ro: 'ro-RO', id: 'id-ID', vi: 'vi-VN', th: 'th-TH', el: 'el-GR', he: 'he-IL', ca: 'ca-ES',
    fa: 'fa-IR', hu: 'hu-HU', sk: 'sk-SK', bg: 'bg-BG', hr: 'hr-HR', sr: 'sr-RS', sl: 'sl-SI',
    lt: 'lt-LT', lv: 'lv-LV', et: 'et-EE', is: 'is-IS', ms: 'ms-MY', fil: 'fil-PH', sw: 'sw-KE',
    af: 'af-ZA', sq: 'sq-AL', mk: 'mk-MK', bs: 'bs-BA', ka: 'ka-GE', az: 'az-AZ', kk: 'kk-KZ',
    uz: 'uz-UZ', mn: 'mn-MN', my: 'my-MM', km: 'km-KH', lo: 'lo-LA', si: 'si-LK', ne: 'ne-NP',
    ta: 'ta-IN', te: 'te-IN', ur: 'ur-PK', bn: 'bn-BD', gu: 'gu-IN', mr: 'mr-IN', kn: 'kn-IN',
    ml: 'ml-IN', pa: 'pa-IN', ps: 'ps-AF',
  };

  const use = () => Boolean($('cloud-voice-use')?.checked);
  const voice = () => ($('cloud-narrator')?.value || '').trim();
  const speaker = entry => {
    const name = entry.id.split('-').pop().replace(/Neural$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    return name + ' · ' + (entry.gender === 'Female' ? 'female' : 'male');
  };
  const summary = () => catalog.length + ' cloud voices in ' + new Set(catalog.map(entry => entry.locale)).size + ' language and region options.';

  function preferredLocale() {
    const language = String(window.AudiobookWorkbench?.getBook?.()?.language || '');
    const tag = language.toLowerCase().replace(/_/g, '-');
    if (!tag || tag === 'unknown') return '';
    const match = /^([a-z]{2,3})(?:-([a-z0-9]+))?/i.exec(tag);
    if (!match) return '';
    const [, base, region] = match;
    // Traditional Chinese tags should not land on the Simplified default.
    if (base === 'zh' && /^(zh-(tw|mo|hk|hant))/.test(tag)) {
      const wanted = /^zh-(tw|mo)|hant/.test(tag) ? 'zh-TW' : 'zh-HK';
      if (catalog.some(entry => entry.locale === wanted)) return wanted;
    }
    const exact = region && region.length === 2 ? base + '-' + region.toUpperCase() : '';
    if (exact && catalog.some(entry => entry.locale === exact)) return exact;
    const fallback = DEFAULT_LOCALE[base] || '';
    if (fallback && catalog.some(entry => entry.locale === fallback)) return fallback;
    const loose = catalog.find(entry => entry.locale.toLowerCase().startsWith(base + '-'));
    return loose ? loose.locale : '';
  }

  // Follow the book's detected language unless the visitor picked a locale by
  // hand. A newly imported book resets the manual flag and matches again.
  function applyAutoLocale() {
    if (!catalog || manualLocale) return false;
    const language = $('cloud-language');
    if (!language) return false;
    const preferred = preferredLocale();
    if (!preferred || language.value === preferred) return false;
    language.value = preferred;
    fillVoices();
    return true;
  }

  function syncLanguage(reset) {
    if (reset) manualLocale = false;
    applyAutoLocale();
    sync();
  }

  function localeList() {
    const language = $('cloud-language');
    if (!language || !catalog) return [];
    return catalog.filter(entry => entry.locale === language.value).sort((a, b) => speaker(a).localeCompare(speaker(b)));
  }

  // Cloud dialogue roles reuse the narrator chosen above plus one male and one
  // female cloud voice from the same language. Some languages only ship one
  // voice; the roles then fall back to that voice and the note says so.
  function buildRoles() {
    if (rolesBuilt || $('cloud-roles')) return;
    const grid = $('cloud-language')?.closest('.audio-grid, .work-settings');
    if (!grid) return;
    const wrap = document.createElement('div');
    wrap.className = grid.className;
    wrap.id = 'cloud-roles';
    wrap.hidden = true;
    for (const [id, title] of [['cloud-male', 'Male dialogue voice'], ['cloud-female', 'Female dialogue voice']]) {
      const box = document.createElement('div');
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = title;
      const select = document.createElement('select');
      select.id = id;
      select.disabled = true;
      box.append(label, select);
      wrap.append(box);
    }
    const note = document.createElement('p');
    note.id = 'cloud-roles-note';
    note.className = 'work-hint';
    note.hidden = true;
    grid.after(wrap, note);
    for (const id of ['cloud-male', 'cloud-female']) $(id).addEventListener('change', () => {
      $(id).dispatchEvent(new CustomEvent('cloud-voice-change', { bubbles: true }));
    });
    rolesBuilt = true;
  }

  function populateRoles() {
    buildRoles();
    const language = $('cloud-language'), narratorEl = $('cloud-narrator');
    const male = $('cloud-male'), female = $('cloud-female');
    if (!language || !narratorEl || !male || !female || !catalog) return;
    const list = localeList();
    if (!list.length) return;
    const narrator = list.some(entry => entry.id === narratorEl.value) ? narratorEl.value : list[0].id;
    const wanted = roleWanted;
    roleWanted = null;
    const keeps = !wanted && list.some(entry => entry.id === male.value) && list.some(entry => entry.id === female.value);
    const options = () => list.map(entry => {
      const option = document.createElement('option');
      option.value = entry.id;
      option.textContent = speaker(entry);
      return option;
    });
    male.replaceChildren(...options());
    female.replaceChildren(...options());
    if (wanted && list.some(entry => entry.id === wanted.male) && list.some(entry => entry.id === wanted.female)) {
      male.value = wanted.male;
      female.value = wanted.female;
      return;
    }
    if (keeps) return;
    const pool = list.filter(entry => entry.id !== narrator);
    const malePick = pool.find(entry => entry.gender === 'Male') || pool[0] || list[0];
    const femalePool = pool.filter(entry => entry.id !== malePick.id);
    const femalePick = femalePool.find(entry => entry.gender === 'Female') || pool.find(entry => entry.gender === 'Female') || femalePool[0] || list[0];
    male.value = malePick.id;
    female.value = femalePick.id;
  }

  function hasTwoVoices() {
    return localeList().length > 1;
  }

  function syncRoles() {
    buildRoles();
    const wrap = $('cloud-roles'), note = $('cloud-roles-note');
    const dialogue = Boolean($('dialogue-voices')?.checked);
    const on = use() && dialogue && Boolean(catalog);
    if (wrap) {
      wrap.hidden = !on;
      for (const select of wrap.querySelectorAll('select')) select.disabled = !on;
    }
    if (!note) return;
    note.hidden = !on;
    if (!on) { note.replaceChildren(); return; }
    note.replaceChildren();
    const two = hasTwoVoices();
    note.append(two
      ? 'Cloud dialogue uses the narrator above plus the male and female voices chosen here; unclear lines stay with the narrator. '
      : 'This cloud language has only one voice, so every role uses it. ');
    note.append('Cloud multi-voice is limited to short runs of up to ' + MULTI_LIMIT.toLocaleString() + ' characters for now, for every account, while we test rate limits. Local voices stay free and unlimited.');
  }

  function fillVoices() {
    const language = $('cloud-language'), target = $('cloud-narrator');
    if (!language || !target || !catalog) return;
    const current = target.value;
    const list = localeList();
    target.replaceChildren(...list.map(entry => {
      const option = document.createElement('option');
      option.value = entry.id;
      option.textContent = speaker(entry);
      return option;
    }));
    if (list.some(entry => entry.id === current)) target.value = current;
    populateRoles();
  }

  function fillLanguages() {
    const language = $('cloud-language');
    if (!language || !catalog) return;
    const names = new Map();
    for (const entry of catalog) if (!names.has(entry.locale)) names.set(entry.locale, entry.name);
    const current = language.value;
    language.replaceChildren(...[...names].sort((a, b) => a[1].localeCompare(b[1])).map(([locale, name]) => {
      const option = document.createElement('option');
      option.value = locale;
      option.textContent = name;
      return option;
    }));
    const preferred = preferredLocale();
    language.value = names.has(current) ? current : (preferred || 'en-US');
    if (!language.value) language.value = [...names.keys()][0];
    fillVoices();
  }

  async function load() {
    if (catalog) return catalog;
    if (loading) return loading;
    loading = (async () => {
      try {
        const response = await fetch('/cloud-voices.json', { headers: { Accept: 'application/json' } });
        if (!response.ok) throw Error('unavailable');
        const list = await response.json();
        if (!Array.isArray(list) || !list.length) throw Error('empty');
        catalog = list;
        fillLanguages();
        say(summary());
        return catalog;
      } catch {
        catalog = null;
        // Keep the choice visible and unchanged. Only the visitor may switch
        // narration engines; toggling the control also permits a catalog retry.
        say('The cloud voice list did not load. Turn cloud narration off to use a local voice, or switch it off and on to retry.');
        return null;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  // Searching is local. Only an explicit selection changes the book's voice.
  function installSearch() {
    const language = $('cloud-language'), narrator = $('cloud-narrator');
    const grid = language?.closest('.audio-grid, .work-settings');
    if (!grid || !narrator || $('cloud-search')) return;
    const panel = document.createElement('div');
    panel.id = 'cloud-search';
    panel.className = grid.className;
    panel.hidden = true;
    const field = (tag, id, title) => {
      const box = document.createElement('div');
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = title;
      const control = document.createElement(tag);
      control.id = id;
      box.append(label, control);
      panel.append(box);
      return control;
    };
    const search = field('input', 'cloud-query', 'Find a voice');
    search.type = 'search';
    Object.assign(search.style, {width: '100%', minHeight: '42px', padding: '8px 12px', boxSizing: 'border-box', border: '1px solid var(--line, #d9ded3)', borderRadius: '8px'});
    search.placeholder = 'Language, region or voice name';
    search.autocomplete = 'off';
    const results = field('select', 'cloud-matches', 'Matching voices');
    const selected = document.createElement('p');
    selected.id = 'cloud-current';
    selected.className = 'work-hint';
    selected.setAttribute('role', 'status');
    const update = () => {
      const searching = !!search.value.trim();
      grid.hidden = searching && use();
      selected.hidden = !searching || !use();
      selected.textContent = 'Current voice: ' + (narrator.selectedOptions[0]?.textContent || '') +
        ' · ' + (language.selectedOptions[0]?.textContent || '');
    };
    $('cloud-voice-use').addEventListener('change', update);
    narrator.addEventListener('change', update);
    const codes = new Set(catalog.flatMap(entry => entry.locale.toLowerCase().split('-')));
    const render = () => {
      const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);

      const matches = terms.length ? catalog.filter(entry => {
        const words = [entry.name, entry.locale, entry.id, speaker(entry)].join(' ').toLowerCase();
        return terms.every(term => /^(male|female)$/.test(term)
          ? entry.gender.toLowerCase() === term
          : codes.has(term) ? entry.locale.toLowerCase().split('-').includes(term) : words.includes(term));
      }) : [];
      update();
      results.parentElement.hidden = !terms.length;
      const prompt = new Option(matches.length ? 'Choose a voice (' + matches.length + ')' : 'No matches. Try another name.', '');
      prompt.disabled = true; prompt.selected = true;
      results.replaceChildren(prompt, ...matches.map(entry =>
        new Option(entry.name + ' · ' + speaker(entry), entry.id)));
    };
    search.addEventListener('input', render);
    results.addEventListener('change', () => {
      const entry = catalog.find(item => item.id === results.value);
      if (!entry || !use() || narrator.disabled) return;
      manualLocale = true;
      language.value = entry.locale;
      fillVoices();
      narrator.value = entry.id;
      update();
      narrator.dispatchEvent(new Event('change', { bubbles: true }));
      results.focus();
    });
    grid.before(panel, selected);
    render();
  }
  function sync() {
    const on = use();
    for (const id of ['cloud-language', 'cloud-narrator']) {
      const el = $(id);
      if (el) el.disabled = !on || !catalog;
    }
    syncRoles();
    if (!catalog) return;
    installSearch();
    if ($('cloud-search')) $('cloud-search').hidden = !on;
    if (on) {
      const langLabel = $('cloud-language')?.selectedOptions?.[0]?.textContent || '';
      const bookBase = String(window.AudiobookWorkbench?.getBook?.()?.language || '').toLowerCase().split(/[-_]/)[0];
      const autoNote = !manualLocale && bookBase && bookBase !== 'en' && bookBase !== 'unknown' && langLabel
        ? ' Language matched to your book text: ' + langLabel + '.' : '';
      say('Selected text is sent through our server to Microsoft\'s speech service to make the audio. We do not store it. Local voices stay available.' + autoNote + (unlocked
        ? ' Single-voice cloud narration is unlimited with your Production studio unlock; cloud multi-voice stays capped at ' + MULTI_LIMIT.toLocaleString() + ' characters per run while we test rate limits.'
        : ' Free single-voice cloud runs are limited to ' + FREE_LIMIT.toLocaleString() + ' characters per run; local voices are unlimited. Cloud multi-voice is capped at ' + MULTI_LIMIT.toLocaleString() + ' characters per run.'));
    }
    else say(summary() + ' Synthesized by Microsoft\'s speech service through our server when you switch them on.');
  }

  function roleVoices() {
    if (!use()) return null;
    const narrator = voice();
    if (!narrator) return null;
    const male = $('cloud-male')?.value || narrator;
    const female = $('cloud-female')?.value || narrator;
    return { Narrator: narrator, 'Male dialogue': male, 'Female dialogue': female };
  }

  function roleLabels() {
    const chosen = roleVoices();
    if (!chosen) return null;
    const title = id => {
      for (const select of [$('cloud-narrator'), $('cloud-male'), $('cloud-female')]) {
        const option = select && [...select.options].find(item => item.value === id);
        if (option) return option.textContent;
      }
      return id;
    };
    return { Narrator: title(chosen.Narrator), 'Male dialogue': title(chosen['Male dialogue']), 'Female dialogue': title(chosen['Female dialogue']) };
  }

  async function sample(text, voiceId, rate, signal) {
    const speech = window.AudiobookCloudSpeech;
    if (!speech || !voiceId) throw Error('init_failed');
    const lang = await speech.localeFor(voiceId);
    return new Blob(await speech.speak(text, voiceId, lang, rate, signal), { type: 'audio/mpeg' });
  }

  function boot() {
    const block = $('cloud-voice-block'), fallback = $('cloud-voice-fallback');
    if (!block) return;
    if (!window.fetch) {
      block.hidden = true;
      if (fallback) {
        fallback.textContent = 'Cloud narration needs a browser with fetch support. You can use the local English voices above.';
        fallback.hidden = false;
      }
      return;
    }
    block.hidden = false;
    if (fallback) fallback.hidden = true;
    const box = $('cloud-voice-use');
    if (!box) return;
    box.addEventListener('change', () => {
      if (box.checked) load().then(sync);
      else sync();
      box.dispatchEvent(new CustomEvent('cloud-voice-change', { bubbles: true }));
    });
    $('cloud-language')?.addEventListener('change', () => { manualLocale = true; fillVoices(); $('cloud-language').dispatchEvent(new CustomEvent('cloud-voice-change', { bubbles: true })); });
    $('cloud-narrator')?.addEventListener('change', () => $('cloud-narrator').dispatchEvent(new CustomEvent('cloud-voice-change', { bubbles: true })));
    $('dialogue-voices')?.addEventListener('change', () => queueMicrotask(syncRoles));
    sync();
    if ('requestIdleCallback' in window) requestIdleCallback(() => load(), { timeout: 4000 });
    else setTimeout(() => load(), 1500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  window.AudiobookCloud = {
    use,
    voice,
    load,
    sample,
    FREE_LIMIT,
    MULTI_LIMIT,
    syncLanguage,
    roleVoices,
    roleLabels,
    syncRoles,
    setUnlocked: value => { unlocked = Boolean(value); sync(); },
    setRoles: (male, female) => {
      roleWanted = { male: male || '', female: female || '' };
      populateRoles();
      syncRoles();
      try { window.dispatchEvent(new CustomEvent('cloud-voice-change')); } catch {}
    },
    rate: speed => Math.max(-50, Math.min(100, Math.round((Number(speed) - 1) * 100))),
    label: () => {
      const option = $('cloud-narrator')?.selectedOptions?.[0];
      const language = $('cloud-language')?.selectedOptions?.[0];
      return option ? option.textContent + (language ? ' · ' + language.textContent : '') : 'Cloud voice';
    }
  };
})();

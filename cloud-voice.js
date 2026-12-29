/* Free cloud narration picker.

   Off by default: nothing leaves the device until the visitor ticks the box.
   The browser opens the speech WebSocket directly. The existing Edge-only
   picker is a product availability rule, not a diagnosis of transport errors. */
(() => {
  const $ = id => document.getElementById(id);
  const say = text => { const el = $('cloud-voice-status'); if (el) el.textContent = text; };
  const EDGE = /\bEdg(?:A|iOS)?\//.test(navigator.userAgent || '');
  let catalog = null, loading = null;

  const use = () => Boolean($('cloud-voice-use')?.checked);
  const voice = () => ($('cloud-narrator')?.value || '').trim();
  const speaker = entry => {
    const name = entry.id.split('-').pop().replace(/Neural$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    return name + ' · ' + (entry.gender === 'Female' ? 'female' : 'male');
  };
  const summary = () => catalog.length + ' cloud voices in ' + new Set(catalog.map(entry => entry.locale)).size + ' language and region options.';

  function preferredLocale() {
    const language = String(window.AudiobookWorkbench?.getBook?.()?.language || '');
    const match = /^([a-z]{2,3})(?:[-_]([A-Za-z]{2}))?/i.exec(language);
    if (!match) return '';
    const [, base, region] = match;
    const exact = region ? base.toLowerCase() + '-' + region.toUpperCase() : '';
    if (exact && catalog.some(entry => entry.locale === exact)) return exact;
    const loose = catalog.find(entry => entry.locale.toLowerCase().startsWith(base.toLowerCase() + '-'));
    return loose ? loose.locale : '';
  }

  function fillVoices() {
    const language = $('cloud-language'), target = $('cloud-narrator');
    if (!language || !target || !catalog) return;
    const current = target.value;
    const list = catalog.filter(entry => entry.locale === language.value).sort((a, b) => speaker(a).localeCompare(speaker(b)));
    target.replaceChildren(...list.map(entry => {
      const option = document.createElement('option');
      option.value = entry.id;
      option.textContent = speaker(entry);
      return option;
    }));
    if (list.some(entry => entry.id === current)) target.value = current;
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
    if (!catalog) return;
    installSearch();
    if ($('cloud-search')) $('cloud-search').hidden = !on;
    if (on) say('Your browser sends the text to Microsoft\'s speech service to make the audio. It goes straight from your browser, not through our servers. Local voices stay available.');
    else say(summary() + ' Synthesized by Microsoft\'s speech service when you switch them on.');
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
    if (!EDGE) {
      block.hidden = true;
      if (fallback) {
        fallback.textContent = 'Cloud narration is not offered here. You can use the local English voices above.';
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
    $('cloud-language')?.addEventListener('change', () => { fillVoices(); $('cloud-language').dispatchEvent(new CustomEvent('cloud-voice-change', { bubbles: true })); });
    $('cloud-narrator')?.addEventListener('change', () => $('cloud-narrator').dispatchEvent(new CustomEvent('cloud-voice-change', { bubbles: true })));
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
    edge: EDGE,
    rate: speed => Math.max(-50, Math.min(100, Math.round((Number(speed) - 1) * 100))),
    label: () => {
      const option = $('cloud-narrator')?.selectedOptions?.[0];
      const language = $('cloud-language')?.selectedOptions?.[0];
      return option ? option.textContent + (language ? ' · ' + language.textContent : '') : 'Cloud voice';
    }
  };
})();

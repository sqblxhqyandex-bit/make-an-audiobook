/* Free cloud narration picker.

   Off by default: nothing leaves the device until the visitor ticks the box.
   The voices come from Microsoft's speech service over a WebSocket opened by the
   browser itself, and Microsoft only accepts that handshake from an Edge user
   agent. So this panel is only offered in Microsoft Edge; every other browser
   gets a short explanation instead of a control that cannot work. */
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
  const summary = () => catalog.length + ' cloud voices in ' + new Set(catalog.map(entry => entry.locale)).size + ' languages.';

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
        say('The cloud voice list did not load. Local voices still work.');
        const box = $('cloud-voice-use');
        if (box) box.checked = false;
        // Never advertise voices this deployment cannot deliver: hide the controls.
        const block = $('cloud-voice-block');
        if (block) block.hidden = true;
        return null;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  function sync() {
    const on = use();
    for (const id of ['cloud-language', 'cloud-narrator']) {
      const el = $(id);
      if (el) el.disabled = !on || !catalog;
    }
    if (!catalog) return;
    if (on) say('Your browser sends the text to Microsoft\'s speech service to make the audio. It goes straight from your browser, not through our servers. Local voices stay available.');
    else say(summary() + ' Synthesized by Microsoft\'s speech service when you switch them on.');
  }

  async function sample(text, voiceId, rate) {
    const speech = window.AudiobookCloudSpeech;
    if (!speech || !voiceId) throw Error('failed');
    const lang = await speech.localeFor(voiceId);
    return new Blob(await speech.speak(text, voiceId, lang, rate), { type: 'audio/mpeg' });
  }

  function boot() {
    const block = $('cloud-voice-block'), fallback = $('cloud-voice-fallback');
    if (!block) return;
    if (!EDGE) {
      block.hidden = true;
      if (fallback) fallback.hidden = false;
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

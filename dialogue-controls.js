(() => {
  const $ = id => document.querySelector('#' + id);
  const toggle = $('dialogue-voices'), note = $('dialogue-cast-note'), hint = document.querySelector('.dialogue-options > .work-hint');
  const defaultHint = hint ? hint.textContent : '';
  const cloudOn = () => Boolean($('cloud-voice-use')?.checked);
  const label = id => {
    const select = $('export-voice');
    const option = select && [...select.options].find(o => o.value === id);
    return option ? option.textContent : id;
  };
  let busy = false;

  // The workbench disables every control while it runs, then re-enables all of
  // them. Ask it to call sync again afterwards so cloud mode keeps the dialogue
  // option off.
  window.AudiobookDialogueControls = {sync, setBusy: value => {busy = Boolean(value); sync();}};

  function sync() {
    if (!toggle) return;
    const cloud = cloudOn();
    if (cloud && toggle.checked) {
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change', {bubbles: true}));
    }
    toggle.disabled = cloud || busy;
    if (cloud && !busy) {
      if (hint) hint.textContent = 'Cloud narration uses one voice. Turn off “Use a cloud voice” to use narrator + male/female dialogue.';
    } else if (hint) {
      hint.textContent = defaultHint;
    }
    if (!note) return;
    note.hidden = !toggle.checked || cloud;
    note.replaceChildren();
    if (note.hidden) return;
    const engine = $('narration-mode')?.value === 'enhanced' ? 'enhanced' : 'fast';
    const narrator = $('export-voice')?.value || 'af_heart';
    const voices = window.AudiobookDialogue.voices(engine, narrator);
    note.style.cssText = 'margin:8px 0 0;padding:8px 10px;border:1px solid #b9c7b4;border-left:3px solid #2f5d43;border-radius:8px;background:#f4f8f0;color:#24352b;font-size:.86rem;line-height:1.45;';
    const strong = document.createElement('strong');
    strong.textContent = 'Voices for ' + window.AudiobookModes.label(engine) + ': ';
    note.append(strong);
    const parts = [
      ['Narrator', voices.Narrator],
      ['Male dialogue', voices['Male dialogue']],
      ['Female dialogue', voices['Female dialogue']],
    ];
    parts.forEach(([role, id], index) => {
      if (index) note.append(document.createTextNode(' · '));
      note.append(document.createTextNode(role + ': '));
      const b = document.createElement('span');
      b.style.fontWeight = '650';
      b.textContent = label(id);
      note.append(b);
    });
    note.append(document.createTextNode('. Unclear lines stay with the narrator. Automatic assignments can be wrong.'));
  }

  for (const id of ['dialogue-voices', 'narration-mode', 'export-voice']) {
    const el = $(id);
    if (el) el.addEventListener('change', () => queueMicrotask(sync));
  }
  const cloudBox = $('cloud-voice-use');
  if (cloudBox) cloudBox.addEventListener('change', () => queueMicrotask(sync));
  window.addEventListener('cloud-voice-change', () => queueMicrotask(sync));

  const example = $('multi-voice-example'), button = $('play-multi-example'), info = $('multi-example-note');
  button?.addEventListener('click', async () => {
    example.hidden = false;
    info.hidden = false;
    try { if (example.paused) await example.play(); else example.pause(); }
    catch { info.textContent = 'The example could not play. Try the audio controls again.'; }
  });
  document.addEventListener('play', event => {
    if (event.target.tagName === 'AUDIO') for (const audio of document.querySelectorAll('audio')) if (audio !== event.target) audio.pause();
  }, true);
  queueMicrotask(sync);
})();

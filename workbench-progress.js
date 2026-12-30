(() => {
  const createView = compact => `<div class="generation-view"><h2>${compact ? 'Conversion in progress' : 'Your audiobook conversion'}</h2><p data-generation="status" role="status">Preparing…</p><progress data-generation="bar" max="100" aria-label="Conversion stage progress"></progress><p data-generation="summary"></p><p data-generation="eta"></p><p data-generation="elapsed"></p><p data-generation="storage" class="generation-storage"></p>${compact ? '<div class="generation-actions"><button type="button" data-action="cancel-inline">Cancel conversion</button></div>' : ''}</div>`;
  const dock = document.createElement('section');
  dock.id = 'generation-dock'; dock.hidden = true; dock.setAttribute('aria-label','Active audiobook conversion');
  dock.innerHTML = '<button type="button" data-action="show">View conversion progress</button><span data-generation="dock-label"></span>';
  const panel = document.createElement('dialog'); panel.id = 'generation-dialog';
  panel.setAttribute('aria-label','Audiobook conversion progress');
  panel.innerHTML = createView(false) + '<p class="generation-hint">Keep this tab open. Switching tabs may pause work; closing or refreshing stops this run. Refreshing restores your saved place.</p><div class="generation-actions"><button type="button" data-action="minimize">Minimize</button><button type="button" data-action="download" hidden>Download audiobook</button><button type="button" data-action="cancel">Cancel conversion</button></div>';
  const leave = document.createElement('dialog'); leave.id = 'generation-leave-dialog';
  leave.setAttribute('aria-label','Leave the active conversion?');
  leave.innerHTML = '<h2>Your conversion is still running</h2><p>Open the page in another tab to keep this conversion here. Leaving this tab stops the current run. Completed sections saved on this device can be reused when you select the same content, narration mode and voice settings again.</p><div class="generation-actions"><button type="button" data-leave="stay">Keep converting here</button><a data-leave="new" target="_blank" rel="noopener">Open page in a new tab</a><button type="button" data-leave="stop">Stop and leave</button></div>';
  document.body.append(dock,panel,leave);
  document.querySelectorAll('[data-inline-progress]').forEach(el => { el.innerHTML=createView(true); el.querySelector('[data-action="cancel-inline"]').onclick = () => config?.cancel(); });
  const saved = document.createElement('details'); saved.className = 'generation-saved';
  saved.innerHTML = '<summary>Saved conversion progress on this device</summary><p>Completed sections are saved as audio in this browser when storage is available. To restore your place after refreshing this tab, the converter also keeps the current book text, chapter choices, settings and finished download in this browser only; to reuse sections in another tab, select the same content, narration mode, voice and speed and generate again. Nothing is uploaded. Saved text and audio include your book’s content, so clear them on a shared device. Records expire after 7 days and are cleaned when the converter is used; browser cleanup can remove them sooner.</p><button type="button">Clear saved audio progress</button><span role="status"></span>';
  const workspace = document.querySelector('#convert') || document.querySelector('#cast-demo');
  workspace.after(saved);
  const clear = saved.querySelector('button');
  clear.onclick = async () => {
    clear.disabled = true;
    try {
      await AudiobookCheckpoints.clear();
      await window.AudiobookWorkbenchSession?.clearAll?.();
      saved.querySelector('[role=status]').textContent = ' Saved recovery audio and session text cleared.';
      window.dispatchEvent(new CustomEvent('workbench-session-cleared'));
    }
    catch { saved.querySelector('[role=status]').textContent = ' Could not access this browser’s storage. You can clear site data in browser settings.'; }
    finally { clear.disabled = active; }
  };
  AudiobookCheckpoints.prune().catch(() => {});
  let active = false, started = 0, timer, config, state, phase = 'preparing', status = 'Preparing…', available = true, savedSections = 0, destination, bypassSubmit = false;
  const originalTitle = document.title;
  const selectors = role => [...document.querySelectorAll(`[data-generation="${role}"]`)];
  function unload(event) { if (active) { event.preventDefault(); event.returnValue = ''; } }
  function show() { if (!panel.open) panel.showModal(); }
  function render() {
    const now = performance.now();
    const total = state?.totalChars || 0, done = Math.min(total,state?.completedChars || 0);
    const generated = total ? Math.floor(done / total * 100) : 0;
    const phaseLabel = phase === 'packaging' ? (state?.packagingLabel || 'Packaging ZIP') : phase === 'complete' ? 'Ready to download' : phase === 'generating' ? 'Generating audio' : 'Preparing voice model';
    const modelPercent = phase === 'preparing' ? status.match(/(\d+)%/)?.[1] : undefined;
    const percent = phase === 'complete' ? 100 : phase === 'packaging' ? state?.packagingPercent : phase === 'generating' && total ? Math.min(99,generated) : modelPercent;
    for (const element of selectors('status')) {
      const next=active ? phaseLabel + (phase === 'preparing' ? ': ' + status : '') : status;
      if (element.textContent!==next) element.textContent=next;
    }
    for (const bar of selectors('bar')) {
      if (Number.isFinite(Number(percent)) && percent !== undefined) bar.value = Number(percent); else bar.removeAttribute('value');
    }
    for (const element of selectors('summary')) element.textContent = total ? `${generated}% of selected text processed · Section ${state.currentSection} of ${state.totalSections} · ${state.completedSections} complete${state.reusedSections ? ' · ' + state.reusedSections + ' reused' : ''}` : 'Checking saved sections and preparing resources…';
    for (const element of selectors('eta')) element.textContent = !active ? '' : phase === 'generating' ? AudiobookGenerationMath.estimate(state,now,{engine:config?.engine}) : phase === 'packaging' ? 'Finishing the downloadable audio…' : 'Estimating time after audio starts. Model download depends on your connection.';
    const elapsed = Math.max(0,Math.floor((now-started)/1000));
    for (const element of selectors('elapsed')) element.textContent = 'Elapsed: ' + Math.floor(elapsed/60) + ' min ' + elapsed%60 + ' sec';
    for (const element of selectors('storage')) element.textContent = !available ? 'Recovery storage is unavailable. This conversion can still finish, but keep this tab open to avoid losing progress.' : savedSections ? `${savedSections} completed section(s) saved on this device for recovery.` : 'Completed sections will be saved on this device when browser storage is available.';
    dock.querySelector('[data-generation="dock-label"]').textContent = phaseLabel + (total ? ' · ' + generated + '%' : '');
    if (active) document.title = (total && phase === 'generating' ? Math.min(99,generated)+'% · ' : '') + 'Converting · Make an Audiobook';
  }
  function end(kind, message) {
    active = false; phase = kind; status = message;
    document.querySelectorAll('[data-inline-progress]').forEach(el => {el.hidden=true;});
    clearInterval(timer); window.removeEventListener('beforeunload',unload); clear.disabled = false;
    panel.querySelector('[data-action="cancel"]').hidden = true;
    panel.querySelector('[data-action="download"]').hidden = kind !== 'complete';
    panel.querySelector('[data-action="minimize"]').textContent = 'Close';
    document.title = originalTitle; render();
    // A finished dialog should not keep the page inert or trap completion navigation.
    if (panel.open) panel.close();
    if (leave.open) leave.close();
    dock.hidden = kind !== 'complete' || !!config?.inline;
  }
  dock.querySelector('[data-action="show"]').onclick = show;
  panel.querySelector('[data-action="minimize"]').onclick = () => { panel.close(); if (!active && phase !== 'complete') dock.hidden = true; };
  panel.addEventListener('cancel',event => { event.preventDefault(); panel.close(); });
  panel.querySelector('[data-action="cancel"]').onclick = () => config?.cancel();
  panel.querySelector('[data-action="download"]').onclick = () => config?.download();
  function confirmDestination(target) {
    destination = target;
    const link = leave.querySelector('[data-leave="new"]');
    link.hidden = !target.url; if (target.url) link.href = target.url;
    leave.querySelector('[data-leave="stop"]').textContent = target.url ? 'Stop and leave' : 'Stop and continue';
    if (!leave.open) leave.showModal();
  }
  leave.querySelector('[data-leave="stay"]').onclick = () => leave.close();
  leave.querySelector('[data-leave="new"]').onclick = () => { leave.close(); };
  leave.querySelector('[data-leave="stop"]').onclick = () => {
    const target = destination;
    config?.cancel(); end('canceled','Conversion stopped. Saved completed sections can be reused.');
    if (target.url) location.assign(target.url);
    else { bypassSubmit = true; try { target.form.requestSubmit(target.submitter); } finally { bypassSubmit = false; } }
  };
  document.addEventListener('click',event => {
    if (!active || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest?.('a[href]');
    if (!anchor || anchor.closest('#generation-leave-dialog') || anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
    const url = new URL(anchor.href,location.href);
    if (!['http:','https:'].includes(url.protocol)) return;
    if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search && url.hash) return;
    event.preventDefault(); event.stopImmediatePropagation(); confirmDestination({url:url.href});
  },true);
  document.addEventListener('submit',event => {
    if (!active || bypassSubmit || (event.target.target && event.target.target !== '_self')) return;
    event.preventDefault(); event.stopImmediatePropagation(); confirmDestination({form:event.target,submitter:event.submitter});
  },true);
  document.addEventListener('visibilitychange',() => { if (active && document.visibilityState === 'visible') render(); });
  window.addEventListener('pagehide',() => {
    if (!active) return;
    config?.cancel();
    end('canceled','Conversion stopped on leaving the page. Saved completed sections can be reused.');
  });
  window.AudiobookGeneration = {
    start(options) {
      config=options; active=true; state=undefined; phase='preparing'; status='Checking saved progress…'; available=true; savedSections=0; started=performance.now();
      clear.disabled=true; dock.hidden=false;
      panel.querySelector('[data-action="cancel"]').hidden=false; panel.querySelector('[data-action="download"]').hidden=true; panel.querySelector('[data-action="minimize"]').textContent='Minimize';
      window.addEventListener('beforeunload',unload); clearInterval(timer); timer=setInterval(render,1000); render(); document.querySelectorAll('[data-inline-progress]').forEach(el => {el.hidden=!!el.parentElement.closest('[hidden]');}); if(!options.inline) show();
    },
    message(data) {
      if (!active) return;
      const now=performance.now();
      if (data.status) {
        status=data.status;
        if (/voice model|alternate model download/i.test(status)) phase='preparing';
      }
      if (data.progress) {
        const merged={...(state||{}),...data.progress};
        state={...merged,updatedAt:now,synthesisStarted:merged.synthesisElapsedMs>0 ? now-merged.synthesisElapsedMs : null};
        phase=merged.phase;
        if (available) savedSections=Math.max(savedSections,data.progress.completedSections||0);
      }
      if (data.checkpoint) { available=data.checkpoint.available; if (data.checkpoint.completedSections) savedSections=data.checkpoint.completedSections; }
      render();
    },
    end,
    invalidate() {
      if (active || phase !== 'complete') return;
      dock.hidden=true; if(panel.open)panel.close();
      phase='idle'; state=undefined; config=undefined;
      document.title=originalTitle;
    },
    get active() { return active; },
  };
})();

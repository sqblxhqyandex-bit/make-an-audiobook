/* Five-step local conversion; imported content is assigned with textContent only. */
(() => {
  const $ = id => document.getElementById(id), B = AudiobookBook;
  // Funnel instrumentation: fixed event names and allow-listed props only, never book text,
  // chapter titles or file names. Every call is defensive and cannot block the tool.
  const __track = (name, props) => {try{window.trackAudiobookEvent?.(name, props)}catch{}};
  const KINDS = ['epub','pdf','txt','docx','md','markdown','abm'];
  const kindOf = file => {const name = String(file?.name || ''), ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';return KINDS.includes(ext) ? ext : 'other';};
  function reasonOf(error) {
    if (!error) return 'unknown';
    if (error.name === 'AbortError') return 'canceled';
    // Never derive analytics properties from exception text, URLs or file names.
    if (error.cloudReason) return error.cloudReason;
    const detail = String(error.workerDetail || '');
    return /^[a-z][a-z0-9_]{1,31}$/.test(detail) ? detail : 'error';
  }
  // Local generation failures use the shared fixed vocabulary in failure-reasons.js.
  // It is loaded on demand so existing pages need no extra script tag.
  let failureReasons = null, failureReasonsRequest = null;
  function loadFailureReasons() {
    if (window.FailureReasons) { failureReasons = window.FailureReasons; return Promise.resolve(failureReasons); }
    if (!failureReasonsRequest) {
      failureReasonsRequest = new Promise(resolve => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          failureReasons = window.FailureReasons || null;
          resolve(failureReasons);
        };
        const script = document.createElement('script');
        script.src = '/failure-reasons.js?v=20261215a';
        script.async = true;
        script.onload = done;
        script.onerror = done;
        setTimeout(done, 2000);
        document.head.append(script);
      });
    }
    return failureReasonsRequest;
  }
  loadFailureReasons();
  function generationReason(error) {
    if (!error) return 'unknown';
    if (error.cloudReason) return error.cloudReason;
    if (error.name === 'AbortError') return 'cancelled';
    const reasons = failureReasons || window.FailureReasons;
    if (error.workerCode) {
      return reasons && typeof reasons.mapWorkerCode === 'function' ? reasons.mapWorkerCode(error.workerCode) : String(error.workerCode);
    }
    if (reasons && typeof reasons.classifyError === 'function') return reasons.classifyError(error, 'worker').reason;
    return 'error';
  }
  // Fixed diagnostic vocabulary for the failure record: the exception name is
  // reduced to a short allow-listed token (never message text, URLs or file names)
  // and the stage says where it was thrown, so an 'unknown' failure can be traced.
  const ERROR_NAMES = new Set(['error','typeerror','rangeerror','referenceerror','syntaxerror','encodingerror','notsupportederror','dataerror','operationerror','domexception','runtimeerror','invalidstateerror']);
  const errorNameOf = error => {const name = String(error && error.name || '').toLowerCase().replace(/[^a-z]/g, '');return ERROR_NAMES.has(name) ? name : 'other';};
  const failureStageOf = (error, fallback) => {
    if (error && error.workerCode) {
      const s = String(error.failureStep || 'worker').toLowerCase();
      return s === 'init' ? 'worker_init' : s === 'model_download' ? 'worker_model' : s === 'export' ? 'worker_export' : 'worker_synth';
    }
    return fallback || 'unknown';
  };
  // Worker messages are matched against fixed patterns only, so the stored value
  // is a short token and never the exception text itself.
  function detailFromMessage(text) {
    const m = String(text || '').toLowerCase();
    if (!m) return '';
    if (/out of memory|aborted\s*\(?\s*oom|memory access out of bounds|maximum memory|allocation failed|table index is out of bounds|unreachable/.test(m)) return 'wasm_memory';
    if (/aborted/.test(m)) return 'aborted';
    if (/invalid audio|no audio for/.test(m)) return 'no_audio';
    if (/too long/.test(m)) return 'text_too_long';
    if (/cannot read|is not a function|undefined is not|null is not/.test(m)) return 'script_error';
    return '';
  }
  const errorDetailOf = error => {
    const d = String(error && error.workerDetail || '').toLowerCase();
    return /^[a-z_]{2,24}$/.test(d) ? d : '';
  };
  const formatOf = () => $('output-format').value === 'm4b' ? 'm4b' : 'mp3';
  const fileCountOf = () => ['zip','podcast'].includes($('output-format').value) ? 'multi' : 'single';
  const durationBucket = seconds => {const m = Number(seconds) || 0;return m < 60 ? 'under-1m' : m < 300 ? '1-5m' : m < 900 ? '5-15m' : m < 3600 ? '15-60m' : '60m-plus';};
  function voiceEvent(origin) {
    __track('voice_selected', {step:'voice', origin, voice: cloudOn() ? (cloudVoiceId() || 'cloud') : $('export-voice').value, speed: speed(), path: cloudOn() ? 'cloud' : 'local'});
  }
  let book, step = 1, busy = false, importing = false, worker, outputUrl, coverUrl, previewUrl, resultAudioUrl;
  let lastOutput, lastTracks, editorIndex, run = 0, importEpoch = 0, m4bSupported = null, m4bBlocked = false;
  let resultDurationText = '';
  let restoring = false, saveTimer, interruptedRun = false, sessionSuppressed = false;
  const session = () => window.AudiobookWorkbenchSession;
  __track('tool_view', {step:'visit'});

  const mode=()=>$('narration-mode').value;
  const cloudOn=()=>Boolean($('cloud-voice-use')?.checked);
  const engine=()=>cloudOn()?'cloud':mode();
  const engineLabel=()=>cloudOn()?'Cloud · free':AudiobookModes.label(mode());
  const cloudVoiceId=()=>($('cloud-narrator')?.value||'').trim();
  // Cloud was switched on before the voice catalog finished loading (or the
  // first catalog request failed). Wait for / retry the catalog and take the
  // default voice instead of failing a ready-to-run generation.
  async function ensureCloudVoice(){
    if(!cloudOn())return false;
    if(cloudVoiceId())return true;
    try{await window.AudiobookCloud?.load?.();}catch{}
    const select=$('cloud-narrator');
    if(!cloudVoiceId() && select && select.options.length)select.selectedIndex=0;
    return Boolean(cloudVoiceId());
  }
  // Cloud runs are capped per generation: single-voice is free up to 20,000
  // characters per run and the Production studio unlock lifts that cap;
  // multi-voice stays at 5,000 for every account while rate limits are tested.
  // /api/account/entitlements owns the unlocked decision.
  const cloudSingleFreeLimit=Number(window.AudiobookCloud?.FREE_LIMIT)||20000;
  const cloudMultiFreeLimit=Number(window.AudiobookCloud?.MULTI_LIMIT)||5000;
  let studioUnlocked=false,entitlementAt=0,entitlementPending=null,limitChecking=false;
  async function entitlement(force=false){
    if(!force && entitlementAt && Date.now()-entitlementAt<30000)return studioUnlocked;
    if(entitlementPending)return entitlementPending;
    entitlementAt=Date.now();
    entitlementPending=(async()=>{
      try{
        const response=await fetch('/api/account/entitlements',{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
        let unlocked=false;
        if(response.ok){const data=await response.json();unlocked=Boolean(data&&data.unlocked);}
        studioUnlocked=unlocked;
      }catch{studioUnlocked=false;}
      try{window.AudiobookCloud?.setUnlocked?.(studioUnlocked);}catch{}
      try{updateCloudLimitUI();}catch{}
      entitlementPending=null;
      return studioUnlocked;
    })();
    return entitlementPending;
  }
  const cloudRunCapped=()=>cloudOn();
  const selectionChars=items=>{let total=0;for(const item of items)total+=Array.from(item.text).length;return total;};
  const languageBase=code=>String(code||'').toLowerCase().split(/[-_]/)[0];
  const languageName=code=>{const raw=String(code||'');if(!raw||raw==='unknown')return '';try{return new Intl.DisplayNames(['en'],{type:'language'}).of(languageBase(raw))||raw;}catch{return raw;}};
  const bookIsNonEnglish=()=>{const base=languageBase(book?.language);return Boolean(book&&base&&base!=='en'&&base!=='unknown');};
  let languageHint;
  function localLanguageHint(){
    if(languageHint&&languageHint.isConnected)return languageHint;
    const anchor=$('cloud-voice-block')||$('narration-mode')?.closest('.audio-grid');
    if(!anchor||!anchor.parentElement)return null;
    languageHint=document.createElement('p');
    languageHint.id='local-language-hint';
    languageHint.className='work-hint';
    languageHint.setAttribute('role','status');
    languageHint.hidden=true;
    anchor.before(languageHint);
    return languageHint;
  }
  function syncLocalLanguageHint(){
    const el=localLanguageHint();if(!el)return;
    const show=bookIsNonEnglish()&&!cloudOn()&&!busy&&!restoring;
    el.hidden=!show;
    if(!show){el.textContent='';return;}
    const name=languageName(book.language)||book.language;
    el.textContent='This looks like '+name+' text. Local Fast and Enhanced voices read English only — tick “Use a cloud voice” below and it switches to a matching '+name+' cloud voice.';
  }
  let cloudCallouts;
  // Shipsite funnel contract: a limit paywall view and the buy click must carry
  // the same moment/offer_id/variant so the breakdown can pair them.
  const CLOUD_LIMIT_OFFER={moment:'limit',offer_id:'production-studio',variant:'one-time'};
  let cloudPaywallShown=false;
  function trackCloudPaywallShown(){
    if(cloudPaywallShown)return;
    cloudPaywallShown=true;
    __track('paywall_shown',CLOUD_LIMIT_OFFER);
  }
  function trackCloudUnlock(source){
    __track('cta_click',CLOUD_LIMIT_OFFER);
    __track('studio_unlock_clicked',{source});
  }
  function cloudCallout(input){
    if(cloudCallouts&&cloudCallouts[input]?.isConnected)return cloudCallouts[input];
    cloudCallouts=cloudCallouts||{};
    let el;
    if(input==='generate'){
      const anchor=$('export-status');
      if(!anchor||!anchor.parentElement)return null;
      el=document.createElement('p');el.id='cloud-limit-callout';
      anchor.before(el);
    }else{
      const anchor=$('cloud-voice-block');
      if(!anchor||!anchor.parentElement)return null;
      el=document.createElement('p');el.id='cloud-limit-cta';
      anchor.after(el);
    }
    el.className='work-hint';
    el.setAttribute('role','status');
    el.hidden=true;
    el.style.cssText='margin:10px 0;padding:8px 10px;border:1px solid #d8c9a3;border-left:3px solid #8a6d1f;border-radius:8px;background:#fdf8ea;color:#3d3220;font-size:.9rem;line-height:1.5;';
    cloudCallouts[input]=el;
    return el;
  }
  function fillCloudCallout(el,chars,multi){
    el.replaceChildren();
    if(multi){
      el.append('This selection is '+chars.toLocaleString()+' characters. Cloud multi-voice is limited to '+cloudMultiFreeLimit.toLocaleString()+' characters per run for every account while we test rate limits. Use the single cloud voice or a local voice for longer books.');
      return;
    }
    el.append('This selection is '+chars.toLocaleString()+' characters. Free single-voice cloud narration is limited to '+cloudSingleFreeLimit.toLocaleString()+' characters per run. Use a local voice for longer books (free and unlimited), or unlock unlimited single-voice cloud narration with Production studio (US$9.99 one-time, unlimited books). ');
    const link=document.createElement('a');link.href='/pricing?unlock=cloud#studio-plan';link.textContent='Unlock cloud narration →';
    link.addEventListener('click',()=>trackCloudUnlock('cloud_limit_callout'));
    el.append(link);
  }
  function updateCloudLimitUI(){
    try{
      const generate=cloudCallout('generate'),audio=cloudCallout('audio');
      let chars=0;
      if(cloudOn()&&book){try{chars=selectionChars(effective());}catch{chars=0;}}
      const multi=Boolean($('dialogue-voices')?.checked);
      const limit=multi?cloudMultiFreeLimit:cloudSingleFreeLimit;
      const blocked=Boolean(chars)&&chars>limit&&(multi||!studioUnlocked);
      if(blocked&&!multi)trackCloudPaywallShown();else if(!blocked)cloudPaywallShown=false;
      for(const el of [generate,audio]){
        if(!el)continue;
        el.hidden=!blocked;
        if(blocked)fillCloudCallout(el,chars,multi);
        else el.replaceChildren();
      }
    }catch{}
  }
  function showCloudLimit(chars,multi){
    if(!multi)trackCloudPaywallShown();
    const status=$('export-status');
    if(multi){
      status.replaceChildren(document.createTextNode('Cloud multi-voice is limited to short runs of up to '+cloudMultiFreeLimit.toLocaleString()+' characters for now (for every account, while we test rate limits). This selection has '+chars.toLocaleString()+' characters. Use the single cloud voice or a local voice for longer books; local voices are free and unlimited.'));
    }else{
      status.replaceChildren(document.createTextNode('Free single-voice cloud narration is limited to '+cloudSingleFreeLimit.toLocaleString()+' characters per run. This selection has '+chars.toLocaleString()+' characters. Use a local voice for longer books (free and unlimited), or unlock unlimited single-voice cloud narration with Production studio (US$9.99 one-time, unlimited books). '));
      const link=document.createElement('a');link.href='/pricing?unlock=cloud#studio-plan';link.textContent='Unlock cloud narration →';
      link.addEventListener('click',()=>trackCloudUnlock('cloud_free_limit'));
      status.append(link);
    }
    try{status.scrollIntoView({block:'nearest',behavior:'smooth'});}catch{}
  }
  const selectedVoices={fast:'af_heart',enhanced:'af_heart'};let previousMode='fast';
  let recoveryPanel, sampleRequest;
  // The narration worker currently sends the public message rather than the
  // code. Match only known messages/codes from the shared speech module.
  const cloudReasons=['init_failed','init_timeout','socket_create','connect_timeout','connect_closed','connect_error','send_failed','stream_error','stream_closed','response_timeout','response_failed','empty','blocked','timeout','limited','limited_daily','limited_busy','limited_burst','unavailable','catalog_unavailable','storage_unavailable','upstream_unavailable','relay_error','relay_timeout','upstream_error','invalid','size','unsupported','network','not_audio','failed'];
  const cloudCodeAllowed=key=>cloudReasons.includes(key)||/^relay_\d{3}$/.test(key);
  function cloudFailure(value,hint){
    const speech=window.AudiobookCloudSpeech;
    const raw=typeof value==='string'?value:value?.code||value?.message;
    const code=typeof hint==='string'&&cloudCodeAllowed(hint)?hint:(cloudReasons.find(key=>key===raw || (speech && speech.message(key)===raw)) || (/^relay_\d{3}$/.test(raw)?raw:'failed'));
    const error=Error(speech?.message(code)||'Cloud narration could not finish. Retry or choose a local voice.');
    error.cloudReason=code;
    if(!cloudVoiceId()){
      error.cloudReason='cloud_voice_missing';
      error.message='Choose a cloud voice in Audio settings, or choose a local English voice below.';
    }
    return error;
  }
  function clearRecovery(){recoveryPanel?.remove();recoveryPanel=undefined;}
  function applySampleSource(){
    const audio=$('voice-preview'),src=AudiobookModes.sample(mode(),$('export-voice').value),button=$('play-voice');
    audio.pause();
    if(src){audio.src=src;}
    else{audio.removeAttribute('src');try{audio.load();}catch{}}
    if(button && !busy){
      const missing=!src && !cloudOn();
      button.disabled=missing;
      button.title=missing?'No recorded sample for this voice yet. Use Generate reading preview to hear it.':'';
    }
  }
  function resetSample(){
    sampleRequest?.abort();sampleRequest=undefined;
    const audio=$('voice-preview');
    if(audio.dataset.cloudUrl){URL.revokeObjectURL(audio.dataset.cloudUrl);delete audio.dataset.cloudUrl;}
    applySampleSource();
  }
  function offerLocalVoice(statusId,actionId){
    clearRecovery();
    const panel=document.createElement('div');panel.className='work-settings voice-recovery';
    const label=document.createElement('label');label.textContent='Choose a local English voice';
    const select=document.createElement('select');select.id='voice-recovery';label.htmlFor=select.id;
    const hint=document.createElement('p');hint.className='work-hint';hint.id='voice-recovery-hint';
    select.setAttribute('aria-describedby',hint.id);
    const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Select a local voice…';placeholder.disabled=true;select.append(placeholder);
    const choices=new Map();
    if(typeof Worker==='function' && typeof WebAssembly==='object' && typeof AudioContext==='function'){
      for(const option of $('narration-mode').options){
        const localMode=option.value;
        if(option.disabled || !['fast','enhanced'].includes(localMode))continue;
        for(const [id,name] of AudiobookModes.voices(localMode)){
          const item=document.createElement('option');item.value=localMode+':'+id;
          item.textContent=(localMode==='fast'?'Fast':'Enhanced')+' · '+name;
          select.append(item);choices.set(item.value,{localMode,id});
        }
      }
    }
    select.value='';
    if(choices.size){
      hint.textContent='Your text and chapter choices stay here. Fast downloads about 9 MB on first use; Enhanced about 92 MB. Select a voice, then click '+(actionId==='generate'?'Generate audiobook.':'Generate reading preview.');
      panel.append(label,select,hint);
    }else{
      hint.textContent='Local narration is unavailable in this environment. Your text and chapter choices are unchanged. You can retry cloud narration.';panel.append(hint);
    }
    select.onchange=()=>{
      const choice=choices.get(select.value);
      if(!choice || busy || importing || !cloudOn() || recoveryPanel!==panel)return;
      // Commit only the visitor’s explicit selection. Use the existing change
      // handlers to reset previews, output, mode state and cloud controls.
      const box=$('cloud-voice-use');box.checked=false;box.dispatchEvent(new Event('change',{bubbles:true}));
      if(mode()!==choice.localMode){$('narration-mode').value=choice.localMode;$('narration-mode').dispatchEvent(new Event('change',{bubbles:true}));}
      $('export-voice').value=choice.id;$('export-voice').dispatchEvent(new Event('change',{bubbles:true}));
      if(step===4)summary($('generation-summary'));
      $(actionId==='generate'?'export-status':'preview-status').textContent='Local voice selected. Your chapters are unchanged. Click '+(actionId==='generate'?'Generate audiobook':'Generate reading preview')+' to continue.';
      $(actionId).focus();
    };
    recoveryPanel=panel;$(statusId).after(panel);
  }
  function voiceOptions(){
    $('export-voice').replaceChildren();
    for(const [value,label] of AudiobookModes.voices(mode())){const o=document.createElement('option');o.value=value;o.textContent=label;$('export-voice').append(o);}
    $('export-voice').value=selectedVoices[mode()];$('mode-description').textContent=AudiobookModes.note(mode());
    applySampleSource();
  }
  queueMicrotask(()=>{$('narration-mode').value='fast';voiceOptions();});
  $('narration-mode').addEventListener('change',()=>{if(busy){$('narration-mode').value=previousMode;return;}selectedVoices[previousMode]=$('export-voice').value;previousMode=mode();invalidate();invalidatePreview();$('export-status').textContent='';worker?.terminate();worker=undefined;voiceOptions();voiceEvent('narration-mode');scheduleSave();});
  $('export-voice').addEventListener('change',()=>{selectedVoices[mode()]=$('export-voice').value;scheduleSave();});

  const selected = () => book?.chapters.filter(c => c.selected) || [];
  const options = () => ({parentheses:$('read-parentheses').checked, brackets:$('read-brackets').checked});
  const effective = () => selected().map(c => ({...c,text:B.narration(c.text,options())})).filter(c => c.text.trim());
  const formatName = () => $('output-format').selectedOptions[0].textContent;
  const speed = () => Number($('export-speed').value);
  const length = w => {const seconds = Math.ceil(w/150/speed()*60);return seconds<60 ? 'less than 1 min' : Math.ceil(seconds/60)+' min';};
  const setStatus = s => {$('status').textContent=s;};
  const fileStem = () => (book?.title || 'audiobook').replace(/[^\p{L}\p{N} ._-]/gu,'').slice(0,100) || 'audiobook';
  // Reload restore is kept in this tab only: the current book, chapter choices,
  // settings and the finished download are saved locally so a refresh returns
  // to the same step instead of clearing the workbench. Recording is optional
  // and always best-effort.
  let saveChain = Promise.resolve();
  function captureSettings() {
    return {
      mode: $('narration-mode').value,
      voice: $('export-voice').value,
      speed: $('export-speed').value,
      dialogue: Boolean($('dialogue-voices').checked),
      parentheses: Boolean($('read-parentheses').checked),
      brackets: Boolean($('read-brackets').checked),
      cloud: Boolean($('cloud-voice-use')?.checked),
      cloudLanguage: $('cloud-language')?.value || '',
      cloudNarrator: $('cloud-narrator')?.value || '',
      cloudMale: $('cloud-male')?.value || '',
      cloudFemale: $('cloud-female')?.value || '',
      format: $('output-format').value,
      podcastBase: $('podcast-base')?.value || ''
    };
  }
  function captureResult() {
    if (!lastOutput) return null;
    return {
      extension: lastOutput.extension,
      label: lastOutput.label,
      readyFormat,
      duration: Number(lastOutput.duration) || 0,
      durationText: resultDurationText,
      hasPlayer: !$('result-player').hidden,
      playerLabel: $('result-player-label').textContent || 'Listen to your audiobook.'
    };
  }
  function captureSession() {
    if (!book || restoring) return null;
    return {
      v: 1,
      origin: bookOrigin || 'file',
      step: busy ? 4 : step,
      interrupted: busy || interruptedRun,
      book: {
        title: book.title,
        author: book.author || '',
        language: book.language || 'unknown',
        cover: book.cover || null,
        chapters: book.chapters.map(c => ({
          title: c.title,
          text: c.text,
          supplementary: Boolean(c.supplementary),
          selected: c.selected !== false
        }))
      },
      settings: captureSettings(),
      result: captureResult()
    };
  }
  function flushSave() {
    if (restoring || sessionSuppressed) return;
    const record = captureSession(), api = session();
    if (!record || !api?.save) return;
    saveChain = saveChain.catch(() => {}).then(() => api.save(record)).catch(() => {});
  }
  function scheduleSave(delay = 350) {
    if (restoring || sessionSuppressed) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = undefined; flushSave(); }, delay);
  }
  function saveResultFiles(result) {
    const api = session();
    if (!api?.saveFiles || restoring || sessionSuppressed || !result?.blob) return;
    const preview = result.preview && result.preview !== result.blob ? result.preview : null;
    api.saveFiles({ output: result.blob, preview }).catch(() => {});
  }
  function clearResultFiles() {
    const api = session();
    if (!api?.clearFiles) return;
    api.clearFiles().catch(() => {});
  }
  // Keep only the immutable chapter archive and the current download.
  let narrationArchive=null, readyFormat=null;
  function invalidate() {
    if (busy) return;
    const hadResult = Boolean(lastOutput || readyFormat || outputUrl || resultAudioUrl);
    narrationArchive=null;readyFormat=null;resultDurationText='';
    const hint=$('pending-format')?.parentElement.querySelector('.work-hint');
    if(hint)hint.textContent='You can change formats while narration runs. Only the selected format is prepared.';
    clearRecovery();$('export-status').textContent='';
    AudiobookGeneration.invalidate();$('generate').textContent='Generate audiobook';
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    if (resultAudioUrl) URL.revokeObjectURL(resultAudioUrl);
    outputUrl=resultAudioUrl=null;lastOutput=null;lastTracks=null;
    $('result-player').pause();$('result-player').removeAttribute('src');$('result-player').hidden=true;$('result-player-label').hidden=true;
    $('export-link').hidden=true;$('export-link').removeAttribute('href');
    $('workbench').querySelector('.work-steps [data-go="5"]').disabled=true;
    if (hadResult && !restoring) clearResultFiles();
    if (step===5) go(2);
  }
  function invalidatePreview() {
    $('preview-book').textContent='Generate reading preview';$('book-preview').pause();$('book-preview').removeAttribute('src');$('book-preview').hidden=true;
    $('preview-excerpt').hidden=true;$('preview-status').textContent='';
    if (previewUrl) URL.revokeObjectURL(previewUrl);previewUrl=null;
  }
  function go(n) {
    if (busy || importing || (n>1&&!book) || (n>2&&!selected().length) || (n===5&&!lastOutput)) {__track('tool_blocked',{step:'step-'+n,reason:busy?'busy':importing?'importing':n>1&&!book?'no_book':n>2&&!selected().length?'no_chapters':'no_result'});return;}
    if (n===4) {syncFormats();try {if (!effective().length) throw Error('The selected chapters have no text with these reading options.');validatePodcast();summary($('generation-summary'));} catch(e){setStatus(e.message);__track('tool_blocked',{step:'step-4',reason:reasonOf(e)});return;}}
    $('voice-preview').pause();$('book-preview').pause();$('result-player').pause();$('multi-voice-example')?.pause();step=n;
    if(n!==1) document.querySelectorAll('#listening-room audio').forEach(audio=>audio.pause());
    document.querySelectorAll('[data-step]').forEach(el => {el.hidden=Number(el.dataset.step)!==n;});
    document.querySelectorAll('.work-steps [data-go]').forEach(el => {const k=Number(el.dataset.go);el.disabled=k>1&&!book || k>2&&!selected().length || k===5&&!lastOutput;el.classList.toggle('done',k<n);if(k===n)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');});
    setStatus('');document.querySelector('[data-step="'+n+'"] h2').focus({preventScroll:true});
    if (n>=3 && m4bSupported===false && !m4bBlocked) {m4bBlocked=true;__track('tool_blocked',{step:'format',reason:'m4b_unavailable'});}
    if ($('workbench').getBoundingClientRect().top<0) $('workbench').scrollIntoView({behavior:'smooth',block:'start'});
    syncLocalLanguageHint();updateCloudLimitUI();
    if (!busy) scheduleSave();
  }
  document.querySelectorAll('[data-go]').forEach(el => el.onclick=()=>go(Number(el.dataset.go)));
  function dialogueCastSummary(){
    if(!$('dialogue-voices').checked)return '';
    if(cloudOn()){
      const labels=window.AudiobookCloud?.roleLabels?.();
      if(!labels)return '';
      return 'Narrator: '+labels.Narrator+' · Male: '+labels['Male dialogue']+' · Female: '+labels['Female dialogue'];
    }
    const m=mode(),map=AudiobookDialogue.voices(m,$('export-voice').value);
    const lbl=id=>{const o=[...$('export-voice').options].find(x=>x.value===id);return o?o.textContent:id;};
    return 'Narrator: '+lbl(map.Narrator)+' · Male: '+lbl(map['Male dialogue'])+' · Female: '+lbl(map['Female dialogue']);
  }
  function summary(target,actual) {
    target.replaceChildren();const h=document.createElement('h3');h.textContent=book.title;target.append(h);
    const dl=document.createElement('dl');
    for (const [key,value] of [['Voice style',$('dialogue-voices').checked?'Experimental narrator + dialogue':'Single narrator'],['Narration mode',engineLabel()],...(dialogueCastSummary()?[['Dialogue voices',dialogueCastSummary()]]:[]),['Selected chapters',selected().length+' / '+book.chapters.length],['Narrator',cloudOn()?(window.AudiobookCloud?.label?.()||'Cloud voice'):$('export-voice').selectedOptions[0].textContent],['Speed',speed()+'×'],['Format',formatName()],[actual?'Audio length':'Approximate listening length',actual || length(effective().reduce((s,c)=>s+B.words(c.text),0))]]) {
      if(key==='Format' && !actual)continue;
      const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=key;dd.textContent=value;row.append(dt,dd);dl.append(row);
    } target.append(dl);
  }
  function selectionSummary() {
    const list=selected(),w=list.reduce((s,c)=>s+B.words(c.text),0);
    const main=book.chapters.filter(c=>!c.supplementary),extra=list.filter(c=>c.supplementary).length;
    $('selection-count').textContent=list.filter(c=>!c.supplementary).length+' / '+main.length+' chapters selected'+(extra?' + '+extra+' extra':'');
    $('listening-estimate').textContent=w.toLocaleString()+' words selected · About '+length(w)+' of listening at '+speed()+'× (150 words/min baseline). This is not generation time.';
    $('chapters-next').disabled=!list.length;
    document.querySelectorAll('.work-steps [data-go]').forEach(el=>{if(Number(el.dataset.go)>2)el.disabled=!list.length || Number(el.dataset.go)===5&&!lastOutput;});
  }
  function renderChapters() {
    $('chapters').replaceChildren();$('extra-chapters').replaceChildren();let extras=0,mainIndex=0,extraIndex=0;
    book.chapters.forEach((c,i)=>{
      const li=document.createElement('li'),label=document.createElement('label'),input=document.createElement('input'),name=document.createElement('span'),duration=document.createElement('span'),edit=document.createElement('button');
      input.type='checkbox';input.checked=!!c.selected;input.dataset.chapter=i;name.className='chapter-name';name.textContent=(c.supplementary?++extraIndex:++mainIndex)+'. '+c.title;duration.className='chapter-duration';duration.textContent='~'+length(B.words(c.text))+' listening';duration.title='Approximate listening length, not conversion time';edit.textContent='Review';edit.className='text-button';edit.setAttribute('aria-label','Review chapter');
      input.onchange=()=>{c.selected=input.checked;invalidate();invalidatePreview();selectionSummary();scheduleSave();__track('chapter_selected',{step:'chapters',origin:'toggle',index:i,chapters:selected().length});};
      edit.onclick=()=>{editorIndex=i;$('chapter-title-edit').value=c.title;$('chapter-text-edit').value=c.text;$('chapter-editor').showModal();};
      label.append(input,name);li.append(label,duration,edit);$(c.supplementary?'extra-chapters':'chapters').append(li);if(c.supplementary)extras++;
    });
    $('supplementary').hidden=!extras;$('supplementary-label').textContent=extras+' additional book sections (optional)';selectionSummary();
  }
  $('save-chapter').onclick=()=>{
    const t=$('chapter-text-edit').value.trim(),title=$('chapter-title-edit').value.trim();
    if(!t||!title){$('chapter-text-edit').setCustomValidity('Provide a title and readable text.');$('chapter-text-edit').reportValidity();return;}
    $('chapter-text-edit').setCustomValidity('');book.chapters[editorIndex].text=t;book.chapters[editorIndex].title=title;invalidate();invalidatePreview();renderChapters();scheduleSave();$('chapter-editor').close();
  };
  let bookOrigin;
  function showBook(value, origin = 'paste') {
    bookOrigin = origin;sessionSuppressed=false;
    invalidate();invalidatePreview();book=value;book.chapters.forEach(c=>{c.selected=!c.supplementary;});
    $('book-title').textContent=book.title;$('book-author').textContent=book.author?'by '+book.author:'Author not provided';
    const w=book.chapters.filter(c=>!c.supplementary).reduce((s,c)=>s+B.words(c.text),0);
    $('book-meta').textContent=book.chapters.filter(c=>!c.supplementary).length+' main sections · '+w.toLocaleString()+' words · '+book.language;
    if(coverUrl)URL.revokeObjectURL(coverUrl);coverUrl=null;
    $('book-cover').hidden=!book.cover;if(book.cover){coverUrl=URL.createObjectURL(book.cover);$('book-cover').src=coverUrl;}
    renderChapters();go(2);
    try{window.AudiobookCloud?.syncLanguage?.(true);}catch{}
    syncLocalLanguageHint();
    if(bookIsNonEnglish())setStatus('Detected '+languageName(book.language)+' text. Local voices read English only; tick “Use a cloud voice” in Audio settings to narrate it.');
    updateCloudLimitUI();scheduleSave();
  }
  async function importFile(file, origin = 'file') {
    if(busy||importing)return;++importEpoch;importing=true;setStatus('Reading your file locally…');for(const id of ['choose-file','try-epub-sample','source','review','file'])$(id).disabled=true;
    let kind = '';
    try {
      if(file.size>50*1024*1024)throw Error('Choose a file smaller than 50 MB.');
      let ext=String(file.name||'').split('.').pop().toLowerCase();kind=KINDS.includes(ext)?ext:'other';
      // Mobile file pickers (WeChat, cloud drives, content URIs) can hand back a
      // name with no extension, so fall back to the file's signature and content.
      if(kind==='other'&&B.detect)kind=await B.detect(file);
      if(kind==='other')throw Error('This file could not be recognized. Choose an EPUB, PDF, TXT, DOCX, Markdown file or .ABM review archive. If your file picker renamed the file, keep its .epub, .txt or .pdf extension.');
      const baseName=String(file.name||'').replace(/\.[^.]+$/,'')||'Imported book';
      let result;
      if(kind==='epub')result=await B.epub(file);
      else if(kind==='docx')result=await B.docx(file);
      else if(kind==='abm')result=await B.reviewArchive(file);
      else if(['txt','md','markdown'].includes(kind))result=B.plain(B.decode?B.decode(await file.arrayBuffer()):await file.text(),baseName,kind!=='txt');
      else if(kind==='pdf'){const p=await readAudiobookPdf(file,setStatus);result={title:baseName,author:'',language:B.detectLanguage?B.detectLanguage(p.pages.map(x=>x.text||'').join(' '))||'unknown':'unknown',chapters:p.pages};}
      $('file-name').textContent=file.name||baseName;importing=false;showBook(result, origin);__track('import_succeeded');__track('source_added',{step:'input',origin,source:origin,kind,chapters:result.chapters.length});
    }catch(e){setStatus(e.message);__track('import_failed',{step:'input',origin,source:origin,kind:kind||kindOf(file),reason:reasonOf(e),error_name:errorNameOf(e),stage:failureStageOf(e,'input'),...(errorDetailOf(e)?{error_detail:errorDetailOf(e)}:{})});try{$('status').scrollIntoView({block:'nearest',behavior:'smooth'});}catch{}}
    finally{importing=false;for(const id of ['choose-file','try-epub-sample','source','review','file'])$(id).disabled=false;$('file').value='';}
  }
  $('choose-file').onclick=()=>$('file').click();$('file').onchange=e=>{if(e.target.files[0])importFile(e.target.files[0]);};
  for(const event of ['dragenter','dragover','dragleave','drop'])$('choose-file').addEventListener(event,e=>{e.preventDefault();$('choose-file').classList.toggle('drag-over',['dragenter','dragover'].includes(event));if(event==='drop'){if(e.dataTransfer.files.length===1)importFile(e.dataTransfer.files[0]);else setStatus('Choose one file at a time.');}});
  $('try-epub-sample').onclick=async()=>{if(busy||importing)return;const ticket=++importEpoch;$('try-epub-sample').disabled=true;try{const r=await fetch('/samples/epub-chapters.epub');if(!r.ok)throw Error('Sample unavailable.');const blob=await r.blob();if(ticket!==importEpoch)return;await importFile(new File([blob],'Sample chapters.epub'),'sample');}catch(e){if(ticket===importEpoch){setStatus(e.message);__track('import_failed',{step:'input',origin:'sample',source:'sample',kind:'epub',reason:reasonOf(e)});}}finally{if(!busy&&!importing)$('try-epub-sample').disabled=false;}};
  $('review').onclick=()=>{if(busy||importing)return;++importEpoch;try{showBook(B.plain($('source').value));__track('text_paste_succeeded');__track('source_added',{step:'input',origin:'paste',source:'paste',kind:'text',chapters:book.chapters.length});}catch(e){setStatus(e.message);__track('text_paste_failed',{step:'input',origin:'paste',source:'paste',kind:'text',reason:reasonOf(e)});}};
  for(const [id,fn]of [['select-all',()=>true],['select-none',()=>false],['select-invert',c=>!c.selected]])$(id).onclick=()=>{book.chapters.forEach(c=>{c.selected=fn(c);});invalidate();invalidatePreview();renderChapters();scheduleSave();__track('chapter_selected',{step:'chapters',origin:id,chapters:selected().length});};
  $('chapters-next').onclick=()=>{__track('chapters_confirmed');__track('chapter_selected',{step:'chapters',origin:'confirm',chapters:selected().length});go(3);};$('audio-next').onclick=()=>go(4);
  $('other-chapters').onclick=()=>go(2);$('new-book').onclick=()=>{++importEpoch;invalidate();invalidatePreview();if(coverUrl)URL.revokeObjectURL(coverUrl);coverUrl=null;book=null;interruptedRun=false;clearTimeout(saveTimer);saveTimer=undefined;session()?.clear?.().catch(()=>{});go(1);};
  async function saveReview(){try{const items=effective();if(!items.length)throw Error('Select readable chapters first.');const blob=await B.exportReview(book,items);download(blob,fileStem()+'.abm');}catch(e){setStatus(e.message);}}
  function download(blob,name){const a=document.createElement('a'),u=URL.createObjectURL(blob);a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);}
  $('export-review').onclick=saveReview;$('result-review').onclick=saveReview;
  applySampleSource();
  $('play-voice').onclick=async()=>{
    const a=$('voice-preview');
    if(!a.paused){a.pause();return;}
    $('book-preview').pause();
    if(cloudOn()){
      if(!cloudVoiceId()){const note=$('cloud-voice-status');if(note)note.textContent='Loading cloud voices…';await ensureCloudVoice();}
      const id=cloudVoiceId(),note=$('cloud-voice-status');
      if(!id){if(note)note.textContent='Cloud voices are not available right now. Choose a local English voice instead.';return;}
      clearRecovery();sampleRequest?.abort();const request=sampleRequest=new AbortController();
      const sampleStarted=performance.now();$('play-voice').disabled=true;if(note)note.textContent='Making a cloud voice sample…';
      try{
        const blob=await window.AudiobookCloud.sample('This is how this voice will read your book.',id,window.AudiobookCloud?.rate(speed())||0,request.signal);
        if(request!==sampleRequest || !cloudOn() || id!==cloudVoiceId())return;
        const url=URL.createObjectURL(blob);
        if(a.dataset.cloudUrl)URL.revokeObjectURL(a.dataset.cloudUrl);
        a.dataset.cloudUrl=url;a.src=url;a.playbackRate=1;
        if(note)note.textContent='Cloud sample ready. One sentence was sent to make it.';
        try{await a.play();}catch{if(request===sampleRequest && note)note.textContent='The cloud sample was generated but could not play. Try again.';}
      }catch(error){
        if(request!==sampleRequest || error.name==='AbortError')return;
        const failure=cloudFailure(error);
        // A failed sample is the cheapest signal that the cloud path is down.
        __track('generation_failed',{step:'sample',reason:failure.cloudReason,path:'cloud',duration_ms:Math.round(performance.now()-sampleStarted)});
        if(note){note.textContent=failure.message;offerLocalVoice('cloud-voice-status','preview-book');}
      }finally{if(request===sampleRequest){sampleRequest=undefined;$('play-voice').disabled=busy;}}
      return;
    }
    const src=AudiobookModes.sample(mode(),$('export-voice').value);
    if(!src){$('preview-status').textContent='No recorded sample for this voice yet. Click Generate reading preview to hear it.';return;}
    try{a.dataset.cloudUrl&&(URL.revokeObjectURL(a.dataset.cloudUrl),delete a.dataset.cloudUrl);a.src=src;a.playbackRate=speed();await a.play();}catch(e){$('preview-status').textContent='Voice sample could not play. Try again.';}
  };
  addEventListener('cloud-voice-change',()=>{
    if(busy || restoring)return;
    worker?.terminate();worker=undefined;
    invalidate();invalidatePreview();resetSample();voiceEvent('cloud-voice');syncLocalLanguageHint();updateCloudLimitUI();scheduleSave();
  });
  for(const id of ['dialogue-voices','export-voice','export-speed','read-parentheses','read-brackets'])$(id).addEventListener('change',()=>{
    invalidate();invalidatePreview();resetSample();$('podcast-options').hidden=$('output-format').value!=='podcast';if(book && id==='export-speed')renderChapters();
    if(id==='export-voice'||id==='export-speed'||id==='dialogue-voices')voiceEvent(id);
    if(id==='dialogue-voices')updateCloudLimitUI();
    scheduleSave();
  });
  const formatPanels=[];
  function addFormatPanel(anchor, result) {
    const panel=document.createElement('div');
    const id=result?'alternate-format':'pending-format';
    panel.className='export-options';
    panel.style.cssText='margin:16px 0;padding:16px;border-radius:12px;background:var(--line-soft,#f3f5ed);text-align:left';
    const label=document.createElement('label');
    label.htmlFor=id;
    label.textContent=result?'Export another format':'Download format';
    const select=$('output-format').cloneNode(true);
    select.id=id;
    select.style.cssText='width:100%;min-width:0;max-width:100%;text-overflow:ellipsis';
    const folder=document.createElement('div');
    const url=$('podcast-base').cloneNode();
    url.id=id+'-folder';
    url.style.cssText='width:100%;max-width:100%;box-sizing:border-box';
    const folderLabel=document.createElement('label');
    folderLabel.htmlFor=url.id;
    folderLabel.textContent='Public HTTPS folder where you will host the podcast';
    folder.append(folderLabel,url);
    const hint=document.createElement('p');
    hint.className='work-hint';
    hint.textContent=result?'Use the same narration to prepare another download. Save the current file first.':'You can change formats while narration runs. Only the selected format is prepared.';
    panel.append(label,select,folder,hint);
    if(result){
      const button=document.createElement('button');
      button.type='button';button.className='secondary';button.id='export-another';
      button.textContent='Prepare download';
      const alert=document.createElement('p');alert.setAttribute('role','status');alert.className='work-hint';
      button.onclick=()=>{
        if(busy||!narrationArchive)return;
        try{if(select.value==='podcast')AudiobookOutput.podcastBase(url.value)}
        catch(e){alert.textContent=e.message;url.focus();return}
        $('output-format').value=select.value;
        $('podcast-base').value=url.value;
        alert.textContent='';
        go(4);
        if(step===4)$('generate').click();
      };
      const note=document.createElement('p');note.className='work-hint result-note';
      note.textContent='Keep this tab open to reuse the narration. If browser storage is available, saved audio can be reused for up to 7 days on this device.';
      panel.append(button,alert,note);
    }
    if(result){
      select.onchange=()=>{
        folder.hidden=select.value!=='podcast';
        panel.querySelector('[role=status]').textContent='';
      };
    }else{
      select.onchange=()=>{ $('output-format').value=select.value;syncFormats();scheduleSave(); };
      url.oninput=()=>{ $('podcast-base').value=url.value;syncFormats();scheduleSave(); };
    }
    anchor.after(panel);
    formatPanels.push({panel,select,folder,url,hint,result});
  }
  function syncFormats(){
    const format=$('output-format').value;
    $('podcast-options').hidden=format!=='podcast';
    for(const {select,folder,url,result} of formatPanels){
      select.value=result && readyFormat ? (readyFormat==='zip'?'mp3':'zip') : format;
      folder.hidden=select.value!=='podcast';
      if(url.value!==$('podcast-base').value)url.value=$('podcast-base').value;
      const m=select.querySelector('[value=m4b]');
      if(m){m.disabled=!m4bSupported;m.textContent=$('output-format').querySelector('[value=m4b]').textContent;}
    }

  }
  $('output-format').addEventListener('change',()=>{syncFormats();scheduleSave();});
  $('podcast-base').addEventListener('input',()=>{syncFormats();scheduleSave();});
  function validatePodcast(){if($('output-format').value==='podcast')AudiobookOutput.podcastBase($('podcast-base').value);}
  function setBusy(value){
    if(value){clearRecovery();resetSample();}
    busy=value;
    window.AudiobookDialogueControls?.setBusy?.(value);
    document.querySelectorAll('#workbench button,#workbench input,#workbench select,#workbench textarea,#workbench summary').forEach(el=>{if(el.tagName!=='SUMMARY')el.disabled=value;});
    if(!value){
      document.querySelectorAll('.work-steps [data-go]').forEach(el=>el.disabled=Number(el.dataset.go)>1&&!book||Number(el.dataset.go)>2&&!selected().length||Number(el.dataset.go)===5&&!lastOutput);
      $('chapters-next').disabled=!selected().length;
      const m=$('output-format').querySelector('[value=m4b]');m.disabled=!m.dataset.supported;
      for(const id of ['cloud-language','cloud-narrator']){const el=$(id);if(el)el.disabled=!cloudOn()||!el.options.length;}
      syncFormats();
      window.AudiobookDialogueControls?.setBusy?.(false);
      window.AudiobookCloud?.syncRoles?.();
    }
  }
  async function synthesize(items,onMessage,cancelId){
    const cloud=cloudOn();
    if(cloud && !cloudVoiceId() && !(await ensureCloudVoice()))throw cloudFailure('failed');
    worker??=new Worker('/narration-worker.js?v=20270101c');
    const current=worker;
    return new Promise((resolve,reject)=>{
      let settled=false;
      const finish=(error,blob)=>{
        if(settled)return;settled=true;
        current.onmessage=current.onerror=null;
        $(cancelId).onclick=null;
        if(error)reject(error);else resolve(blob);
      };
      $(cancelId).onclick=()=>{current.terminate();if(worker===current)worker=undefined;finish(new DOMException('Canceled','AbortError'));};
      current.onmessage=({data})=>{
        if(settled || current!==worker)return;
        if(data.error){
          if(cloud && data.packaging){
            const failure=Error('Could not package the audio. Try exporting fewer chapters at a time.');
            failure.failureStep='export';
            finish(failure);return;
          }
          if(cloud && data.position){
            const failure=cloudFailure(data.error,data.cloudCode);
            const {section,segment,count}=data.position;
            failure.message='Section '+section+' of '+items.length+', part '+segment+' of '+count+'. '+failure.message;
            finish(failure);return;
          }
          const failure=Error(typeof data.error==='string'?data.error:'Local narration could not finish.');
          if(data.workerCode)failure.workerCode=String(data.workerCode);
          if(data.workerStep)failure.failureStep=String(data.workerStep);
          const detail=detailFromMessage(data.error);if(detail)failure.workerDetail=detail;
          finish(failure);return;
        }
        if(data.zip){finish(null,data.zip);return;}
        onMessage(data);
      };
      current.onerror=()=>{const failure=Error('The audio worker could not run. Try again.');failure.workerCode='worker_error';failure.failureStep='worker';failure.workerDetail='worker_crashed';finish(failure);};
      current.postMessage({engine:engine(),multiVoice:Boolean($('dialogue-voices').checked),chapters:items.map(({title,text})=>({title,text})),voice:cloud?'':$('export-voice').value,cloudVoice:cloud?cloudVoiceId():void 0,cloudRoles:cloud?window.AudiobookCloud?.roleVoices?.()||null:void 0,speed:speed()});
    });
  }
  $('preview-book').onclick=async()=>{
    if(busy)return;let items;
    try{items=effective();if(!items.length)throw Error('Select a chapter with readable text.');}catch(e){$('preview-status').textContent=e.message;return;}
    const previewStarted=performance.now();invalidatePreview();let excerpt=items[0].text.slice(0,320);if(excerpt.length<items[0].text.length)excerpt=excerpt.replace(/\s+\S*$/,'');
    $('preview-excerpt').textContent=excerpt;$('preview-excerpt').hidden=false;$('voice-preview').pause();setBusy(true);$('cancel-preview').disabled=false;$('cancel-preview').hidden=false;
    AudiobookGeneration.start({engine:engine(),cancel:()=>$('cancel-preview').click(),inline:true});
    let previewCanceled=false;
    try{const blob=await synthesize([{title:'Reading preview',text:excerpt}],data=>{AudiobookGeneration.message(data);if(data.status)$('preview-status').textContent=data.status;},'cancel-preview');
      $('cancel-preview').onclick=()=>{previewCanceled=true;};
      const zip=await JSZip.loadAsync(blob);const audio=await zip.file('001.mp3').async('blob');
      if(previewCanceled)throw new DOMException('Canceled','AbortError');
      previewUrl=URL.createObjectURL(new Blob([audio],{type:'audio/mpeg'}));$('book-preview').src=previewUrl;$('book-preview').hidden=false;$('preview-status').textContent=cloudOn()?'Your text, read by the selected cloud voice at the selected speed.':$('dialogue-voices').checked?'Your text, with experimental dialogue voices and the selected speed.':'Your text, with the selected narrator and speed.';AudiobookGeneration.end('canceled','Reading preview ready.');}
    catch(e){
      const canceled=previewCanceled||e.name==='AbortError';
      if(!canceled)$('preview-book').textContent='Retry reading preview';
      worker?.terminate();worker=undefined;
      const message=canceled?'Preview canceled.':e.message;
      $('preview-status').textContent=message;
      // Recorded with the same fixed vocabulary as a full generation failure, so
      // a broken cloud voice leaves evidence even when the visitor stops at a preview.
      if(!canceled)__track('generation_failed',{step:'preview',reason:generationReason(e),path:engine(),duration_ms:Math.round(performance.now()-previewStarted),error_name:errorNameOf(e),stage:failureStageOf(e,'preview'),...(errorDetailOf(e)?{error_detail:errorDetailOf(e)}:{})});
      AudiobookGeneration.end(canceled?'canceled':'failed',message);
      if(!canceled && e.cloudReason)offerLocalVoice('preview-status','preview-book');
    }
    finally{$('cancel-preview').onclick=null;$('cancel-preview').hidden=true;setBusy(false);}
  };
  $('generate').onclick=async()=>{
    if(busy||limitChecking)return;let items;try{items=effective();validatePodcast();if(!items.length)throw Error('Select readable text first.');}catch(e){setStatus(e.message);__track('tool_blocked',{step:'generate',origin:bookOrigin,reason:reasonOf(e)});return;}
    const reuse=Boolean(narrationArchive);
    if(!reuse && cloudRunCapped()){
      const multi=Boolean($('dialogue-voices')?.checked);
      let unlocked=false;
      if(!multi){
        limitChecking=true;
        try{unlocked=await entitlement();}finally{limitChecking=false;}
        if(busy)return;
      }
      const chars=selectionChars(items);
      const limit=multi?cloudMultiFreeLimit:cloudSingleFreeLimit;
      if(chars>limit && (multi || !unlocked)){
        showCloudLimit(chars,multi);
        updateCloudLimitUI();
        __track('tool_blocked',{step:'generate',origin:bookOrigin,reason:multi?'cloud_multi_voice_cap':'cloud_free_limit',chars,unlocked:multi?false:unlocked});
        return;
      }
    }
    if(!reuse)invalidate();
    invalidatePreview();$('voice-preview').pause();setBusy(true);sessionSuppressed=false;interruptedRun=true;flushSave();
    const pending=formatPanels[0];
    pending.select.disabled=pending.url.disabled=reuse;
    $('cancel').textContent=reuse?'Cancel export':'Cancel generation';
    $('export-status').textContent=reuse?'Reusing your narration…':'Preparing '+engineLabel()+' narration…';const generateStarted=performance.now();if(!reuse)__track('generation_started',{step:'generate',origin:bookOrigin,chapters:items.length,path:engine(),format:formatOf(),speed:speed()});__track('task_start',{step:reuse?'export':'generate',origin:bookOrigin,path:engine(),format:formatOf(),chapters:items.length});$('generate').hidden=true;$('cancel').hidden=false;$('cancel').disabled=false;const job=++run;
    let canceled=false;const stop=()=>{canceled=true;worker?.terminate();worker=undefined;run++;};
    AudiobookGeneration.start({engine:engine(),cancel:()=>$('cancel').click(),inline:true,download:()=>$('export-link').click()});
    let failStage='synthesize';
    try{
      const blob=narrationArchive || await synthesize(items,data=>{AudiobookGeneration.message(data);if(data.status)$('export-status').textContent=data.status;},'cancel');
      narrationArchive=blob;
      pending.select.disabled=pending.url.disabled=true;
      pending.hint.textContent='Preparing your file. Cancel this step to choose another format without losing the narration.';
      $('cancel').textContent='Cancel export';
      $('cancel').onclick=stop;
      validatePodcast();
      failStage='unzip';
      const zip=await JSZip.loadAsync(blob);const tracks=JSON.parse(await zip.file('chapters.json').async('string'));
      failStage='package';
      const result=await AudiobookOutput.packageAudio({zip,tracks,book,format:$('output-format').value,base:$('podcast-base').value,canceled:()=>canceled||job!==run,onProgress:s=>{$('export-status').textContent=s;AudiobookGeneration.message({status:s,progress:{phase:'packaging',packagingLabel:({mp3:'Preparing your MP3 file',m4b:'Packaging your M4B file',zip:'Packaging ZIP',podcast:'Packaging your podcast ZIP'})[$('output-format').value]||'Packaging your download'}});}});
      if(canceled||job!==run)throw new DOMException('Canceled','AbortError');
      if(outputUrl)URL.revokeObjectURL(outputUrl);
      if(resultAudioUrl)URL.revokeObjectURL(resultAudioUrl);
      readyFormat=$('output-format').value;
      lastOutput=result;lastTracks=tracks;outputUrl=URL.createObjectURL(result.blob);$('export-link').href=outputUrl;$('export-link').download='audiobook.'+result.extension;const downloadLabel=document.createElement('span');downloadLabel.setAttribute('data-clarity-unmask','true');downloadLabel.textContent='Download audiobook ('+result.label+')';$('export-link').replaceChildren(downloadLabel);$('export-link').hidden=false;
      if(result.preview){resultAudioUrl=URL.createObjectURL(result.preview);$('result-player').src=resultAudioUrl;$('result-player').hidden=false;$('result-player-label').textContent=['zip','podcast'].includes($('output-format').value)?'Listen to the first selected chapter. The ZIP contains all selected chapters.':'Listen to your audiobook.';$('result-player-label').hidden=false;}
      resultDurationText=Math.floor(Math.round(result.duration)/60)+' min '+(Math.round(result.duration)%60)+' sec';summary($('result-summary'),resultDurationText);
      $('export-status').textContent='Audiobook ready.';if(!reuse)__track('generation_succeeded');__track('task_complete',{step:reuse?'export':'generate',origin:bookOrigin,path:engine(),format:formatOf(),chapters:tracks.length,duration_ms:Math.round(performance.now()-generateStarted)});if(!reuse)__track('generation_completed',{step:'generate',origin:bookOrigin,chapters:tracks.length,duration:durationBucket(result.duration),path:engine(),format:formatOf(),files:fileCountOf()});AudiobookGeneration.end('complete','Audiobook ready. The download starts automatically — use the button if your browser blocks it.');interruptedRun=false;setBusy(false);go(5);revealDownload();saveDownload();saveResultFiles(result);scheduleSave(0);
    }catch(e){
      const stopped=canceled||e.name==='AbortError';
      if(narrationArchive){
        const message=(stopped?'Export canceled.':'Export failed. '+e.message)+' Your narration is ready. Choose a format and prepare the download again.';
        AudiobookGeneration.end(stopped?'canceled':'failed',message);
        $('export-status').textContent=message;
        __track(stopped?'export_canceled':'export_failed',{step:'export',format:formatOf(),reason:stopped?'canceled':generationReason(e)});
        return;
      }
      if(!stopped)$('generate').textContent='Retry generation';
      if(!stopped)__track('task_error',{step:'generate',origin:bookOrigin,reason:generationReason(e),path:engine(),format:formatOf(),chapters:items.length});
      __track(stopped?'generation_canceled':'generation_failed',{step:'generate',origin:bookOrigin,reason:stopped?'canceled':generationReason(e),path:engine(),format:formatOf(),chapters:items.length,duration_ms:Math.round(performance.now()-generateStarted),...(stopped?{}:{error_name:errorNameOf(e),stage:failureStageOf(e,failStage),...(errorDetailOf(e)?{error_detail:errorDetailOf(e)}:{})})});
      worker?.terminate();worker=undefined;
      const message=stopped?'Generation canceled. You can retry.':e.cloudReason?e.message:'Generation failed: '+e.message;
      AudiobookGeneration.end(stopped?'canceled':'failed',message);
      $('export-status').textContent=message;
      if(!stopped && e.cloudReason)offerLocalVoice('export-status','generate');
    }
    finally{
      pending.hint.textContent=narrationArchive?'Your narration is ready in this tab. Changing the format will reuse it.':'You can change formats while narration runs. Only the selected format is prepared.';
      if(narrationArchive)$('generate').textContent='Prepare download';
      $('cancel').onclick=null;$('cancel').hidden=true;$('generate').hidden=false;interruptedRun=false;setBusy(false);scheduleSave();}
  };
  window.addEventListener('pagehide',()=>{if(saveTimer){clearTimeout(saveTimer);saveTimer=undefined;flushSave();}sampleRequest?.abort();sampleRequest=undefined;worker?.terminate();worker=undefined;});
  addEventListener('workbench-session-cleared',()=>{sessionSuppressed=true;clearTimeout(saveTimer);saveTimer=undefined;});
  // Keep recovery details available without placing them in the main work surface.
  const storage=document.querySelector('.generation-saved');if(storage)$('storage-container').append(storage);
  arrangeCompleteStep();
  addFormatPanel($('generation-summary'),false);
  addFormatPanel($('export-link'),true);
  syncFormats();
  AudiobookOutput.supportedM4b().then(supported=>{m4bSupported=supported;const el=$('output-format').querySelector('[value=m4b]');el.disabled=!supported;el.dataset.supported=supported?'yes':'';el.textContent=supported?'M4B with chapters and cover':'M4B — unavailable in this browser';$('m4b-support').textContent=supported?'M4B embeds chapter names and an available cover. An extra local AAC encoder loads only if needed.':'M4B packaging is unavailable in this browser. MP3 downloads work without it.';syncFormats();});
  // The moment an audiobook is ready, saving it is the visitor's next action:
  // keep the download button right under the player (in view on small screens
  // and clear of the tall summary) and keep the optional support ask out of
  // the way until a file is saved by hand.
  function arrangeCompleteStep(){
    const step5=document.querySelector('[data-step="5"]'),link=$('export-link'),player=$('result-player');
    // The player and the primary download button sit together: the summary
    // card is taller than a laptop viewport, so a button above it can end up
    // out of sight while the visitor is looking at the player.
    if(step5&&link&&player&&step5.contains(player)&&player.parentNode===link.parentNode&&link.previousElementSibling!==player)
      player.parentNode.insertBefore(link,player.nextSibling);
    if(step5&&!step5.querySelector('.support-inline')){
      const note=document.createElement('p');note.className='work-hint support-inline';
      note.innerHTML='Free to use? <a href="/account#support-project" target="_blank" rel="noopener" data-support-link>Optional: support this project — US$3</a>. It unlocks nothing; the converter stays free.';
      const footer=step5.querySelector('.work-footer');if(footer)footer.before(note);else step5.append(note);
    }
  }
  function revealDownload(){
    arrangeCompleteStep();
    requestAnimationFrame(()=>{const link=$('export-link');if(!link||link.hidden)return;const r=link.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight)link.scrollIntoView({block:'center'});});
  }
  function saveDownload(manual){
    if(!lastOutput){__track('tool_blocked',{step:'export',reason:'no_result'});return;}
    const share={step:'export',origin:bookOrigin,format:readyFormat==='m4b'?'m4b':'mp3',files:['zip','podcast'].includes(readyFormat)?'multi':'single'};
    __track('export_started',share);
    try{const link=document.createElement('a');link.href=$('export-link').href;link.download=fileStem()+'.'+lastOutput.extension;link.click();__track('export_completed',share);if(manual)setTimeout(supportPrompt,800);}
    catch(e){__track('export_failed',{...share,reason:reasonOf(e)});}
  }
  $('export-link').addEventListener('click',event=>{
    event.preventDefault();
    saveDownload(true);
  });
  // Optional support prompt: once per page life, only after the visitor has saved a download.
  let supportShown=false;
  function supportPrompt(){
    if(supportShown)return;supportShown=true;
    const previous=document.activeElement;
    const wrap=document.createElement('div');wrap.className='support-prompt';wrap.id='support-prompt';
    wrap.setAttribute('role','dialog');wrap.setAttribute('aria-modal','true');wrap.setAttribute('aria-labelledby','support-prompt-title');
    wrap.innerHTML='<div class="support-prompt-box" tabindex="-1">'+
      '<button type="button" class="support-prompt-close" data-support-close aria-label="Close">&times;</button>'+
      '<p class="eyebrow">One small ask</p>'+
      '<h2 id="support-prompt-title">Enjoying your audiobook?</h2>'+
      '<p>This converter is free and runs entirely in your browser. If it saved you time, you can support its upkeep with a one-time payment.</p>'+
      '<p class="support-prompt-note">A US$3 support payment is voluntary. You are charged once, it never renews, and it unlocks nothing — the free converter keeps working exactly the same.</p>'+
      '<div class="support-prompt-actions">'+
        '<a class="button" href="/account#support-project" target="_blank" rel="noopener" data-support-link>Support this project — US$3</a>'+
        '<button type="button" class="support-prompt-dismiss" data-support-close>Continue without supporting</button>'+
      '</div></div>';
    const box=wrap.firstElementChild;
    const close=()=>{wrap.remove();document.removeEventListener('keydown',onKey);try{previous&&previous.focus&&previous.focus();}catch{}};
    const onKey=e=>{
      if(e.key==='Escape'){e.preventDefault();close();return;}
      if(e.key!=='Tab')return;
      const items=[...wrap.querySelectorAll('a[href],button:not([disabled])')];if(!items.length)return;
      const first=items[0],last=items[items.length-1];
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    };
    wrap.addEventListener('click',e=>{if(e.target===wrap)close();});
    for(const el of wrap.querySelectorAll('[data-support-close]'))el.addEventListener('click',close);
    document.addEventListener('keydown',onKey);
    document.body.append(wrap);box.focus();
  }
  const room = $('listening-room');
  if (room) {
    const passages = {
  "fiction": "At midnight, the lighthouse blinked twice. June unfolded the letter. The ink was still wet, and the handwriting was her own.",
  "nonfiction": "On a clear night, look for the faint glow on the dark side of a crescent moon. That light has bounced off Earth before reaching the moon.",
  "study": "To review a chapter, close the book and write down three ideas from memory. Then open it again and check what you missed."
};
    const choices = room.querySelectorAll('[data-reading]');
    let current;
    function choose(choice) {
      if (current === choice) return;
      current = choice;
      for (const item of choices) item.setAttribute('aria-pressed', String(item === current));
      $('reading-copy').textContent = passages[current.dataset.reading];
      for (const audio of room.querySelectorAll('audio')) {
        audio.pause();
        audio.src = '/samples/' + current.dataset.reading + '-' + audio.dataset.reader + '.mp3';
      }
    }
    for (const choice of choices) choice.onclick = () => choose(choice);
    $('load-reading').onclick = async () => {
      if (busy || importing) return;
      if ((book || $('source').value.trim()) && !confirm('Open this sample instead of your current text? Unsaved chapter edits and generated audio will be cleared.')) return;
      const text = passages[current.dataset.reading];
      await importFile(new File([text], current.textContent + '.txt', {type:'text/plain'}), 'sample');
    };
    for (const audio of room.querySelectorAll('audio')) {
      audio.addEventListener('playing', () => __track('voice_preview_played', {
        step:'input', origin:'sample', source:current.dataset.reading, voice:audio.dataset.reader
      }));
    }
    choose(choices[0]);
    room.hidden = false;
  }
  function restoreLocalSettings(s) {
    const mode = ['fast','enhanced'].includes(s.mode) ? s.mode : 'fast';
    $('narration-mode').value = mode; previousMode = mode;
    if (s.voice) selectedVoices[mode] = s.voice;
    voiceOptions();
    if (s.voice && [...$('export-voice').options].some(o => o.value === s.voice)) $('export-voice').value = s.voice;
    if ([...$('export-speed').options].some(o => o.value === String(s.speed))) $('export-speed').value = String(s.speed);
    $('dialogue-voices').checked = Boolean(s.dialogue);
    $('read-parentheses').checked = s.parentheses !== false;
    $('read-brackets').checked = s.brackets !== false;
    if (s.format && [...$('output-format').options].some(o => o.value === s.format)) $('output-format').value = s.format;
    if ($('podcast-base')) $('podcast-base').value = s.podcastBase || '';
    $('podcast-options').hidden = $('output-format').value !== 'podcast';
    if ($('cloud-voice-use')) $('cloud-voice-use').checked = Boolean(s.cloud);
  }
  function restoreBookState(record) {
    const saved = record.book;
    const chapters = (saved.chapters || [])
      .filter(c => c && typeof c.text === 'string')
      .map((c, i) => ({title: c.title || ('Section ' + (i + 1)), text: c.text, supplementary: Boolean(c.supplementary), selected: c.selected !== false}));
    if (!chapters.length) return false;
    book = {
      title: saved.title || 'Imported book',
      author: saved.author || '',
      language: saved.language || 'unknown',
      chapters,
      cover: saved.cover || undefined
    };
    bookOrigin = record.origin || 'file';
    $('book-title').textContent = book.title;
    $('book-author').textContent = book.author ? 'by ' + book.author : 'Author not provided';
    const w = book.chapters.filter(c => !c.supplementary).reduce((s, c) => s + B.words(c.text), 0);
    $('book-meta').textContent = book.chapters.filter(c => !c.supplementary).length + ' main sections · ' + w.toLocaleString() + ' words · ' + book.language;
    if (coverUrl) URL.revokeObjectURL(coverUrl); coverUrl = null;
    $('book-cover').hidden = !book.cover;
    if (book.cover) { coverUrl = URL.createObjectURL(book.cover); $('book-cover').src = coverUrl; }
    else $('book-cover').removeAttribute('src');
    renderChapters();
    try{window.AudiobookCloud?.syncLanguage?.(true);}catch{}
    syncLocalLanguageHint();
    if (bookIsNonEnglish()) setStatus('Detected '+languageName(book.language)+' text. Local voices read English only; tick “Use a cloud voice” in Audio settings to narrate it.');
    return true;
  }
  async function restoreCloud(settings) {
    const box = $('cloud-voice-use');
    if (!box || !settings.cloud) return;
    let catalog = null;
    try {
      catalog = await Promise.race([
        Promise.resolve(window.AudiobookCloud?.load?.()).catch(() => null),
        new Promise(resolve => setTimeout(() => resolve('timeout'), 1200))
      ]);
    } catch { return; }
    if (!catalog || catalog === 'timeout' || !restoring) return;
    box.checked = true;
    box.dispatchEvent(new Event('change', {bubbles: true}));
    await Promise.resolve();
    if (!restoring) return;
    const language = $('cloud-language');
    if (language && settings.cloudLanguage && [...language.options].some(o => o.value === settings.cloudLanguage)) {
      language.value = settings.cloudLanguage;
      language.dispatchEvent(new Event('change', {bubbles: true}));
    }
    const narrator = $('cloud-narrator');
    if (narrator && settings.cloudNarrator && [...narrator.options].some(o => o.value === settings.cloudNarrator)) {
      narrator.value = settings.cloudNarrator;
      narrator.dispatchEvent(new Event('change', {bubbles: true}));
    }
    window.AudiobookCloud?.setRoles?.(settings.cloudMale, settings.cloudFemale);
  }
  function restoreResult(meta, files) {
    if (!meta || !files || !(files.output instanceof Blob)) return false;
    readyFormat = ['mp3','zip','m4b','podcast'].includes(meta.readyFormat) ? meta.readyFormat : $('output-format').value;
    const preview = files.preview instanceof Blob ? files.preview : files.output;
    lastOutput = {
      blob: files.output,
      preview,
      extension: meta.extension || 'mp3',
      label: meta.label || 'MP3',
      duration: Number(meta.duration) || 0
    };
    lastTracks = null;
    resultDurationText = meta.durationText || (lastOutput.duration ? Math.floor(Math.round(lastOutput.duration)/60)+' min '+(Math.round(lastOutput.duration)%60)+' sec' : '');
    outputUrl = URL.createObjectURL(lastOutput.blob);
    const link = $('export-link');
    link.href = outputUrl; link.download = 'audiobook.' + lastOutput.extension;
    const downloadLabel = document.createElement('span');
    downloadLabel.setAttribute('data-clarity-unmask', 'true');
    downloadLabel.textContent = 'Download audiobook (' + lastOutput.label + ')';
    link.replaceChildren(downloadLabel); link.hidden = false;
    if (meta.hasPlayer !== false && preview) {
      resultAudioUrl = URL.createObjectURL(preview);
      $('result-player').src = resultAudioUrl;
      $('result-player').hidden = false;
      $('result-player-label').textContent = meta.playerLabel || 'Listen to your audiobook.';
      $('result-player-label').hidden = false;
    }
    summary($('result-summary'), resultDurationText || 'ready');
    $('export-status').textContent = 'Audiobook ready.';
    const alternate = formatPanels.find(panel => panel.result);
    if (alternate) {
      const button = alternate.panel.querySelector('#export-another');
      if (button) button.disabled = true;
      const note = alternate.panel.querySelector('.result-note');
      if (note) note.textContent = 'This finished file was restored after a reload. To export another format, choose other chapters and generate again — completed sections are saved on this device.';
    }
    return true;
  }
  async function restoreSession() {
    const api = session();
    if (!api?.load) return;
    let record;
    try { record = await api.load(); } catch { return; }
    if (!record || record.v !== 1 || !record.book || !Array.isArray(record.book.chapters) || !record.book.chapters.length) return;
    if (book || busy || importing || step !== 1) return;
    restoring = true;
    try {
      const settings = record.settings || {};
      restoreLocalSettings(settings);
      if (!restoreBookState(record)) return;
      let target = Number(record.step) || 2;
      let message = '', label = '', restoredResult = false;
      if (target === 5) {
        let files = null;
        if (record.result) { try { files = await api.loadFiles?.(); } catch {} }
        if (restoreResult(record.result, files)) {
          target = 5; restoredResult = true;
        } else {
          target = 4; label = 'Prepare download';
          message = record.interrupted
            ? 'Your last conversion stopped when the page reloaded. Completed sections are saved on this device — click Prepare download to continue.'
            : 'The finished file was not kept after the reload. Completed sections are saved on this device — click Prepare download to prepare it again.';
        }
      } else if (target >= 4) {
        target = 4;
        if (record.interrupted) {
          label = 'Resume generation';
          message = 'Your last conversion stopped when the page reloaded. Completed sections saved on this device will be reused — click Resume generation to continue.';
        }
      }
      if (target < 2) target = 1;
      syncFormats();
      go(target);
      if (step !== target) go(2);
      if (message && step === 4) {
        $('export-status').textContent = message;
        if (label) $('generate').textContent = label;
      }
      if (settings.cloud) {
        await restoreCloud(settings);
        if (restoredResult) summary($('result-summary'), resultDurationText);
        else if (step === 4) { try { summary($('generation-summary')); } catch {} }
      }
    } finally {
      interruptedRun = false;
      restoring = false;
      syncLocalLanguageHint();updateCloudLimitUI();
    }
  }
  try { session()?.prune?.().catch(() => {}); } catch {}
  entitlement().catch(()=>{});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&Date.now()-entitlementAt>15000)entitlement(true).catch(()=>{});});
  window.AudiobookWorkbench={getBook:()=>book,getStep:()=>step};
  restoreSession().catch(() => {});
})();

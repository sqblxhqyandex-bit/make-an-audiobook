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
    const text = String(error.code || error.message || error.name || 'error').toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_+|_+$/g, '');
    return text.split('_').slice(0, 4).join('_').slice(0, 48) || 'error';
  }
  const formatOf = () => $('output-format').value === 'm4b' ? 'm4b' : 'mp3';
  const fileCountOf = () => ['zip','podcast'].includes($('output-format').value) ? 'multi' : 'single';
  const durationBucket = seconds => {const m = Number(seconds) || 0;return m < 60 ? 'under-1m' : m < 300 ? '1-5m' : m < 900 ? '5-15m' : m < 3600 ? '15-60m' : '60m-plus';};
  function voiceEvent(origin) {
    __track('voice_selected', {step:'voice', origin, voice: cloudOn() ? (cloudVoiceId() || 'cloud') : $('export-voice').value, speed: speed(), path: cloudOn() ? 'cloud' : 'local'});
  }
  let book, step = 1, busy = false, importing = false, worker, outputUrl, coverUrl, previewUrl, resultAudioUrl;
  let lastOutput, lastTracks, editorIndex, run = 0, importEpoch = 0, m4bSupported = null, m4bBlocked = false;
  __track('tool_view', {step:'visit'});

  const mode=()=>$('narration-mode').value;
  const cloudOn=()=>Boolean($('cloud-voice-use')?.checked);
  const engine=()=>cloudOn()?'cloud':mode();
  const engineLabel=()=>cloudOn()?'Cloud · free':AudiobookModes.label(mode());
  const cloudVoiceId=()=>($('cloud-narrator')?.value||'').trim();
  const selectedVoices={fast:'af_heart',enhanced:'af_heart'};let previousMode='fast';
  function voiceOptions(){
    $('export-voice').replaceChildren();
    for(const [value,label] of AudiobookModes.voices(mode())){const o=document.createElement('option');o.value=value;o.textContent=label;$('export-voice').append(o);}
    $('export-voice').value=selectedVoices[mode()];$('mode-description').textContent=AudiobookModes.note(mode());
    $('voice-preview').pause();$('voice-preview').src=AudiobookModes.sample(mode(),$('export-voice').value);
  }
  queueMicrotask(()=>{$('narration-mode').value='fast';voiceOptions();});
  $('narration-mode').addEventListener('change',()=>{if(busy){$('narration-mode').value=previousMode;return;}selectedVoices[previousMode]=$('export-voice').value;previousMode=mode();invalidate();invalidatePreview();$('export-status').textContent='';worker?.terminate();worker=undefined;voiceOptions();voiceEvent('narration-mode');});
  $('export-voice').addEventListener('change',()=>{selectedVoices[mode()]=$('export-voice').value;});

  const selected = () => book?.chapters.filter(c => c.selected) || [];
  const options = () => ({parentheses:$('read-parentheses').checked, brackets:$('read-brackets').checked});
  const effective = () => selected().map(c => ({...c,text:B.narration(c.text,options())})).filter(c => c.text.trim());
  const formatName = () => $('output-format').selectedOptions[0].textContent;
  const speed = () => Number($('export-speed').value);
  const length = w => {const seconds = Math.ceil(w/150/speed()*60);return seconds<60 ? 'less than 1 min' : Math.ceil(seconds/60)+' min';};
  const setStatus = s => {$('status').textContent=s;};
  const fileStem = () => (book?.title || 'audiobook').replace(/[^\p{L}\p{N} ._-]/gu,'').slice(0,100) || 'audiobook';
  function invalidate() {
    if (busy) return;
    AudiobookGeneration.invalidate();$('generate').textContent='Generate audiobook';
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    if (resultAudioUrl) URL.revokeObjectURL(resultAudioUrl);
    outputUrl=resultAudioUrl=null;lastOutput=null;lastTracks=null;
    $('result-player').pause();$('result-player').removeAttribute('src');$('result-player').hidden=true;$('result-player-label').hidden=true;
    $('export-link').hidden=true;$('export-link').removeAttribute('href');
    $('workbench').querySelector('.work-steps [data-go="5"]').disabled=true;
    if (step===5) go(2);
  }
  function invalidatePreview() {
    $('preview-book').textContent='Generate reading preview';$('book-preview').pause();$('book-preview').removeAttribute('src');$('book-preview').hidden=true;
    $('preview-excerpt').hidden=true;$('preview-status').textContent='';
    if (previewUrl) URL.revokeObjectURL(previewUrl);previewUrl=null;
  }
  function go(n) {
    if (busy || importing || (n>1&&!book) || (n>2&&!selected().length) || (n===5&&!lastOutput)) {__track('tool_blocked',{step:'step-'+n,reason:busy?'busy':importing?'importing':n>1&&!book?'no_book':n>2&&!selected().length?'no_chapters':'no_result'});return;}
    if (n===4) {try {if (!effective().length) throw Error('The selected chapters have no text with these reading options.');validatePodcast();summary($('generation-summary'));} catch(e){setStatus(e.message);__track('tool_blocked',{step:'step-4',reason:reasonOf(e)});return;}}
    $('voice-preview').pause();$('book-preview').pause();$('result-player').pause();$('multi-voice-example')?.pause();step=n;
    document.querySelectorAll('[data-step]').forEach(el => {el.hidden=Number(el.dataset.step)!==n;});
    document.querySelectorAll('.work-steps [data-go]').forEach(el => {const k=Number(el.dataset.go);el.disabled=k>1&&!book || k>2&&!selected().length || k===5&&!lastOutput;el.classList.toggle('done',k<n);if(k===n)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');});
    setStatus('');document.querySelector('[data-step="'+n+'"] h2').focus({preventScroll:true});
    if (n>=3 && m4bSupported===false && !m4bBlocked) {m4bBlocked=true;__track('tool_blocked',{step:'format',reason:'m4b_unavailable'});}
    if ($('workbench').getBoundingClientRect().top<0) $('workbench').scrollIntoView({behavior:'smooth',block:'start'});
  }
  document.querySelectorAll('[data-go]').forEach(el => el.onclick=()=>go(Number(el.dataset.go)));
  function summary(target,actual) {
    target.replaceChildren();const h=document.createElement('h3');h.textContent=book.title;target.append(h);
    const dl=document.createElement('dl');
    for (const [key,value] of [['Voice style',$('dialogue-voices').checked&&!cloudOn()?'Experimental narrator + dialogue':'Single narrator'],['Narration mode',engineLabel()],['Selected chapters',selected().length+' / '+book.chapters.length],['Narrator',cloudOn()?(window.AudiobookCloud?.label?.()||'Cloud voice'):$('export-voice').selectedOptions[0].textContent],['Speed',speed()+'×'],['Format',formatName()],[actual?'Audio length':'Approximate listening length',actual || length(effective().reduce((s,c)=>s+B.words(c.text),0))]]) {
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
      input.onchange=()=>{c.selected=input.checked;invalidate();invalidatePreview();selectionSummary();__track('chapter_selected',{step:'chapters',origin:'toggle',index:i,chapters:selected().length});};
      edit.onclick=()=>{editorIndex=i;$('chapter-title-edit').value=c.title;$('chapter-text-edit').value=c.text;$('chapter-editor').showModal();};
      label.append(input,name);li.append(label,duration,edit);$(c.supplementary?'extra-chapters':'chapters').append(li);if(c.supplementary)extras++;
    });
    $('supplementary').hidden=!extras;$('supplementary-label').textContent=extras+' additional book sections (optional)';selectionSummary();
  }
  $('save-chapter').onclick=()=>{
    const t=$('chapter-text-edit').value.trim(),title=$('chapter-title-edit').value.trim();
    if(!t||!title){$('chapter-text-edit').setCustomValidity('Provide a title and readable text.');$('chapter-text-edit').reportValidity();return;}
    $('chapter-text-edit').setCustomValidity('');book.chapters[editorIndex].text=t;book.chapters[editorIndex].title=title;invalidate();invalidatePreview();renderChapters();$('chapter-editor').close();
  };
  function showBook(value) {
    invalidate();invalidatePreview();book=value;book.chapters.forEach(c=>{c.selected=!c.supplementary;});
    $('book-title').textContent=book.title;$('book-author').textContent=book.author?'by '+book.author:'Author not provided';
    const w=book.chapters.filter(c=>!c.supplementary).reduce((s,c)=>s+B.words(c.text),0);
    $('book-meta').textContent=book.chapters.filter(c=>!c.supplementary).length+' main sections · '+w.toLocaleString()+' words · '+book.language;
    if(coverUrl)URL.revokeObjectURL(coverUrl);coverUrl=null;
    $('book-cover').hidden=!book.cover;if(book.cover){coverUrl=URL.createObjectURL(book.cover);$('book-cover').src=coverUrl;}
    renderChapters();go(2);
    if(!/^en\b/i.test(book.language)&&book.language!=='unknown')setStatus('This book is marked '+book.language+'. Narration voices are English only, so non-English text is read with English pronunciation. Play a reading preview before generating a whole chapter.');
  }
  async function importFile(file, origin = 'file') {
    if(busy||importing)return;++importEpoch;importing=true;setStatus('Reading your file locally…');for(const id of ['choose-file','try-epub-sample','source','review','file'])$(id).disabled=true;
    try {
      if(file.size>50*1024*1024)throw Error('Choose a file smaller than 50 MB.');
      const ext=file.name.split('.').pop().toLowerCase();let result;
      if(ext==='epub')result=await B.epub(file);
      else if(ext==='docx')result=await B.docx(file);
      else if(ext==='abm')result=await B.reviewArchive(file);
      else if(['txt','md','markdown'].includes(ext))result=B.plain(await file.text(),file.name.replace(/\.[^.]+$/,''),ext!=='txt');
      else if(ext==='pdf'){const p=await readAudiobookPdf(file,setStatus);result={title:file.name.replace(/\.pdf$/i,''),author:'',language:'unknown',chapters:p.pages};}
      else throw Error('Choose EPUB, PDF, TXT, DOCX, Markdown or an .ABM review archive. Legacy .doc files need to be saved as .docx first.');
      $('file-name').textContent=file.name;importing=false;showBook(result);__track('import_succeeded');__track('source_added',{step:'input',origin,source:origin,kind:kindOf(file),chapters:result.chapters.length});
    }catch(e){setStatus(e.message);__track('import_failed',{step:'input',origin,source:origin,kind:kindOf(file),reason:reasonOf(e)});}finally{importing=false;for(const id of ['choose-file','try-epub-sample','source','review','file'])$(id).disabled=false;$('file').value='';}
  }
  $('choose-file').onclick=()=>$('file').click();$('file').onchange=e=>{if(e.target.files[0])importFile(e.target.files[0]);};
  for(const event of ['dragenter','dragover','dragleave','drop'])$('choose-file').addEventListener(event,e=>{e.preventDefault();$('choose-file').classList.toggle('drag-over',['dragenter','dragover'].includes(event));if(event==='drop'){if(e.dataTransfer.files.length===1)importFile(e.dataTransfer.files[0]);else setStatus('Choose one file at a time.');}});
  $('try-epub-sample').onclick=async()=>{if(busy||importing)return;const ticket=++importEpoch;$('try-epub-sample').disabled=true;try{const r=await fetch('/samples/epub-chapters.epub');if(!r.ok)throw Error('Sample unavailable.');const blob=await r.blob();if(ticket!==importEpoch)return;await importFile(new File([blob],'Sample chapters.epub'),'sample');}catch(e){if(ticket===importEpoch){setStatus(e.message);__track('import_failed',{step:'input',origin:'sample',source:'sample',kind:'epub',reason:reasonOf(e)});}}finally{if(!busy&&!importing)$('try-epub-sample').disabled=false;}};
  $('review').onclick=()=>{if(busy||importing)return;++importEpoch;try{showBook(B.plain($('source').value));__track('text_paste_succeeded');__track('source_added',{step:'input',origin:'paste',source:'paste',kind:'text',chapters:book.chapters.length});}catch(e){setStatus(e.message);__track('text_paste_failed',{step:'input',origin:'paste',source:'paste',kind:'text',reason:reasonOf(e)});}};
  for(const [id,fn]of [['select-all',()=>true],['select-none',()=>false],['select-invert',c=>!c.selected]])$(id).onclick=()=>{book.chapters.forEach(c=>{c.selected=fn(c);});invalidate();invalidatePreview();renderChapters();__track('chapter_selected',{step:'chapters',origin:id,chapters:selected().length});};
  $('chapters-next').onclick=()=>{__track('chapters_confirmed');__track('chapter_selected',{step:'chapters',origin:'confirm',chapters:selected().length});go(3);};$('audio-next').onclick=()=>go(4);
  $('other-chapters').onclick=()=>go(2);$('new-book').onclick=()=>{++importEpoch;invalidate();invalidatePreview();if(coverUrl)URL.revokeObjectURL(coverUrl);coverUrl=null;book=null;go(1);};
  async function saveReview(){try{const items=effective();if(!items.length)throw Error('Select readable chapters first.');const blob=await B.exportReview(book,items);download(blob,fileStem()+'.abm');}catch(e){setStatus(e.message);}}
  function download(blob,name){const a=document.createElement('a'),u=URL.createObjectURL(blob);a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);}
  $('export-review').onclick=saveReview;$('result-review').onclick=saveReview;
  $('voice-preview').src=AudiobookModes.sample(mode(),$('export-voice').value);
  $('play-voice').onclick=async()=>{
    const a=$('voice-preview');
    if(!a.paused){a.pause();return;}
    $('book-preview').pause();
    if(cloudOn()){
      const id=cloudVoiceId(),note=$('cloud-voice-status');
      if(!id){if(note)note.textContent='Choose a cloud voice first.';return;}
      $('play-voice').disabled=true;if(note)note.textContent='Making a cloud voice sample…';
      try{
        const blob=await window.AudiobookCloud.sample('This is how this voice will read your book.',id,window.AudiobookCloud?.rate(speed())||0);
        const url=URL.createObjectURL(blob);
        if(a.dataset.cloudUrl)URL.revokeObjectURL(a.dataset.cloudUrl);
        a.dataset.cloudUrl=url;a.src=url;a.playbackRate=1;
        if(note)note.textContent='Cloud sample ready. One sentence was sent to make it.';
        await a.play();
      }catch(error){if(note)note.textContent=window.AudiobookCloudSpeech?.messageFor?.(error)||'The cloud voice did not answer. Try again, or use a local voice.';}
      finally{$('play-voice').disabled=false;}
      return;
    }
    try{a.dataset.cloudUrl&&(URL.revokeObjectURL(a.dataset.cloudUrl),delete a.dataset.cloudUrl,a.src=AudiobookModes.sample(mode(),$('export-voice').value));a.playbackRate=speed();await a.play();}catch(e){$('preview-status').textContent='Voice sample could not play. Try again.';}
  };
  addEventListener('cloud-voice-change',()=>{invalidate();invalidatePreview();$('voice-preview').pause();$('export-status').textContent='';delete $('voice-preview').dataset.cloudUrl;if(book)renderChapters();voiceEvent('cloud-voice');});
  for(const id of ['dialogue-voices','export-voice','export-speed','read-parentheses','read-brackets','output-format','podcast-base'])$(id).addEventListener('change',()=>{
    invalidate();invalidatePreview();$('voice-preview').pause();$('voice-preview').src=AudiobookModes.sample(mode(),$('export-voice').value);$('podcast-options').hidden=$('output-format').value!=='podcast';if(book)renderChapters();
    if(id==='export-voice'||id==='export-speed'||id==='dialogue-voices')voiceEvent(id);
  });
  function validatePodcast(){if($('output-format').value==='podcast')AudiobookOutput.podcastBase($('podcast-base').value);}
  function setBusy(value){busy=value;document.querySelectorAll('#workbench button,#workbench input,#workbench select,#workbench textarea,#workbench summary').forEach(el=>{if(el.tagName==='SUMMARY')return;el.disabled=value;});if(!value){document.querySelectorAll('.work-steps [data-go]').forEach(el=>el.disabled=Number(el.dataset.go)>1&&!book||Number(el.dataset.go)>2&&!selected().length||Number(el.dataset.go)===5&&!lastOutput);$('chapters-next').disabled=!selected().length;const m=$('output-format').querySelector('[value=m4b]');m.disabled=!m.dataset.supported;}}
  async function synthesize(items,onMessage,cancelId){
    worker??=new Worker('/narration-worker.js?v=20261211a');
    return new Promise((resolve,reject)=>{
      $(cancelId).onclick=()=>{worker?.terminate();worker=undefined;reject(new DOMException('Canceled','AbortError'));};
      worker.onmessage=({data})=>{onMessage(data);if(data.error)reject(Error(data.error));if(data.zip)resolve(data.zip);};worker.onerror=()=>reject(Error('Local audio worker could not run.'));
      worker.postMessage({engine:engine(),multiVoice:cloudOn()?false:$('dialogue-voices').checked,chapters:items.map(({title,text})=>({title,text})),voice:cloudOn()?'':$('export-voice').value,cloudVoice:cloudOn()?cloudVoiceId():void 0,speed:speed()});
    });
  }
  $('preview-book').onclick=async()=>{
    if(busy)return;let items;
    try{items=effective();if(!items.length)throw Error('Select a chapter with readable text.');}catch(e){$('preview-status').textContent=e.message;return;}
    invalidatePreview();let excerpt=items[0].text.slice(0,320);if(excerpt.length<items[0].text.length)excerpt=excerpt.replace(/\s+\S*$/,'');
    $('preview-excerpt').textContent=excerpt;$('preview-excerpt').hidden=false;$('voice-preview').pause();setBusy(true);$('cancel-preview').disabled=false;$('cancel-preview').hidden=false;
    AudiobookGeneration.start({engine:engine(),cancel:()=>$('cancel-preview').click(),inline:true});
    try{const blob=await synthesize([{title:'Reading preview',text:excerpt}],data=>{AudiobookGeneration.message(data);if(data.status)$('preview-status').textContent=data.status;},'cancel-preview');const zip=await JSZip.loadAsync(blob);const audio=await zip.file('001.mp3').async('blob');previewUrl=URL.createObjectURL(new Blob([audio],{type:'audio/mpeg'}));$('book-preview').src=previewUrl;$('book-preview').hidden=false;$('preview-status').textContent=cloudOn()?'Your text, read by the selected cloud voice at the selected speed.':$('dialogue-voices').checked?'Your text, with experimental dialogue voices and the selected speed.':'Your text, with the selected narrator and speed.';AudiobookGeneration.end('canceled','Reading preview ready.');}
    catch(e){if(e.name!=='AbortError')$('preview-book').textContent='Retry reading preview';worker?.terminate();worker=undefined;$('preview-status').textContent=e.name==='AbortError'?'Preview canceled.':e.message;AudiobookGeneration.end('canceled','Reading preview stopped.');}
    finally{$('cancel-preview').hidden=true;setBusy(false);}
  };
  $('generate').onclick=async()=>{
    if(busy)return;let items;try{items=effective();validatePodcast();if(!items.length)throw Error('Select readable text first.');}catch(e){setStatus(e.message);__track('tool_blocked',{step:'generate',reason:reasonOf(e)});return;}
    invalidate();invalidatePreview();$('voice-preview').pause();setBusy(true);$('export-status').textContent='Preparing '+engineLabel()+' narration…';__track('generation_started',{step:'generate',chapters:items.length,path:engine(),format:formatOf(),speed:speed()});$('generate').hidden=true;$('cancel').hidden=false;$('cancel').disabled=false;const job=++run;
    let canceled=false;const stop=()=>{canceled=true;worker?.terminate();worker=undefined;run++;};
    AudiobookGeneration.start({engine:engine(),cancel:()=>$('cancel').click(),inline:true,download:()=>$('export-link').click()});
    try{
      const blob=await synthesize(items,data=>{AudiobookGeneration.message(data);if(data.status)$('export-status').textContent=data.status;},'cancel');
      $('cancel').onclick=stop;
      const zip=await JSZip.loadAsync(blob);const tracks=JSON.parse(await zip.file('chapters.json').async('string'));
      const result=await AudiobookOutput.packageAudio({zip,tracks,book,format:$('output-format').value,base:$('podcast-base').value,canceled:()=>canceled||job!==run,onProgress:s=>{$('export-status').textContent=s;AudiobookGeneration.message({status:s,progress:{phase:'packaging'}});}});
      if(canceled||job!==run)throw new DOMException('Canceled','AbortError');
      lastOutput=result;lastTracks=tracks;outputUrl=URL.createObjectURL(result.blob);$('export-link').href=outputUrl;$('export-link').download='audiobook.'+result.extension;const downloadLabel=document.createElement('span');downloadLabel.setAttribute('data-clarity-unmask','true');downloadLabel.textContent='Download audiobook ('+result.label+')';$('export-link').replaceChildren(downloadLabel);$('export-link').hidden=false;
      if(result.preview){resultAudioUrl=URL.createObjectURL(result.preview);$('result-player').src=resultAudioUrl;$('result-player').hidden=false;$('result-player-label').textContent=['zip','podcast'].includes($('output-format').value)?'Listen to the first selected chapter. The ZIP contains all selected chapters.':'Listen to your audiobook.';$('result-player-label').hidden=false;}
      summary($('result-summary'),Math.floor(result.duration/60)+' min '+Math.round(result.duration%60)+' sec');
      $('export-status').textContent='Audiobook ready.';__track('generation_succeeded');__track('generation_completed',{step:'generate',chapters:tracks.length,duration:durationBucket(result.duration),path:engine(),format:formatOf(),files:fileCountOf()});AudiobookGeneration.end('complete','Audiobook ready. Save the download before closing this page.');setBusy(false);go(5);setTimeout(supportPrompt,700);
    }catch(e){if(e.name!=='AbortError')$('generate').textContent='Retry generation';__track(e.name==='AbortError'?'generation_canceled':'generation_failed',{step:'generate',reason:reasonOf(e),path:engine(),format:formatOf()});worker?.terminate();worker=undefined;AudiobookGeneration.end(e.name==='AbortError'?'canceled':'failed',e.name==='AbortError'?'Conversion canceled. Completed sections can be reused.':'Conversion failed. Completed sections can be reused.');$('export-status').textContent=e.name==='AbortError'?'Generation canceled. You can retry.':'Generation failed: '+e.message;}
    finally{$('cancel').hidden=true;$('generate').hidden=false;setBusy(false);}
  };
  window.addEventListener('pagehide',()=>{worker?.terminate();worker=undefined;});
  // Keep recovery details available without placing them in the main work surface.
  const storage=document.querySelector('.generation-saved');if(storage)$('storage-container').append(storage);
  AudiobookOutput.supportedM4b().then(supported=>{m4bSupported=supported;const el=$('output-format').querySelector('[value=m4b]');el.disabled=!supported;el.dataset.supported=supported?'yes':'';el.textContent=supported?'M4B with chapters and cover':'M4B — unavailable in this browser';$('m4b-support').textContent=supported?'M4B embeds chapter names and an available cover. An extra local AAC encoder loads only if needed.':'M4B packaging is unavailable in this browser. MP3 downloads work without it.';});
  $('export-link').addEventListener('click',event=>{
    if(!lastOutput){event.preventDefault();__track('tool_blocked',{step:'export',reason:'no_result'});return;}
    event.preventDefault();
    const share={step:'export',format:formatOf(),files:fileCountOf()};
    __track('export_started',share);
    try{const link=document.createElement('a');link.href=$('export-link').href;link.download=fileStem()+'.'+lastOutput.extension;link.click();__track('export_completed',share);}
    catch(e){__track('export_failed',{...share,reason:reasonOf(e)});}
  });
  // Voluntary support prompt: shown once per page life, after a successful generation only.
  let supportShown=false;
  function supportPrompt(){
    if(supportShown)return;supportShown=true;
    const previous=document.activeElement;
    const wrap=document.createElement('div');wrap.className='support-prompt';wrap.id='support-prompt';
    wrap.setAttribute('role','dialog');wrap.setAttribute('aria-modal','true');wrap.setAttribute('aria-labelledby','support-prompt-title');
    wrap.innerHTML='<div class="support-prompt-box" tabindex="-1">'+
      '<button type="button" class="support-prompt-close" data-support-close aria-label="Close">&times;</button>'+
      '<p class="eyebrow">One small ask</p>'+
      '<h2 id="support-prompt-title">Your audiobook is ready</h2>'+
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
  window.AudiobookWorkbench={getBook:()=>book,getStep:()=>step};
})();

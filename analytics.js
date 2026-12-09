/* Optional analytics: fixed events, revocable SDK lifetimes, no book data. */
(() => {
  'use strict';
  const settings=document.querySelector('[data-analytics-config]');if(!settings)return;
  let config;try{config=JSON.parse(settings.dataset.analyticsConfig);}catch{return;}
  const providers=config.providers||{},button=settings.querySelector('[data-consent="analytics"]'),decline=settings.querySelector('[data-consent="decline"]'),isBanner=settings.classList.contains('consent-bar');
  const key='audiobook-analytics-consent',route=location.origin+location.pathname;
  const actions=new Set(['import_succeeded','import_failed','text_paste_succeeded','text_paste_failed','chapters_confirmed','voice_preview_played','text_preview_played','generation_started','generation_succeeded','generation_failed','generation_canceled','download_clicked','sample_download_clicked',"pp_v1_view","pp_v1_entry_done","pp_v1_entry_footer","pp_v1_voice_seen","pp_v1_voice_open","pp_v1_voice_p1","pp_v1_voice_p2","pp_v1_voice_p3","pp_v1_voice_none","pp_v1_cast_seen","pp_v1_cast_open","pp_v1_cast_p1","pp_v1_cast_p2","pp_v1_cast_p3","pp_v1_cast_none","pp_v1_bundle_seen","pp_v1_bundle_open","pp_v1_bundle_p1","pp_v1_bundle_p2","pp_v1_bundle_p3","pp_v1_bundle_none","pp_v1_cloud_seen","pp_v1_cloud_open","pp_v1_cloud_p1","pp_v1_cloud_p2","pp_v1_cloud_p3","pp_v1_cloud_none","pp_v1_text_seen","pp_v1_text_open","pp_v1_text_p1","pp_v1_text_p2","pp_v1_text_p3","pp_v1_text_none","pp_v1_translate_seen","pp_v1_translate_open","pp_v1_translate_p1","pp_v1_translate_p2","pp_v1_translate_p3","pp_v1_translate_none"]);
  const safe=fn=>{try{return fn();}catch{}};
  const read=()=>safe(()=>localStorage.getItem(key))==='yes';
  let allowed=false,pageviewSent=false,frame=null,frameReady=false,frameEvents=[],frameUseEvents=[],frameNonce='';
  let clarityStarted=false,clarityReady=false,clarityEpoch=0,clarityPending=null,clarityPromise=null;
  function plausible(name,props){
    if(!allowed||!providers.plausible)return;
    const event={name,domain:providers.plausible.domain,url:route};
    if(name==='use'&&props)event.props={tool:props.tool,action:props.action,outcome:props.outcome,reason:props.reason};
    safe(()=>{const r=new URL(document.referrer);if(r.origin!==location.origin&&['http:','https:'].includes(r.protocol))event.referrer=r.origin;});
    safe(()=>fetch(providers.plausible.apiEndpoint||'https://plausible.io/api/event',{method:'POST',mode:'no-cors',credentials:'omit',referrerPolicy:'no-referrer',keepalive:true,headers:{'Content-Type':'text/plain'},body:JSON.stringify(event)}).catch(()=>{}));
  }
  function mountFrame(){
    if(frame||(!providers.ga4&&!providers.ahrefs))return;
    const node=document.createElement('iframe');frame=node;frameReady=false;
    frameNonce=crypto.randomUUID();const nonce=frameNonce;
    node.hidden=true;node.title='Optional analytics';node.tabIndex=-1;
    node.setAttribute('aria-hidden','true');node.setAttribute('sandbox','allow-scripts allow-same-origin');
    node.referrerPolicy='no-referrer';node.src='/analytics-frame.html?v=310b094386d9';
    node.addEventListener('load',()=>{
      if(!allowed||frame!==node)return;
      node.contentWindow.postMessage({type:'audiobook-analytics-init',nonce,route,providers:{ga4:providers.ga4,ahrefs:providers.ahrefs}},location.origin);
      frameReady=true;for(const name of frameEvents.splice(0))frameEvent(name);for(const props of frameUseEvents.splice(0))frameEvent('use',props);
    });
    document.body.append(node);
  }
  function frameEvent(name,props){
    if(!allowed||!frame)return;
    if(!frameReady){if(name==='use'&&props)frameUseEvents.push({tool:props.tool,action:props.action,outcome:props.outcome,reason:props.reason});else frameEvents.push(name);return;}
    const message={type:'audiobook-analytics-event',nonce:frameNonce,name};
    if(name==='use'&&props)message.props={tool:props.tool,action:props.action,outcome:props.outcome,reason:props.reason};
    safe(()=>frame.contentWindow.postMessage(message,location.origin));
  }
  function unmountFrame(){
    const old=frame;frame=null;frameReady=false;frameEvents=[];frameUseEvents=[];
    safe(()=>old?.contentWindow.AudiobookFrameControl?.stop());safe(()=>old?.remove());
  }
  function claritySafeUrl(){
    if(location.search||location.hash)return false;
    if(document.referrer){try{const r=new URL(document.referrer);if(r.search||r.hash)return false;}catch{return false;}}
    return true;
  }
  function stopClarity(){
    ++clarityEpoch;clarityPending?.abort();clarityPending=null;
    if(clarityReady){safe(()=>window.clarity('consentv2',{ad_Storage:'denied',analytics_Storage:'denied'}));safe(()=>window.clarity('consent',false));safe(()=>window.clarity('stop'));}
    clarityStarted=false;
  }
  async function loadClarity(){
    if(clarityReady)return;
    if(clarityPromise)return clarityPromise;
    const runtime=providers.clarity?.runtime;if(!runtime)throw Error('Missing approved Clarity runtime');
    const epoch=clarityEpoch,controller=new AbortController();clarityPending=controller;
    clarityPromise=(async()=>{
      const r=await fetch(runtime.sdkUrl,{mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
      if(!r.ok)throw Error('Optional recording script unavailable');
      const text=await r.text(),digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
      const hash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
      if(hash!==runtime.sha256)throw Error('Optional recording script changed');
      if(!allowed||epoch!==clarityEpoch||!claritySafeUrl())return;
      window.clarity=window.clarity||function(){(window.clarity.q=window.clarity.q||[]).push(arguments);};
      await new Promise((resolve,reject)=>{
        const src=URL.createObjectURL(new Blob([text],{type:'text/javascript'})),node=document.createElement('script');node.src=src;
        node.onload=()=>{URL.revokeObjectURL(src);node.remove();clarityReady=true;resolve();};
        node.onerror=()=>{URL.revokeObjectURL(src);node.remove();reject(Error('Optional recording script blocked'));};
        document.head.append(node);
      });
    })().finally(()=>{clarityPending=null;clarityPromise=null;});
    return clarityPromise;
  }
  async function startClarity(){
    if(!providers.clarity||clarityStarted||!allowed||!claritySafeUrl())return;
    const epoch=clarityEpoch;
    try{
      await loadClarity();if(!allowed||epoch!==clarityEpoch||!claritySafeUrl()||clarityStarted)return;
      if(!clarityReady){void startClarity();return;}
      const runtime=providers.clarity.runtime;
      window.clarity('start',{projectId:providers.clarity.projectId,upload:runtime.uploadUrl,track:true,content:true,cookies:[],lean:false,delay:1000,mask:config.clarityMask||[]});
      window.clarity('consentv2',{ad_Storage:'denied',analytics_Storage:'granted'});clarityStarted=true;
    }catch(error){if(error.name==='AbortError'&&allowed&&epoch===clarityEpoch)void startClarity();}
  }
  function setBar(open){
    if(!isBanner)return;
    settings.hidden=!open;
    document.body.classList.toggle('consent-open',open);
  }
  function update(value){
    allowed=value;
    if(button){button.textContent=allowed?'Turn off analytics':'Allow analytics';button.setAttribute('aria-pressed',String(allowed));}
    if(!allowed){unmountFrame();stopClarity();return;}
    if(!pageviewSent){plausible('pageview');pageviewSent=true;}
    safe(mountFrame);void startClarity();
  }
  window.trackAudiobookEvent=(name,props)=>{
    if(!allowed||(!actions.has(name)&&name!=='use'))return;
    const payload=name==='use'?toolUsePayload(props):null;
    if(name==='use'&&!payload)return;
    safe(()=>plausible(name,payload));safe(()=>frameEvent(name,payload));
    if(clarityStarted)safe(()=>window.clarity('event',name));
  };
  // Coarse, content-free tool-use signal. Only the four fields below are sent.
  const toolUseTools=new Map([['workbench','workbench'],['homepage','homepage_tool'],['home','homepage_tool'],['convert','workbench'],['converter','workbench'],['audiobook','workbench'],['upload','workbench']]);
  const toolUseActions=new Set(['start','upload','generate']),toolUseOutcomes=new Set(['success','failure']),toolUseSeen=new Set();
  const toolUseReasons=new Map([
    ['file_type','unsupported_format'],['format','unsupported_format'],['unsupported','unsupported_format'],['unsupported_format','unsupported_format'],
    ['file_size','file_too_large'],['size','file_too_large'],['too_large','file_too_large'],
    ['read','parse_failed'],['read_failed','parse_failed'],['parse','parse_failed'],['parse_failed','parse_failed'],
    ['empty','empty_text'],['empty_text','empty_text'],['no_text','empty_text'],
    ['chapters','no_chapters'],['no_chapters','no_chapters'],
    ['worker','generation_failed'],['generation','generation_failed'],['generation_failed','generation_failed'],['audio','generation_failed'],
    ['network','network_failed'],['network_failed','network_failed'],['fetch','network_failed'],
    ['canceled','canceled'],['cancelled','canceled'],['preview','preview_failed'],['preview_failed','preview_failed'],['unknown','unknown']
  ]);
  function toolUseTool(value){
    const key=String(value||'').toLowerCase().replace(/[^a-z0-9_-]/g,'').slice(0,40);
    return toolUseTools.get(key)||'homepage_tool';
  }
  function toolUseReason(value){
    const raw=String(value||'').toLowerCase().trim();
    if(!raw)return 'unknown';
    const mapped=toolUseReasons.get(raw);if(mapped)return mapped;
    if(/size|large|big|50\s*mb/.test(raw))return 'file_too_large';
    if(/format|type|extension|unsupported|legacy|epub|pdf|docx|markdown|archive/.test(raw))return 'unsupported_format';
    if(/empty|no (readable )?text|no content|nothing to read/.test(raw))return 'empty_text';
    if(/chapter|section/.test(raw))return 'no_chapters';
    if(/worker|audio|generate|generation|model/.test(raw))return 'generation_failed';
    if(/network|fetch|unavailable|offline/.test(raw))return 'network_failed';
    if(/cancel/.test(raw))return 'canceled';
    if(/preview/.test(raw))return 'preview_failed';
    if(/read|parse|corrupt|invalid|decode/.test(raw))return 'parse_failed';
    return 'unknown';
  }
  function toolUsePayload(input){
    if(!input||typeof input!=='object')return null;
    const action=String(input.action||'').toLowerCase();
    if(!toolUseActions.has(action))return null;
    let outcome=String(input.outcome||'').toLowerCase();
    if(outcome==='failed'||outcome==='error')outcome='failure';
    if(outcome==='ok'||outcome==='done')outcome='success';
    if(!toolUseOutcomes.has(outcome))outcome=input.reason?'failure':'success';
    return {tool:toolUseTool(input.tool),action,outcome,reason:outcome==='failure'?toolUseReason(input.reason):'none'};
  }
  function trackToolUse(input){
    if(!allowed)return false;
    const payload=toolUsePayload(input);if(!payload)return false;
    const key='audiobook-tool-use:'+payload.tool;let stored=false;
    const store=safe(()=>window.sessionStorage);
    if(store){
      if(safe(()=>store.getItem(key))==='yes')return false;
      stored=safe(()=>{store.setItem(key,'yes');return true;})===true;
    }
    if(!stored){
      if(toolUseSeen.has(payload.tool))return false;
      toolUseSeen.add(payload.tool);
    }
    safe(()=>window.trackAudiobookEvent('use',payload));
    return true;
  }
  window.trackToolUse=trackToolUse;
  button?.addEventListener('click',()=>{safe(()=>localStorage.setItem(key,allowed?'no':'yes'));update(!allowed);setBar(false);});
  decline?.addEventListener('click',()=>{safe(()=>localStorage.setItem(key,'no'));update(false);setBar(false);});
  for(const opener of document.querySelectorAll('[data-consent-open]'))opener.addEventListener('click',event=>{event.preventDefault();setBar(true);safe(()=>button?.focus());});
  window.addEventListener('storage',event=>{if(event.key===key||event.key===null)update(read());});
  // Stop before the SDK history observer can schedule its own ungated restart.
  // Restart only after this stack completes, through our current consent epoch.
  const resumeClarity=()=>queueMicrotask(()=>{if(allowed&&claritySafeUrl())void startClarity();});
  for(const name of ['hashchange','popstate'])window.addEventListener(name,()=>{stopClarity();resumeClarity();},true);
  for(const name of ['pushState','replaceState']){const original=history[name];history[name]=function(...args){if(args[2]!=null){const next=safe(()=>new URL(args[2],location.href));if(next&&next.href!==location.href){stopClarity();try{return original.apply(this,args);}finally{resumeClarity();}}}return original.apply(this,args);};}
  document.addEventListener('click',event=>{
    const target=event.target instanceof Element?event.target:null;if(!target)return;
    if(target.closest('a#export-link'))safe(()=>window.trackAudiobookEvent('download_clicked'));
    if(target.closest('a[href="/samples/epub-audiobook.zip"]'))safe(()=>window.trackAudiobookEvent('sample_download_clicked'));
  },true);
  document.addEventListener('play',event=>{const id=event.target instanceof HTMLElement?event.target.id:'';if(id==='voice-preview')safe(()=>window.trackAudiobookEvent('voice_preview_played'));if(id==='book-preview')safe(()=>window.trackAudiobookEvent('text_preview_played'));},true);
  window.AudiobookAnalytics={state:()=>({allowed,frameMounted:!!frame,frameReady,clarityStarted,clarityReady,clarityPending:!!clarityPromise})};
  update(read());
  if(isBanner&&safe(()=>localStorage.getItem(key))===null)setBar(true);
})();

// Fixed, optional pricing-preview entry events; never interrupt a conversion.
document.addEventListener('click', event => {
  const link = event.target.closest?.('[data-pricing-entry]');
  if (!link) return;
  const name = link.dataset.pricingEntry === 'done' ? 'pp_v1_entry_done' : link.dataset.pricingEntry === 'footer' ? 'pp_v1_entry_footer' : '';
  if (name) { try { window.trackAudiobookEvent?.(name); } catch {} }
});

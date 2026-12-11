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
  let allowed=false,pageviewSent=false,frame=null,frameReady=false,frameEvents=[],frameNonce='';
  let clarityStarted=false,clarityReady=false,clarityEpoch=0,clarityPending=null,clarityPromise=null;
  function plausible(name){
    if(!allowed||!providers.plausible)return;
    const event={name,domain:providers.plausible.domain,url:route};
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
      frameReady=true;for(const name of frameEvents.splice(0))frameEvent(name);
    });
    document.body.append(node);
  }
  function frameEvent(name){
    if(!allowed||!frame)return;
    if(!frameReady){frameEvents.push(name);return;}
    safe(()=>frame.contentWindow.postMessage({type:'audiobook-analytics-event',nonce:frameNonce,name},location.origin));
  }
  function unmountFrame(){
    const old=frame;frame=null;frameReady=false;frameEvents=[];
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
  window.trackAudiobookEvent=name=>{
    if(!allowed||!actions.has(name))return;
    safe(()=>plausible(name));safe(()=>frameEvent(name));
    if(clarityStarted)safe(()=>window.clarity('event',name));
  };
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

/* The site's own event record: one send helper, named helpers for the plan's key events.
   The measurement ids stay in lib/site-config.json analyticsTags (loaded by analytics-tags.js);
   no vendor id, visit id or attempt id is written here, and only name, path and props leave
   the page. Nothing fires on load: a call site invokes a helper when the action happens.
   The Worker owns ids, time, rate limits and storage behind POST /api/_site/events. */
(() => {
  'use strict';
  const ENDPOINT = '/api/_site/events';
  const NAME = /^[a-z][a-z0-9_]{1,39}$/;
  // Only the Worker writes these four; its event route refuses them from a browser.
  const WORKER_ONLY = new Set(['purchase', 'refund', 'checkout_started', 'checkout_completed']);
  const safe = fn => { try { return fn(); } catch { return undefined; } };

  function cleanProps(props) {
    if (!props || typeof props !== 'object') return {};
    const clean = {};
    let kept = 0;
    for (const key of Object.keys(props)) {
      if (kept >= 12) break;
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(key)) continue;
      const value = props[key];
      if (value == null) continue;
      if (typeof value === 'number') { if (!Number.isFinite(value)) continue; clean[key] = value; }
      else if (typeof value === 'boolean') clean[key] = value;
      else if (typeof value === 'string') clean[key] = value.slice(0, 200);
      else continue;
      kept += 1;
    }
    return clean;
  }

  function send(name, path, props) {
    if (typeof name !== 'string' || !NAME.test(name) || WORKER_ONLY.has(name)) return false;
    const page = typeof path === 'string' && path ? path.slice(0, 512) : location.pathname;
    const body = JSON.stringify({ name, path: page, props: cleanProps(props) });
    // sendBeacon outlives the pagehide a visit's last event is reported on; the Blob keeps JSON.
    if (safe(() => navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }))) === true) return true;
    safe(() => {
      const request = fetch(ENDPOINT, {
        method: 'POST', credentials: 'omit', cache: 'no-store', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body,
      });
      // A keepalive fetch whose response is never read keeps the page from going idle.
      request.then(response => safe(() => response.body?.cancel())).catch(() => {});
    });
    return true;
  }

  const helper = name => (props, path) => send(name, path, props);

  window.ShipsiteEvents = {
    send,
    track: (name, props, path) => send(name, path, props),
    tags: () => safe(() => window.ShipsiteAnalyticsTags) || null,
    page_view: helper('page_view'),
    task_start: helper('task_start'),
    task_complete: helper('task_complete'),
    task_error: helper('task_error'),
    export: helper('export'),
    tool_job: helper('tool_job'),
    paywall_shown: helper('paywall_shown'),
    cta_click: helper('cta_click'),
    first_paid_use: helper('first_paid_use'),
  };
})();

/* Optional analytics: fixed events, revocable SDK lifetimes, no book data. */
(() => {
  'use strict';
  const settings=document.querySelector('[data-analytics-config]');if(!settings)return;
  let config;try{config=JSON.parse(settings.dataset.analyticsConfig);}catch{return;}
  const providers=config.providers||{},button=settings.querySelector('[data-consent="analytics"]'),decline=settings.querySelector('[data-consent="decline"]'),isBanner=settings.classList.contains('consent-bar');
  const key='audiobook-analytics-consent',route=location.origin+location.pathname;
  const actions=new Set(['tool_view','source_added','chapter_selected','voice_selected','generation_completed','export_started','export_completed','export_failed','tool_blocked','import_succeeded','import_failed','text_paste_succeeded','text_paste_failed','chapters_confirmed','voice_preview_played','text_preview_played','generation_started','generation_succeeded','generation_failed','generation_canceled','download_clicked','sample_download_clicked','paywall_shown','cta_click','task_start','task_complete','task_error','first_paid_use',"pp_v1_view","pp_v1_entry_done","pp_v1_entry_footer","pp_v1_voice_seen","pp_v1_voice_open","pp_v1_voice_p1","pp_v1_voice_p2","pp_v1_voice_p3","pp_v1_voice_none","pp_v1_cast_seen","pp_v1_cast_open","pp_v1_cast_p1","pp_v1_cast_p2","pp_v1_cast_p3","pp_v1_cast_none","pp_v1_bundle_seen","pp_v1_bundle_open","pp_v1_bundle_p1","pp_v1_bundle_p2","pp_v1_bundle_p3","pp_v1_bundle_none","pp_v1_cloud_seen","pp_v1_cloud_open","pp_v1_cloud_p1","pp_v1_cloud_p2","pp_v1_cloud_p3","pp_v1_cloud_none","pp_v1_text_seen","pp_v1_text_open","pp_v1_text_p1","pp_v1_text_p2","pp_v1_text_p3","pp_v1_text_none","pp_v1_translate_seen","pp_v1_translate_open","pp_v1_translate_p1","pp_v1_translate_p2","pp_v1_translate_p3","pp_v1_translate_none"]);
  const safe=fn=>{try{return fn();}catch{}};
  const read=()=>safe(()=>localStorage.getItem(key))==='yes';
  // Funnel steps carry only fixed, allow-listed props: never book text, titles or file names.
  const surface=(()=>{const path=safe(()=>location.pathname.replace(/\/+$/,''))||'/';return !path||path==='/'?'home':path.slice(1).replace(/[^a-z0-9-]+/gi,'-').toLowerCase().slice(0,48)||'home';})();
  const propKeys=new Set(['step','origin','source','kind','format','files','chapters','index','voice','speed','path','duration','reason','result','moment','offer_id','variant','duration_ms','voices','error_name','error_detail','stage']);
  const cleanValue=value=>{
    if(typeof value==='number')return Number.isFinite(value)?Math.round(value*100)/100:undefined;
    if(typeof value==='boolean')return value;
    if(typeof value!=='string')return undefined;
    return value.toLowerCase().replace(/[^a-z0-9._:-]+/g,'-').replace(/^[-._:]+|[-._:]+$/g,'').slice(0,48)||undefined;
  };
  function cleanProps(extra){
    const props={surface};
    if(!extra||typeof extra!=='object')return props;
    for(const [key,value] of Object.entries(extra)){if(!propKeys.has(key))continue;const cleaned=cleanValue(value);if(cleaned!==undefined)props[key]=cleaned;}
    return props;
  }
  let allowed=false,pageviewSent=false,frame=null,frameReady=false,frameEvents=[],frameNonce='',queued=[];
  let clarityStarted=false,clarityReady=false,clarityEpoch=0,clarityPending=null,clarityPromise=null;
  function plausible(name,props){
    if(!allowed||!providers.plausible)return;
    const event={name,domain:providers.plausible.domain,url:route};
    if(props&&typeof props==='object')event.props=props;
    safe(()=>{const r=new URL(document.referrer);if(r.origin!==location.origin&&['http:','https:'].includes(r.protocol))event.referrer=r.origin;});
    safe(()=>fetch(providers.plausible.apiEndpoint||'https://plausible.io/api/event',{method:'POST',mode:'no-cors',credentials:'omit',referrerPolicy:'no-referrer',keepalive:true,headers:{'Content-Type':'text/plain'},body:JSON.stringify(event)}).catch(()=>{}));
  }
  function mountFrame(){
    if(frame||(!providers.ga4&&!providers.ahrefs))return;
    const node=document.createElement('iframe');frame=node;frameReady=false;
    frameNonce=crypto.randomUUID();const nonce=frameNonce;
    node.hidden=true;node.title='Optional analytics';node.tabIndex=-1;
    node.setAttribute('aria-hidden','true');node.setAttribute('sandbox','allow-scripts allow-same-origin');
    node.referrerPolicy='no-referrer';node.src='/analytics-frame.html?v=20261223a';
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
    if(!allowed){unmountFrame();stopClarity();queued=[];return;}
    if(!pageviewSent){plausible('pageview');pageviewSent=true;}
    safe(mountFrame);void startClarity();
    for(const [name,props] of queued.splice(0))deliver(name,props);
  }
  function deliver(name,props){
    safe(()=>plausible(name,props));safe(()=>frameEvent(name));
    if(clarityStarted)safe(()=>window.clarity('event',name));
  }
  // One shared emitter for every funnel step. It never throws and never blocks the tool.
  window.trackAudiobookEvent=(name,extra)=>{
    if(typeof name!=='string'||!actions.has(name))return;
    const props=safe(()=>cleanProps(extra))||{surface};
    if(allowed){deliver(name,props);return;}
    if(queued.length<25)queued.push([name,props]);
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

/* The site's own event record: one send helper and one helper per key event.
 *
 * Every call POSTs {name, path, props} to the site's Worker at
 * /api/_site/events, which stores the row in the D1 table shipsite_events. The
 * tracker ids stay in lib/site-config.json (analyticsTags) and analytics-tags.js
 * loads the tags from there, so no id is hardcoded in a page. Nothing here runs
 * on script load: a call site invokes a helper at the moment the action happens,
 * once per occurrence. checkout, purchase, refund, checkout_started and
 * checkout_completed are the Worker's own rows (the route refuses them from a
 * browser with a 400), so they have no helper here. The site measures in the
 * "aggregate" mode: no sid is sent and nothing is kept in the browser.
 */
(() => {
  'use strict';
  const ENDPOINT = '/api/_site/events';
  const NAME_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
  const KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
  const MAX_PROPS = 12;

  const currentPath = () => {
    try { return String(location.pathname || '/').slice(0, 128) || '/'; } catch { return '/'; }
  };

  // Short, plain values only: never what the visitor typed, uploaded or paid.
  function cleanProps(props) {
    const clean = {};
    if (!props || typeof props !== 'object') return clean;
    let kept = 0;
    for (const [key, value] of Object.entries(props)) {
      if (kept >= MAX_PROPS) break;
      if (!KEY_PATTERN.test(key)) continue;
      if (typeof value === 'boolean') { clean[key] = value; kept += 1; continue; }
      if (typeof value === 'number') {
        if (Number.isFinite(value)) { clean[key] = Math.round(value * 1000) / 1000; kept += 1; }
        continue;
      }
      if (typeof value !== 'string') continue;
      const text = value.toLowerCase().replace(/[^a-z0-9._:@+-]+/g, '-').replace(/^[-._:]+|[-._:]+$/g, '').slice(0, 64);
      if (text) { clean[key] = text; kept += 1; }
    }
    return clean;
  }

  // The one sender. It never throws and never blocks the tool: a failed send is
  // ignored and the page keeps working.
  function send(name, path, props) {
    const eventName = typeof name === 'string' ? name.trim() : '';
    if (!NAME_PATTERN.test(eventName)) return false;
    const body = JSON.stringify({
      name: eventName,
      path: typeof path === 'string' && path ? path.slice(0, 128) : currentPath(),
      props: cleanProps(props),
    });
    try {
      const blob = new Blob([body], { type: 'application/json' });
      if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(ENDPOINT, blob)) return true;
    } catch { /* fall through to fetch */ }
    try {
      // A keepalive fetch whose response is never read keeps the page from going
      // network-idle, so cancel the body and swallow every error.
      fetch(ENDPOINT, { method: 'POST', body, keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'application/json' } })
        .then(response => response.body?.cancel().catch(() => {}))
        .catch(() => {});
    } catch { /* measurement never blocks the page */ }
    return true;
  }

  // page_view carries {entrance: true} when it opens a visit, plus the other
  // host the visit came from and the page's utm_source when there is one.
  function pageView(props) {
    const extra = Object.assign({}, props);
    let referrerHost = '';
    try { if (document.referrer) referrerHost = new URL(document.referrer).hostname || ''; } catch { referrerHost = ''; }
    const external = !!referrerHost && referrerHost !== location.hostname;
    let reloaded = false;
    try { reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload'; } catch { reloaded = false; }
    if (extra.entrance === undefined) extra.entrance = !reloaded && (!referrerHost || external);
    if (external && extra.referrer === undefined) extra.referrer = referrerHost;
    let utmSource = '';
    try { utmSource = new URLSearchParams(location.search).get('utm_source') || ''; } catch { utmSource = ''; }
    if (utmSource && extra.utm_source === undefined) extra.utm_source = utmSource;
    return send('page_view', currentPath(), extra);
  }

  const taskStart = props => send('task_start', currentPath(), props);
  const taskComplete = props => send('task_complete', currentPath(), props);
  const taskError = props => send('task_error', currentPath(), props);
  const exportResult = props => send('export', currentPath(), props);
  const toolJob = props => send('tool_job', currentPath(), props);
  const firstPaidUse = props => send('first_paid_use', currentPath(), props);
  const paywallShown = props => send('paywall_shown', currentPath(), props);
  const ctaClick = props => send('cta_click', currentPath(), props);

  window.shipsiteEvents = {
    send,
    page_view: pageView,
    task_start: taskStart,
    task_complete: taskComplete,
    task_error: taskError,
    export: exportResult,
    tool_job: toolJob,
    first_paid_use: firstPaidUse,
    paywall_shown: paywallShown,
    cta_click: ctaClick,
  };

  // The site's own record is written for every funnel step, on every page, with
  // or without a consent widget: a row carries a fixed name, the page path and
  // allow-listed props, never an id or book content. The vendor fan-out defined
  // by the consent block above stays exactly as it was and runs second, so a
  // blocked vendor call can never lose the site's own row. Before this wrapper
  // existed, a page whose consent config was missing (the home page) recorded
  // nothing at all, which is how the failure list went silent.
  const vendorTrack = typeof window.trackAudiobookEvent === 'function' ? window.trackAudiobookEvent : null;
  window.trackAudiobookEvent = (name, props) => {
    try { send(name, currentPath(), props); } catch { /* measurement never blocks the page */ }
    if (vendorTrack) { try { vendorTrack(name, props); } catch { /* measurement never blocks the page */ } }
  };

  // One page_view per page load, from this file rather than from an inline copy
  // in one page's markup: rewriting that markup is what silently stopped the
  // record for two days.
  try { pageView(); } catch { /* measurement never blocks the page */ }
})();


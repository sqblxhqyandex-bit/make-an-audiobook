/* Empty same-origin SDK context; never receives book content or identity. */
(() => {
  'use strict';
  const actions=new Set(['pageview','import_succeeded','import_failed','text_paste_succeeded','text_paste_failed','chapters_confirmed','voice_preview_played','text_preview_played','generation_started','generation_succeeded','generation_failed','generation_canceled','download_clicked','sample_download_clicked','paywall_shown','cta_click','task_start','task_complete','task_error','first_paid_use',"pp_v1_view","pp_v1_entry_done","pp_v1_entry_footer","pp_v1_voice_seen","pp_v1_voice_open","pp_v1_voice_p1","pp_v1_voice_p2","pp_v1_voice_p3","pp_v1_voice_none","pp_v1_cast_seen","pp_v1_cast_open","pp_v1_cast_p1","pp_v1_cast_p2","pp_v1_cast_p3","pp_v1_cast_none","pp_v1_bundle_seen","pp_v1_bundle_open","pp_v1_bundle_p1","pp_v1_bundle_p2","pp_v1_bundle_p3","pp_v1_bundle_none","pp_v1_cloud_seen","pp_v1_cloud_open","pp_v1_cloud_p1","pp_v1_cloud_p2","pp_v1_cloud_p3","pp_v1_cloud_none","pp_v1_text_seen","pp_v1_text_open","pp_v1_text_p1","pp_v1_text_p2","pp_v1_text_p3","pp_v1_text_none","pp_v1_translate_seen","pp_v1_translate_open","pp_v1_translate_p1","pp_v1_translate_p2","pp_v1_translate_p3","pp_v1_translate_none"]);
  let enabled=false,initialized=false,nonce='',providers={},route='',pending=[];
  const safe=fn=>{try{return fn();}catch{}};
  // Remote GA enhanced measurement settings may emit automatic helper-page hits.
  // Admit only our fixed funnel events for the sanitized public route.
  function permitted(url,body){
    if(!enabled)return false;
    const parsed=safe(()=>new URL(String(url),location.href));
    if(!parsed||!/(^|\.)google-analytics\.com$/.test(parsed.hostname))return true;
    if(parsed.searchParams.get('dl')!==route)return false;
    const names=parsed.searchParams.has('en')?[parsed.searchParams.get('en')]:typeof body==='string'?body.split(/\r?\n/).map(line=>new URLSearchParams(line).get('en')):[];
    return names.length>0&&names.every(name=>name==='page_view'||actions.has(name));
  }
  const nativeFetch=window.fetch.bind(window),nativeSend=XMLHttpRequest.prototype.send,nativeBeacon=navigator.sendBeacon?.bind(navigator);
  const nativeOpen=XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open=function(method,url,...args){this.__analyticsUrl=url;return nativeOpen.call(this,method,url,...args);};
  window.fetch=(...args)=>permitted(args[0]?.url||args[0],args[1]?.body)?nativeFetch(...args):Promise.resolve(new Response(null,{status:204}));
  XMLHttpRequest.prototype.send=function(...args){if(permitted(this.__analyticsUrl,args[0]))return nativeSend.apply(this,args);safe(()=>this.abort());};
  if(nativeBeacon)navigator.sendBeacon=(...args)=>permitted(...args)?nativeBeacon(...args):true;
  function inject(src,attrs,onload){const node=document.createElement('script');node.async=true;node.src=src;for(const[k,v]of Object.entries(attrs))node.setAttribute(k,v);if(onload)node.onload=onload;document.head.append(node);}
  function flush(){if(!enabled||!window.AhrefsAnalytics?.sendEvent)return;for(const name of pending.splice(0))safe(()=>window.AhrefsAnalytics.sendEvent(name));}
  function event(name){
    if(!enabled||!actions.has(name))return;
    if(providers.ga4&&window.gtag)safe(()=>window.gtag('event',name==='pageview'?'page_view':name,{page_location:route,page_referrer:'',page_title:'Make an Audiobook'}));
    if(providers.ahrefs){if(window.AhrefsAnalytics?.sendEvent)safe(()=>window.AhrefsAnalytics.sendEvent(name));else pending.push(name);}
  }
  function stop(){
    enabled=false;pending=[];
    if(providers.ga4){window['ga-disable-'+providers.ga4.measurementId]=true;safe(()=>window.gtag('consent','update',{analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'}));}
    for(const part of document.cookie.split(';')){const name=part.split('=')[0].trim();if(!/^_ga(?:_|$)/.test(name))continue;for(const domain of ['',location.hostname,'.'+location.hostname])document.cookie=name+'=; Max-Age=0; Path=/'+(domain?'; Domain='+domain:'');}
  }
  window.AudiobookFrameControl={stop,state:()=>({enabled,initialized,pending:pending.length})};
  window.addEventListener('message',message=>{
    if(message.source!==parent||message.origin!==location.origin)return;
    const data=message.data;if(!data||typeof data!=='object')return;
    if(data.type==='audiobook-analytics-init'&&!initialized){
      const url=safe(()=>new URL(data.route));if(!url||url.origin!==location.origin||url.search||url.hash||typeof data.nonce!=='string')return;
      initialized=true;enabled=true;nonce=data.nonce;route=url.origin+url.pathname;providers=data.providers||{};
      if(providers.ga4){
        window.dataLayer=[];window.gtag=function(){window.dataLayer.push(arguments);};
        window.gtag('consent','default',{analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
        window.gtag('consent','update',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
        window.gtag('js',new Date());
        window.gtag('config',providers.ga4.measurementId,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,page_location:route,page_referrer:'',page_title:'Make an Audiobook'});
        inject('https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(providers.ga4.measurementId),{});
      }
      if(providers.ahrefs)inject('https://analytics.ahrefs.com/analytics.js',{'data-key':providers.ahrefs.dataKey,'data-page-location':route,'data-no-pageview-on-load':'','data-no-pageview-auto':''},flush);
      event('pageview');
    }else if(data.type==='audiobook-analytics-event'&&data.nonce===nonce)event(data.name);
  });
})();

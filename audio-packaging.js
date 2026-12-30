/* Local output assembly. No local blob URLs in exported podcast feeds. */
(() => {
  const wait = () => new Promise(r => setTimeout(r,0));
  const supportedM4b = async () => typeof WebAssembly==='object' && typeof Worker==='function' && typeof AudioContext==='function';
  const escape = s => String(s || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
  function podcastBase(value){let u;try{u=new URL(value);}catch{throw Error('Enter the public HTTPS folder where you will host the podcast files.');}if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw Error('Use an HTTPS hosting folder without credentials, query or fragment.');if(!u.pathname.endsWith('/'))u.pathname+='/';return u.href;}
  const concat = chunks => {const out=new Uint8Array(chunks.reduce((s,c)=>s+c.length,0));let off=0;for(const c of chunks){out.set(c,off);off+=c.length;}return out;};
  function chapterAtom(tracks){
    if(tracks.length>255)throw Error('M4B currently supports up to 255 chapter markers. Choose fewer chapters or MP3 ZIP.');
    const enc=new TextEncoder(),parts=[new Uint8Array([1,0,0,0,0,0,0,0,tracks.length])];let time=0;
    for(const t of tracks){let label=t.title,title=enc.encode(label);while(title.length>255){label=label.slice(0,-1);title=enc.encode(label);}const part=new Uint8Array(9+title.length);new DataView(part.buffer).setBigUint64(0,BigInt(Math.round(time*1e7)));part[8]=title.length;part.set(title,9);parts.push(part);time+=t.duration;}
    const body=concat(parts),atom=new Uint8Array(body.length+8);new DataView(atom.buffer).setUint32(0,atom.length);atom.set([99,104,112,108],4);atom.set(body,8);return atom;
  }
  function withChapters(buffer,tracks){
    const data=new Uint8Array(buffer),view=new DataView(buffer),atom=chapterAtom(tracks);let pos=0;
    while(pos+8<=data.length){const size=view.getUint32(pos),name=String.fromCharCode(...data.subarray(pos+4,pos+8));if(size<8||pos+size>data.length)throw Error('Invalid M4B packaging result.');
      if(name==='moov'){
        // FastStart:false puts moov after mdat, so adding a child cannot shift media offsets.
        if(pos+size!==data.length)throw Error('Unexpected M4B metadata placement.');
        let child=pos+8;
        while(child+8<=pos+size){const n=view.getUint32(child),kind=String.fromCharCode(...data.subarray(child+4,child+8));if(n<8)throw Error('Invalid M4B metadata.');if(kind==='udta'){const out=concat([data.subarray(0,child+n),atom,data.subarray(child+n)]);const v=new DataView(out.buffer);v.setUint32(pos,size+atom.length);v.setUint32(child,n+atom.length);return out;}child+=n;}
        const udta=new Uint8Array(atom.length+8);new DataView(udta.buffer).setUint32(0,udta.length);udta.set([117,100,116,97],4);udta.set(atom,8);const out=concat([data,udta]);new DataView(out.buffer).setUint32(pos,size+udta.length);return out;
      }pos+=size;
    }throw Error('M4B metadata not found.');
  }
  async function loadLame(){if(window.lamejs)return;await new Promise((done,fail)=>{const s=document.createElement('script');s.src='/vendor/lame.min.js';s.onload=done;s.onerror=()=>fail(Error('Could not load the MP3 encoder.'));document.head.append(s);});}
  // Walk Layer III frames so chapter durations are exact and MP3 chapters can
  // be joined by copying frames instead of decoding and re-encoding the whole
  // book. Tracks from one run share MPEG version, sample rate and channels;
  // a different bitrate (cloud 48 kbps, local 96 kbps) still concatenates.
  const mpegBitrates={1:[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320],2:[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160]};
  function mp3Layout(bytes){
    const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    let pos=0;
    if(b.length>=10&&b[0]===73&&b[1]===68&&b[2]===51){
      if(b[6]>127||b[7]>127||b[8]>127||b[9]>127)return null;
      pos=10+(b[6]<<21)+(b[7]<<14)+(b[8]<<7)+b[9]+((b[5]&16)?10:0);
    }
    const start=pos;let seconds=0,key='';
    while(pos+4<=b.length){
      if(b[pos]!==255||(b[pos+1]&224)!==224)break;
      const version=(b[pos+1]>>3)&3,layer=(b[pos+1]>>1)&3;
      if(version===1||layer!==1)return null;
      const index=b[pos+2]>>4,srate=(b[pos+2]>>2)&3,padding=(b[pos+2]>>1)&1,mode=b[pos+3]>>6;
      const rates=mpegBitrates[version===3?1:2];
      if(!index||index===15||srate===3||!rates[index])return null;
      const sampleRate=[44100,48000,32000][srate]/(version===3?1:version===2?2:4);
      const size=Math.floor((version===3?144:72)*rates[index]*1000/sampleRate)+padding;
      if(size<4||pos+size>b.length)return null;
      const next=version+':'+layer+':'+sampleRate+':'+(mode===3?'mono':'stereo');
      if(key&&key!==next)return null;
      key=next;
      seconds+=(version===3?1152:576)/sampleRate;
      pos+=size;
    }
    const trailer=b.length-pos;
    if(trailer!==0&&!(trailer===128&&b[pos]===84&&b[pos+1]===65&&b[pos+2]===71))return null;
    if(!key||pos<=start)return null;
    return {start,end:pos,seconds,key};
  }
  async function packageAudio({zip,tracks,book,format,base,canceled,onProgress}){
    let context=null;const ctx=()=>context??(context=new AudioContext({sampleRate:24000}));
    // Read the Layer III CBR rate from our encoder output. Cloud and local
    // files can have different rates. Avoid allocating decoded PCM for books.
    const mp3Seconds=bytes=>{
      const b=new Uint8Array(bytes);
      let pos=0;
      if(b.length>=10 && b[0]===73 && b[1]===68 && b[2]===51)
        pos=10+(b[6]<<21)+(b[7]<<14)+(b[8]<<7)+b[9]+((b[5]&16)?10:0);
      const version=(b[pos+1]>>3)&3, index=b[pos+2]>>4;
      const rates=version===3?[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]:[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
      const valid=b[pos]===255 && (b[pos+1]&230)===226 && version!==1 && rates[index];
      return valid?(b.length-pos)*8/(rates[index]*1000):b.length/12000;
    };
    let total=0;let preview;const parts=[];let encoder,media,output,source,offset=0;
    const check=()=>{if(canceled())throw new DOMException('Canceled','AbortError');};
    try{
      // A single-chapter MP3 needs no decode/re-encode pass: returning the
      // worker's own bytes avoids allocating hundreds of MB of PCM for long
      // chapters and avoids a second lossy encode.
      if(format==='mp3'&&tracks.length===1){
        check();onProgress('Preparing your MP3 file…');
        const bytes=await zip.file(tracks[0].file).async('arraybuffer');
        check();
        const blob=new Blob([bytes],{type:'audio/mpeg'});
        const layout=mp3Layout(new Uint8Array(bytes));
        tracks[0].duration=layout?layout.seconds:mp3Seconds(bytes);tracks[0].bytes=bytes.byteLength;
        return {blob,preview:blob,extension:'mp3',label:'MP3',duration:tracks[0].duration};
      }
      // One MP3 from several chapters: copy frames as-is when every track is a
      // compatible Layer III stream. This turns a ~15 minute re-encode into a
      // few seconds of copying and avoids a second lossy generation.
      if(format==='mp3'&&tracks.length>1){
        check();onProgress('Assembling your MP3 file…');
        const pieces=[];let key='',seconds=0,failed=false;
        for(const [i,t]of tracks.entries()){
          check();
          const bytes=await zip.file(t.file).async('arraybuffer');
          const b=new Uint8Array(bytes),layout=mp3Layout(b);
          if(!layout||(key&&layout.key!==key)){failed=true;break;}
          key=layout.key;seconds+=layout.seconds;t.duration=layout.seconds;t.bytes=bytes.byteLength;
          pieces.push(b.subarray(layout.start,layout.end));
          if(i%8===7)await wait();
        }
        if(!failed){
          check();
          return {blob:new Blob(pieces,{type:'audio/mpeg'}),preview:new Blob([pieces[0]],{type:'audio/mpeg'}),extension:'mp3',label:'MP3',duration:seconds};
        }
      }
      if(format==='mp3'){await loadLame();encoder=new lamejs.Mp3Encoder(1,24000,96);}
      if(format==='m4b'){
        if(!await supportedM4b())throw Error('M4B packaging is unavailable in this browser. Choose MP3.');
        media=await import('/vendor/mediabunny/mediabunny.mjs');
        if(!await media.canEncodeAudio('aac',{sampleRate:24000,numberOfChannels:1})) {
          const {registerAacEncoder}=await import('/vendor/mediabunny/mediabunny-aac-encoder.mjs');registerAacEncoder();
        }
        output=new media.Output({format:new media.Mp4OutputFormat({fastStart:false}),target:new media.BufferTarget()});
        source=new media.AudioBufferSource({codec:'aac',quality:new media.Quality({bitrate:96000})});output.addAudioTrack(source,{languageCode:'eng'});
        const tags={title:book.title,artist:book.author};if(book.cover)tags.images=[{data:new Uint8Array(await book.cover.arrayBuffer()),mimeType:book.cover.type,kind:'coverFront'}];output.setMetadataTags(tags);await output.start();
      }
      for(const [i,t]of tracks.entries()){
        check();onProgress('Preparing '+(i+1)+' of '+tracks.length+' audio files…');
        const bytes=await zip.file(t.file).async('arraybuffer');
        if(!i&&!encoder&&!source)preview=new Blob([bytes],{type:'audio/mpeg'});
        let audio=null;
        if(encoder||source){audio=await ctx().decodeAudioData(bytes.slice(0));t.duration=audio.duration;}else{const layout=mp3Layout(new Uint8Array(bytes));t.duration=layout?layout.seconds:mp3Seconds(bytes);}
        t.bytes=bytes.byteLength;total+=t.duration;
        if(encoder){const samples=audio.getChannelData(0);for(let p=0;p<samples.length;p+=1152){const pcm=Int16Array.from(samples.subarray(p,p+1152),x=>Math.round(Math.max(-1,Math.min(1,x))*32767));const encoded=encoder.encodeBuffer(pcm);if(encoded.length)parts.push(new Int8Array(encoded));if(p%115200===0){await wait();check();}}}
        if(source){await source.add(audio);offset+=audio.duration;check();}
        await wait();
      }
      if(encoder){parts.push(encoder.flush());const blob=new Blob(parts,{type:'audio/mpeg'});return {blob,preview:blob,extension:'mp3',label:'MP3',duration:total};}
      if(source){source.close();await output.finalize();check();const blob=new Blob([withChapters(output.target.buffer,tracks)],{type:'audio/mp4'});return {blob,preview:blob,extension:'m4b',label:'M4B',duration:total};}
      if(book.cover)zip.file(book.cover.type==='image/png'?'cover.png':'cover.jpg',await book.cover.arrayBuffer());
      zip.file('chapters.json',JSON.stringify(tracks,null,2));
      if(format==='podcast'){
        const folder=podcastBase(base);const items=tracks.map(t=>`<item><title>${escape(t.title)}</title><guid isPermaLink="true">${escape(new URL(t.file,folder).href)}</guid><enclosure url="${escape(new URL(t.file,folder).href)}" type="audio/mpeg" length="${t.bytes}"/><itunes:duration>${Math.round(t.duration)}</itunes:duration></item>`).join('');
        zip.file('podcast.xml',`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>${escape(book.title)}</title><link>${escape(folder)}</link><description>${escape(book.title)} — personal audiobook feed</description><language>en</language><itunes:author>${escape(book.author)}</itunes:author>${items}</channel></rss>`);
        zip.file('PODCAST-README.txt','Upload podcast.xml and all MP3 files to '+folder+' before subscribing to '+new URL('podcast.xml',folder).href+'. This download does not host or publish a podcast. Anyone with the feed URL may access it. Only host material you have permission to distribute.');
      }
      check();onProgress('Packaging your download…');const blob=await zip.generateAsync({type:'blob'});check();return {blob,preview,extension:'zip',label:format==='podcast'?'Podcast ZIP':'MP3 ZIP',duration:total};
    }finally{if(context)await context.close();if(output&&output.state!=='finalized')try{await output.cancel();}catch{}}
  }
  window.AudiobookOutput={supportedM4b,podcastBase,packageAudio};
})();

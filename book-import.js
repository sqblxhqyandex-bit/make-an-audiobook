/* Device-local document parsing. Never render imported markup. */
(() => {
  const MAX_TEXT = 20 * 1024 * 1024, MAX_ENTRIES = 3000;
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const words = s => (String(s).match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || []).length;
  const type = node => (node?.getAttribute('epub:type') || node?.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '').split(/\s+/);
  function xml(s) {
    if (/<!ENTITY/i.test(s)) throw Error('XML entities are not supported.');
    const doc = new DOMParser().parseFromString(s, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error('Could not read document XML.');
    return doc;
  }
  const elements = (root, name) => [...root.getElementsByTagNameNS('*', name)];
  function text(root) {
    const copy = root.cloneNode(true);
    copy.querySelectorAll('script,style,iframe,object,embed,svg,nav,[hidden]').forEach(n => n.remove());
    copy.querySelectorAll('p,div,li,blockquote,h1,h2,h3,h4,h5,h6,br,section').forEach(n => n.after(copy.ownerDocument.createTextNode('\n')));
    return copy.textContent.replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function resolve(href, base) {
    const u = new URL(href, 'https://book.invalid/' + base);
    if (u.origin !== 'https://book.invalid' || /[\\\0]/.test(href)) throw Error('External document references are not supported.');
    return {path: decodeURIComponent(u.pathname.slice(1)), anchor: decodeURIComponent(u.hash.slice(1))};
  }
  async function archive(file) {
    if (file.size > 50 * 1024 * 1024) throw Error('Choose a file smaller than 50 MB.');
    const zip = await JSZip.loadAsync(file);
    const entries = Object.values(zip.files);
    if (entries.length > MAX_ENTRIES) throw Error('This archive contains too many files.');
    for (const e of entries) {
      const n = e.unsafeOriginalName || e.name;
      if (n.startsWith('/') || /[\\\0]/.test(n) || n.split('/').includes('..') || /^[a-z]+:/i.test(n)) throw Error('Unsafe archive path.');
    }
    let total = 0;
    const read = async (path, bytes = false) => {
      const e = zip.file(path);
      if (!e) throw Error('Missing document file: ' + path);
      const result = await new Promise((done, fail) => {
        const chunks = []; let count = 0;
        const stream = e.internalStream('uint8array');
        stream.on('data', chunk => {
          count += chunk.length; total += chunk.length;
          if (count > MAX_TEXT || total > MAX_TEXT) {stream.pause(); fail(Error('Expanded document exceeds the 20 MB safety limit.'));}
          else chunks.push(chunk);
        }).on('error', fail).on('end', () => {
          const output = new Uint8Array(count); let offset = 0;
          for (const c of chunks) {output.set(c, offset); offset += c.length;} done(output);
        }).resume();
      });
      return bytes ? result : new TextDecoder().decode(result);
    };
    return {zip, read};
  }
  function supplement(title, node, path = '', linear = '') {
    const known = new Set(['imprint','colophon','copyright-page','titlepage','cover','toc','index','acknowledgments','bibliography']);
    if (linear === 'no' || type(node).some(t => known.has(t))) return true;
    const descendants=[...node.querySelectorAll?.('[epub\\:type]') || []];
    // An embedded copyright note must never deselect a whole story/chapter.
    if (!type(node).includes('chapter') && !descendants.some(n=>type(n).includes('chapter'))) {
      const length=clean(node.textContent).length;
      if (length && descendants.some(n=>type(n).some(t=>known.has(t)) && clean(n.textContent).length/length>0.9)) return true;
    }
    return /^(imprint|colophon|uncopyright|copyright(?: page)?|title page|table of contents|contents|cover|list of illustrations|about (?:the author|this ebook))$/i.test(clean(title)) || /(?:^|\/)(imprint|colophon|uncopyright|copyright|titlepage|toc)\.[^/]+$/i.test(path);
  }
  async function epub(file) {
    const {zip, read} = await archive(file);
    if (zip.file('META-INF/encryption.xml')) throw Error('Encrypted EPUBs are not supported. Choose a DRM-free copy.');
    const packagePath = xml(await read('META-INF/container.xml')).querySelector('rootfile')?.getAttribute('full-path');
    if (!packagePath) throw Error('Missing EPUB package.');
    const pkg = xml(await read(packagePath));
    const manifest = new Map(elements(pkg, 'manifest')[0] ? [...elements(pkg, 'manifest')[0].children].map(n => [n.id, n]) : []);
    const meta = name => clean(elements(pkg, name)[0]?.textContent);
    const book = {title: meta('title') || file.name.replace(/\.epub$/i,''), author: meta('creator'), language: meta('language') || 'unknown', chapters: []};
    const navLabels = new Map();
    const addLabel = (href, label, from) => {
      try {const ref = resolve(href, from); const list = navLabels.get(ref.path) || [];
        if (!list.some(x => x.anchor === ref.anchor)) list.push({...ref, title: clean(label)});
        navLabels.set(ref.path, list);
      } catch { /* External TOC links are not read. */ }
    };
    const nav = [...manifest.values()].find(n => n.getAttribute('properties')?.split(/\s+/).includes('nav'));
    if (nav) {
      const navPath = resolve(nav.getAttribute('href'), packagePath).path;
      const doc = xml(await read(navPath));
      const toc = [...doc.querySelectorAll('nav')].find(n => type(n).includes('toc')) || doc.querySelector('nav');
      toc?.querySelectorAll('a[href]').forEach(a => addLabel(a.getAttribute('href'), a.textContent, navPath));
    }
    if (!navLabels.size) {
      const ncxId = pkg.querySelector('spine')?.getAttribute('toc');
      const ncx = manifest.get(ncxId) || [...manifest.values()].find(n => n.getAttribute('media-type') === 'application/x-dtbncx+xml');
      if (ncx) {
        const path = resolve(ncx.getAttribute('href'), packagePath).path;
        const doc = xml(await read(path));
        elements(doc, 'navPoint').forEach(n => {const c = [...n.children].find(x => x.localName === 'content');const label = [...n.children].find(x => x.localName === 'navLabel');if (c) addLabel(c.getAttribute('src'), label?.textContent, path);});
      }
    }
    for (const ref of pkg.querySelectorAll('spine > itemref')) {
      const item = manifest.get(ref.getAttribute('idref'));
      if (!item) throw Error('Missing EPUB reading-order entry.');
      if (item.getAttribute('properties')?.split(/\s+/).includes('nav')) continue;
      const path = resolve(item.getAttribute('href'), packagePath).path;
      const doc = xml(await read(path)), body = doc.querySelector('body');
      if (!body) continue;
      const labels = navLabels.get(path) || [];
      const anchored = labels.filter(l => l.anchor && doc.getElementById(l.anchor));
      const candidates = anchored.length ? anchored : [labels[0] || {}];
      if (anchored.length) {
        const range=doc.createRange();range.setStart(body,0);range.setEndBefore(doc.getElementById(candidates[0].anchor));
        const opening=doc.createElement('div');opening.append(range.cloneContents());const content=text(opening);
        if(content)book.chapters.push({title:'Opening text',text:content,supplementary:supplement('Opening text',opening)});
      }
      for (const [i,label] of candidates.entries()) {
        let root = body;
        if (anchored.length) {
          const start = doc.getElementById(label.anchor), next = candidates[i+1] && doc.getElementById(candidates[i+1].anchor);
          // DOM Range also preserves parent introductions before nested chapter anchors.
          const range = doc.createRange(); range.setStartBefore(start);
          if (next) range.setEndBefore(next); else range.setEnd(body, body.childNodes.length);
          root = doc.createElement('div'); root.append(range.cloneContents());
        }
        const heading = root.querySelector('h1,h2,h3');
        const title = label.title || clean(heading?.textContent) || 'Section ' + (book.chapters.length+1);
        const content = text(root);
        if (content) book.chapters.push({title, text:content, supplementary:supplement(title, root, candidates.length>1?'':path, ref.getAttribute('linear'))});
      }
    }
    const coverItem = [...manifest.values()].find(n => n.getAttribute('properties')?.split(/\s+/).includes('cover-image')) || manifest.get([...pkg.querySelectorAll('meta')].find(n => n.getAttribute('name') === 'cover')?.getAttribute('content'));
    if (coverItem && /^image\/(jpeg|png)$/.test(coverItem.getAttribute('media-type'))) {
      const bytes = await read(resolve(coverItem.getAttribute('href'),packagePath).path, true);
      if (bytes.length <= 3*1024*1024) book.cover = new Blob([bytes], {type:coverItem.getAttribute('media-type')});
    }
    if (!book.chapters.length) throw Error('No readable chapters found.');
    book.language = resolveLanguage(meta('language'), book.chapters.map(c=>c.text).slice(0,4).join(' '));
    return book;
  }
  // Local language detection for imported text. The script decides first (CJK,
  // Cyrillic, ...); Latin-script languages are scored by their most common
  // function words. Runs on a short sample, never leaves the device, and returns
  // '' when the text is too short or ambiguous so callers keep their fallback.
  const LATIN_WORDS = {
    en: 'the and of to in is that for it with as was on are be by this have from at not or but his her they you we an were which one their said all would there been has had will can who what when more no if out so up into its about than them then she he do did',
    de: 'der die das und ist nicht ein eine zu den von mit sich des auf für im dem als auch es an werden aus er hat dass sie nach bei einer um am sind wie oder aber vor zur bis mehr durch man sein wird wurde ihr wir ich',
    fr: 'le la les de des du et est un une que qui dans pour pas sur au aux avec ce cette il elle sont mais ou par plus ne se son sa ses leur nous vous je ont été être fait comme tout bien sans peut',
    es: 'el la los las de del y que en un una por con no se su sus para es al lo como más pero entre cuando todo muy ser son está este esta hay sin sobre también me mi tu te le les nos',
    it: 'il lo la gli le di del della dei delle e che non un una per con su da in al alla è sono si ma come più anche questo questa nel nella tra fra cui',
    pt: 'o a os as de do da dos das e que em um uma por para com não se no na nos nas é são mais como mas foi ao à seu sua também entre quando muito já sem',
    nl: 'de het een en van is dat niet op te met zijn er maar om ook als aan door bij nog uit naar dan tot wel geen hij zij ik je wij zijn wordt werd',
    sv: 'och att det som en på är av för med till den inte om ett han men var sig från vi så kan man när år under också efter eller ska',
    da: 'og at det som en på er af for med til den ikke om et han men var sig fra vi så kan man når år under også efter eller skal',
    nb: 'og at det som en på er av for med til den ikke om et han men var seg fra vi så kan man når år under også etter eller skal',
    fi: 'ja on ei että se joka oli hän ne mutta kun niin myös tai vain jos ole olla kanssa ovat sen sitä tämä minä sinä me te',
    pl: 'i w nie na się z do że to jest jak co ale za od po tak przez dla czy jego jej ich być może już tylko ten ta',
    tr: 've bir bu için ile de da çok daha ne var olarak gibi ama sonra kadar kendi ben sen o biz siz onlar',
    cs: 'a se na je v že to z do pro s jako ale by po tak od nebo jeho její jejich být může už jen',
    ro: 'și în de la este că din cu nu pe care pentru un o mai dar sau ce ca să se care au fost',
    id: 'dan yang di ini itu dengan untuk tidak dari dalam akan pada juga ke karena bisa sudah ada saya kami mereka sebagai oleh atau',
    vi: 'và của là có không được cho trong những một các đã này người đến với khi để về nhưng hay hoặc nếu cũng chỉ',
    ca: 'el la els les de del i que en un una per amb no se es al més però com tot molt',
  };
  const SCRIPT_TESTS = [
    ['han', /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu],
    ['kana', /[\u3040-\u30ff\u31f0-\u31ff]/gu],
    ['hangul', /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/gu],
    ['cyrillic', /[\u0400-\u052f]/gu],
    ['arabic', /[\u0600-\u06ff\u0750-\u077f]/gu],
    ['devanagari', /[\u0900-\u097f]/gu],
    ['thai', /[\u0e00-\u0e7f]/gu],
    ['greek', /[\u0370-\u03ff]/gu],
    ['hebrew', /[\u0590-\u05ff]/gu],
    ['latin', /[A-Za-z\u00c0-\u024f\u1e00-\u1eff]/gu],
  ];
  // Script-based results are near-certain, so they may override a wrong or
  // generic metadata tag; Latin-script scoring only fills a missing tag.
  const CONFIDENT_SCRIPTS = /^(zh|ja|ko|ru|uk|ar|fa|hi|th|el|he)$/;
  function detectLanguage(value) {
    const text = String(value || '').slice(0, 12000);
    const counts = {};
    for (const [name, re] of SCRIPT_TESTS) counts[name] = (text.match(re) || []).length;
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    if (total < 20) return '';
    const { han, kana, hangul, cyrillic, arabic, devanagari, thai, greek, hebrew } = counts;
    if (kana >= 4 && (kana + han) >= total * 0.2) return 'ja';
    if (hangul >= 4 && hangul >= total * 0.2) return 'ko';
    if (han >= 4 && han >= total * 0.2) return 'zh';
    if (cyrillic >= total * 0.2) {
      const uk = (text.match(/[іїєґІЇЄҐ]/g) || []).length;
      return uk >= 2 && uk >= cyrillic * 0.01 ? 'uk' : 'ru';
    }
    if (arabic >= total * 0.2) {
      const fa = (text.match(/[پچژگک]/g) || []).length;
      return fa >= 2 && fa >= arabic * 0.02 ? 'fa' : 'ar';
    }
    if (devanagari >= total * 0.2) return 'hi';
    if (thai >= total * 0.2) return 'th';
    if (greek >= total * 0.2) return 'el';
    if (hebrew >= total * 0.2) return 'he';
    if (counts.latin < total * 0.5) return '';
    const words = (text.toLowerCase().match(/[a-zà-öø-ÿœæß]+/g) || []).slice(0, 600);
    if (!words.length) return '';
    const scores = [];
    for (const [code, list] of Object.entries(LATIN_WORDS)) {
      const set = new Set(list.split(' '));
      let hits = 0;
      for (const word of words) if (set.has(word)) hits++;
      if (hits) scores.push([code, hits]);
    }
    scores.sort((a, b) => b[1] - a[1]);
    if (!scores.length) return '';
    const [best, second] = scores;
    if (best[1] >= 4 && (!second || best[1] >= second[1] * 1.15 + 1)) return best[0];
    if (best[1] >= 2 && !second) return best[0];
    return '';
  }
  // Declared metadata wins for the same language (it may carry a region such
  // as en-GB); a confident script result corrects a missing or wrong tag.
  function resolveLanguage(declared, text) {
    const tag = clean(declared);
    const detected = detectLanguage(text);
    if (!tag || tag === 'unknown') return detected || 'unknown';
    if (detected && CONFIDENT_SCRIPTS.test(detected) && tag.toLowerCase().split(/[-_]/)[0] !== detected) return detected;
    return tag;
  }
  function plain(s, name = 'Pasted text', markdown = false) {
    if (s.length > MAX_TEXT) throw Error('Text exceeds the 20 MB safety limit.');
    s = s.replace(/^\uFEFF/,'');
    if (markdown) s = s.replace(/^---\s*\n[\s\S]*?\n---\s*\n/, '').replace(/```[^\n]*\n[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/<[^>]*>/g,'').replace(/[*_`]/g,'');
    const chapters = []; let title = name, lines = [];
    const append = () => {const text = lines.join('\n').trim(); if (text) chapters.push({title,text});};
    for (const line of s.split(/\r?\n/)) {
      const t = line.trim();
      if ((markdown && /^#{1,2}\s+\S/.test(t)) || /^chapter\s+(?:\d+|[ivxlcdm]+)(?:\s*[:.—-]\s*.+)?\s*$/i.test(t)) {
        append(); title = t.replace(/^#+\s*/, ''); lines = [title];
      } else lines.push(line);
    }
    append();
    if (!chapters.length) throw Error('No readable text found.');
    return {title:name, author:'', language: detectLanguage(chapters.map(c=>c.text).slice(0,4).join(' ')) || 'en', chapters};
  }
  async function docx(file) {
    const {zip, read} = await archive(file);
    const doc = xml(await read('word/document.xml'));
    const lines = elements(doc,'p').map(p => {
      const value = elements(p,'t').map(t => t.textContent).join('');
      const style = elements(p,'pStyle')[0];
      const heading = style?.getAttribute('w:val') || style?.getAttributeNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main','val');
      return /^(heading[12]|title)$/i.test(heading || '') ? '# '+value : value;
    }).join('\n\n');
    const book = plain(lines, file.name.replace(/\.docx$/i,''), true);
    if (zip.file('docProps/core.xml')) {
      const core = xml(await read('docProps/core.xml'));
      book.title = clean(elements(core,'title')[0]?.textContent) || book.title;
      book.author = clean(elements(core,'creator')[0]?.textContent);
    }
    return book;
  }
  function narration(s, options = {}) {
    let result = '', stack = [];
    const matching = {'(':')','[':']'};
    for (const c of s) {
      if (matching[c] && ((c === '(' && options.parentheses === false) || (c === '[' && options.brackets === false) || stack.length)) stack.push(matching[c]);
      else if (stack.length && c === stack[stack.length-1]) {stack.pop(); if (!stack.length) result += ' ';}
      else if (!stack.length) result += c;
    }
    // An unmatched opening bracket must not silently drop the rest of a book.
    if (stack.length) throw Error('An opening bracket has no matching closing bracket. Include bracketed text or fix the chapter before generating.');
    return result.replace(/[ \t]{2,}/g,' ').trim();
  }
  async function reviewArchive(file) {
    const {zip,read} = await archive(file);
    const m = JSON.parse(await read('manifest.json'));
    if (!Array.isArray(m.chapters) || !m.chapters.length || m.chapters.length > 1000) throw Error('Invalid review manifest chapters.');
    const book = {title:clean(m.title || m.book?.title || file.name), author:clean(m.author || m.book?.author), language:clean(m.language || m.book?.language || 'en'), chapters:[]};
    for (const c of m.chapters) {
      let path = c.file || c.filename || c.path;
      if (typeof path === 'string' && !path.includes('/')) path='chapters/'+path;
      if (typeof path !== 'string' || !/^chapters\/[\p{L}\p{N}_ .-]+\.txt$/iu.test(path) || path.includes('..')) throw Error('Invalid review chapter path.');
      const value = await read(path);
      if (value.trim()) book.chapters.push({title:clean(c.title) || 'Section '+(book.chapters.length+1), text:value.trim(), supplementary:!!c.supplementary});
    }
    if (!book.chapters.length) throw Error('No readable review chapters.');
    book.language = resolveLanguage(m.language || m.book?.language, book.chapters.map(c=>c.text).slice(0,4).join(' '));
    const cover = m.cover || m.cover_file;
    if (typeof cover === 'string' && /^cover\.(jpg|png)$/.test(cover) && zip.file(cover)) {
      const data = await read(cover,true);
      if (data.length <= 3*1024*1024) book.cover = new Blob([data],{type:cover.endsWith('png')?'image/png':'image/jpeg'});
    }
    return book;
  }
  async function exportReview(book, chapters) {
    const zip = new JSZip(), manifest = {format:'audiobook-maker-project',format_version:'1.0',created_by:'makeanaudiobook.com',ai_optimized:false,title:book.title,author:book.author,language:book.language,chapters:[]};
    chapters.forEach((c,i) => {const filename=String(i+1).padStart(3,'0')+'.txt',file='chapters/'+filename; zip.file(file,c.text);manifest.chapters.push({index:i+1,title:c.title,file,filename,word_count:words(c.text),supplementary:!!c.supplementary});});
    if (book.cover) {manifest.cover=book.cover.type==='image/png'?'cover.png':'cover.jpg';manifest.cover_file=manifest.cover;manifest.has_cover=true;zip.file(manifest.cover,await book.cover.arrayBuffer());}
    zip.file('manifest.json',JSON.stringify(manifest,null,2));
    zip.file('README.txt','Review archive: edit chapters/*.txt, preserve manifest.json and folder structure, ZIP the contents and rename to .abm. Contains extracted text, not audio.');
    return zip.generateAsync({type:'blob'});
  }
  function decode(buffer) {
    const bytes = new Uint8Array(buffer);
    const decoder = (label, fatal = false) => new TextDecoder(label, {fatal});
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return decoder('utf-8').decode(bytes.subarray(3));
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return decoder('utf-16le').decode(bytes.subarray(2));
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return decoder('utf-16be').decode(bytes.subarray(2));
    try { return decoder('utf-8', true).decode(bytes); }
    catch { try { return decoder('gb18030').decode(bytes); } catch { return decoder('utf-8').decode(bytes); } }
  }
  async function detect(file) {
    if (!file || !file.size) return 'other';
    try {
      const bytes = new Uint8Array(await file.slice(0, Math.min(file.size, 4096)).arrayBuffer());
      const head = new TextDecoder('latin1').decode(bytes.subarray(0, 8));
      if (head.startsWith('%PDF-')) return 'pdf';
      if (bytes[0] === 0x50 && bytes[1] === 0x4B) {
        const zip = await JSZip.loadAsync(file);
        const names = new Set(Object.keys(zip.files));
        if (names.has('META-INF/container.xml')) return 'epub';
        if (names.has('word/document.xml')) return 'docx';
        if (names.has('manifest.json')) return 'abm';
        return 'other';
      }
      if (head.startsWith('%PDF')) return 'pdf';
      const utf16 = bytes.length >= 2 && ((bytes[0] === 0xFF && bytes[1] === 0xFE) || (bytes[0] === 0xFE && bytes[1] === 0xFF));
      if (!utf16) { let nul = 0; for (const b of bytes) if (b === 0 && ++nul > 4) return 'other'; }
      return 'txt';
    } catch { return 'other'; }
  }
  window.AudiobookBook = {epub,plain,docx,reviewArchive,exportReview,narration,words,decode,detect,detectLanguage,resolveLanguage};
})();

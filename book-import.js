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
    return book;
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
    return {title:name, author:'', language:'en', chapters};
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
  window.AudiobookBook = {epub,plain,docx,reviewArchive,exportReview,narration,words,decode,detect};
})();

function xml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Invalid EPUB XML.');
  return doc;
}
async function readBook(file) {
  if (!window.JSZip) throw new Error('ZIP library unavailable.');
  const zip = await JSZip.loadAsync(file);
  if (zip.file('META-INF/encryption.xml')) throw new Error('This preview only supports unencrypted EPUBs.');
  const read = async path => {
    const entry = zip.file(path);
    if (!entry) throw new Error('Missing EPUB resource: ' + path);
    return entry.async('string');
  };
  const path = xml(await read('META-INF/container.xml')).querySelector('rootfile')?.getAttribute('full-path');
  if (!path) throw new Error('Missing EPUB package.');
  const pkg = xml(await read(path));
  const manifest = new Map([...pkg.querySelectorAll('manifest > item')].map(item => [item.id, item.getAttribute('href')]));
  const items = [];
  for (const ref of pkg.querySelectorAll('spine > itemref')) {
    const href = manifest.get(ref.getAttribute('idref'));
    if (!href) throw new Error('Missing spine entry.');
    const url = new URL(href, 'https://epub.invalid/' + path);
    if (url.origin !== 'https://epub.invalid') throw new Error('External EPUB resource.');
    // Parse EPUB XHTML as XML so embedded images and frames cannot fetch URLs.
    const doc = xml(await read(decodeURIComponent(url.pathname.slice(1))));
    const body = doc.querySelector('body');
    if (!body) throw new Error('Missing EPUB chapter body.');
    doc.querySelectorAll('script,style').forEach(node => node.remove());
    // Preserve sentence boundaries even when XHTML tags are adjacent.
    doc.querySelectorAll('p,div,li,blockquote,h1,h2,h3,h4,h5,h6,br').forEach(node => {
      node.after(doc.createTextNode('\n'));
    });
    const text = body.textContent.trim();
    if (text) items.push({title: doc.querySelector('h1,h2')?.textContent.trim() || 'Section ' + (items.length + 1), text});
  }
  if (!items.length) throw new Error('No readable chapters.');
  return items;
}

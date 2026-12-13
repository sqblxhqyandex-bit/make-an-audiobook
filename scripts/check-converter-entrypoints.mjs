// Check the published files, not the source templates. An optional directory
// argument lets regression tests exercise an isolated copy of dist/.
import {readFileSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const dist = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../dist/', import.meta.url));
const origin = 'https://makeanaudiobook.com';
const maker = '/audiobook-maker';
const entries = ['/', maker, '/pdf-to-audiobook'];
const formats = ['.epub', '.pdf', '.txt', '.docx', '.md', '.markdown', '.abm'];
const dependencies = [
  'vendor/jszip.min.js', 'pdf-import.js', 'generation-checkpoints.js',
  'narration-math.js', 'book-import.js', 'audio-packaging.js',
  'workbench-progress.js', 'dialogue-rules.js', 'narration-modes.js',
  'cloud-speech.js', 'cloud-voice.js', 'workbench.js',
  'dialogue-controls.js', 'cast-script.js', 'cast-handoff.js'
];
const failures = [];
const read = name => readFileSync(join(dist, name), 'utf8');
const stat = name => statSync(join(dist, name), {throwIfNoEntry: false});

// _routes.json selects Worker requests, not HTML aliases. These pages must
// remain static Pages assets: / resolves to index.html and /name to name.html.
// Never use the SPA home or the custom 404 as a successful fallback.
function resolvePage(path, routes) {
  const matches = rule => rule.endsWith('*') ? path.startsWith(rule.slice(0, -1)) : path === rule;
  if (routes.include.some(matches) && !routes.exclude.some(matches)) {
    throw Error('_routes.json sends this static entry to the Worker');
  }
  const stem = path.slice(1);
  if (stem && (stat(stem)?.isFile() || stat(join(stem, 'index.html'))?.isFile())) {
    throw Error(`conflicting static asset shadows the clean URL for ${stem}.html`);
  }
  const file = stem ? `${stem}.html` : 'index.html';
  if (!stat(file)?.isFile()) throw Error(`cannot resolve static route: missing ${file}`);
  return read(file);
}

// The static templates use both quote styles. Read whole attribute names so
// data-id, prose, comments and embedded script strings cannot stand in for UI.
function attributes(source) {
  const result = Object.create(null);
  for (const match of source.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    result[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return result;
}

function tags(html) {
  return Array.from(html.matchAll(/<([a-z][\w-]*)(\s[^>]*?)?\s*>/gi), match => ({
    name: match[1].toLowerCase(), attrs: attributes(match[2] || ''), index: match.index
  }));
}

function checkPage(path, raw) {
  const check = (condition, message) => {
    if (!condition) failures.push(`${path}: ${message}`);
  };
  const html = raw.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi, '$1</script>');
  const elements = tags(html);
  const find = (name, id) => elements.find(el => el.name === name && el.attrs.id === id);
  const canonical = elements.filter(el => el.name === 'link' && el.attrs.rel === 'canonical');
  check(canonical.length === 1 && canonical[0].attrs.href === origin + path,
    `expected independent canonical URL ${origin + path}; possible fallback page`);
  check(!elements.some(el => el.name === 'meta' && (el.attrs['http-equiv']?.toLowerCase() === 'refresh' ||
    (el.attrs.name === 'robots' && /\bnoindex\b/i.test(el.attrs.content || '')))),
    'unexpected redirect or noindex error template');
  check(!/<h1\b[^>]*>\s*(?:404\b|Page not found)/i.test(html), 'received a 404 template');
  if (path === maker) {
    check(elements.some(el => el.name === 'a' && el.attrs.href === maker && el.attrs['aria-current'] === 'page'),
      'missing current-page maker navigation; possible homepage fallback');
    check(elements.some(el => el.name === 'meta' && el.attrs.property === 'og:url' && el.attrs.content === origin + maker),
      'missing maker-specific og:url');
  } else {
    check(elements.some(el => el.name === 'a' && el.attrs.href === maker), `missing internal link to ${maker}`);
  }
  if (path === '/pdf-to-audiobook') check(find('section', 'pdf-tool'), 'missing PDF-specific tool section');

  const bench = find('section', 'workbench');
  const first = elements.find(el => el.name === 'section' && el.attrs['data-step'] === '1');
  check(bench && !('hidden' in bench.attrs), 'missing visible section#workbench');
  check(first && bench && first.index > bench.index && !('hidden' in first.attrs), 'missing visible first conversion step');
  const end = first ? html.indexOf('</section>', first.index) : -1;
  const opening = first && end > first.index ? html.slice(first.index, end) : '';
  const controls = tags(opening);
  const usable = (list, name, id, allowHidden = false) => list.find(el => el.name === name && el.attrs.id === id &&
    !('disabled' in el.attrs) && (allowHidden || !('hidden' in el.attrs)));
  const file = usable(controls, 'input', 'file', true);
  check(file?.attrs.type === 'file', 'missing enabled input#file[type=file] in step 1');
  check(usable(controls, 'button', 'choose-file'), 'missing enabled file picker/drop button#choose-file');
  const accepted = (file?.attrs.accept || '').toLowerCase().split(',').map(value => value.trim());
  const missing = formats.filter(format => !accepted.includes(format));
  check(!missing.length, `input#file accept is missing formats: ${missing.join(', ')}`);
  const paste = controls.find(el => el.name === 'details' && el.attrs.class?.split(/\s+/).includes('work-paste'));
  const pasteEnd = paste ? opening.indexOf('</details>', paste.index) : -1;
  const pasteTags = paste && pasteEnd > paste.index ? tags(opening.slice(paste.index, pasteEnd)) : [];
  check(paste && !('hidden' in paste.attrs) && pasteTags.some(el => el.name === 'summary' && !('hidden' in el.attrs)),
    'missing text entry disclosure details.work-paste > summary');
  const source = usable(pasteTags, 'textarea', 'source');
  check(source && !('readonly' in source.attrs), 'missing editable paste textarea#source in step 1');
  check(usable(pasteTags, 'button', 'review'), 'missing enabled paste action button#review');
  for (const [name, id] of [['button', 'chapters-next'], ['select', 'export-voice'], ['button', 'preview-book'],
    ['select', 'output-format'], ['button', 'audio-next'], ['button', 'generate'], ['a', 'export-link']]) {
    check(find(name, id), `missing conversion control ${name}#${id}`);
  }

  const scripts = elements.filter(el => el.name === 'script' && el.attrs.src);
  const scriptPaths = scripts.map(({attrs}) => {
    const url = new URL(attrs.src, origin + path);
    return url.origin === origin ? url.pathname : null;
  });
  const init = scriptPaths.indexOf('/workbench.js');
  for (const name of dependencies) {
    const index = scriptPaths.indexOf('/' + name);
    check(index !== -1, `missing local script reference /${name}`);
    if (index !== -1) {
      const attrs = scripts[index].attrs;
      check(!('async' in attrs) && !('nomodule' in attrs) && (!attrs.type || /^(?:text|application)\/javascript$/i.test(attrs.type)),
        `unexpected execution mode for /${name}`);
      if (dependencies.indexOf(name) < dependencies.indexOf('workbench.js') && init !== -1) {
        check(index < init, `/${name} must load before /workbench.js`);
      }
    }
  }
  for (const name of [...dependencies, 'narration-worker.js']) {
    const info = stat(name);
    check(info?.isFile() && info.size > 0, `missing or empty local conversion resource /${name}`);
  }
}

let routes;
try {
  routes = JSON.parse(read('_routes.json'));
  if (routes.version !== 1 || !Array.isArray(routes.include) || !Array.isArray(routes.exclude)) {
    throw Error('expected Pages version 1 include/exclude rules');
  }
} catch (error) {
  console.error(`Converter routes (${entries.join(', ')}): invalid or missing _routes.json: ${error.message}`);
  process.exit(1);
}
for (const path of entries) {
  try {
    checkPage(path, resolvePage(path, routes));
  } catch (error) {
    failures.push(`${path}: ${error.message}`);
  }
}
if (failures.length) {
  console.error('Converter entrypoint checks failed:\n' + failures.map(message => `  - ${message}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Checked built converter entrypoints: ${entries.join(', ')}`);
}

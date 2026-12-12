// Builds the published file set into dist/.
//
// This repository is a static site snapshot: the build copies every file the
// site publishes, leaving out the paths named in .deployignore and the build
// tooling itself. Cloudflare Pages then uploads dist/ as-is, so _worker.js,
// _headers and _routes.json travel with the pages they configure.
import {copyFile, mkdir, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {dirname, join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');

// Never published: version control, local state and the build tooling itself.
const TOOLING = new Set([
  '.git', '.github', '.wrangler', 'node_modules', 'dist',
  '.deployignore', '.gitignore', '.gitattributes',
  'build.mjs', 'package.json', 'package-lock.json',
  'scripts', 'server-source'
]);

async function deployPatterns() {
  let text = '';
  try {
    text = await readFile(join(root, '.deployignore'), 'utf8');
  } catch {
    return [];
  }
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.replace(/^\/+/, '').replace(/\/+$/, ''))
    .filter(Boolean);
}

const ignored = await deployPatterns();

function isIgnored(path) {
  return ignored.some((pattern) => path === pattern || path.startsWith(pattern + '/'));
}

async function copyTree(directory) {
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const source = join(directory, entry.name);
    const path = relative(root, source).split(sep).join('/');
    if (directory === root && TOOLING.has(entry.name)) continue;
    if (isIgnored(path)) continue;
    if (entry.isDirectory()) {
      await mkdir(join(dist, path), {recursive: true});
      await copyTree(source);
    } else if (entry.isFile()) {
      await mkdir(dirname(join(dist, path)), {recursive: true});
      await copyFile(source, join(dist, path));
    }
  }
}

// Analytics: one loader for every published page.
//
// Each page gets exactly one reference to analytics-tags.js plus the site's own
// settings as data (<script type="application/json" id="site-config">), never a
// tracker id: the loader reads the settings from there and appends the owner's
// tags on the production build only. The build stamps its environment on the
// loader's own tag (data-site-build-env), so a preview build stays inert even
// on a custom host; with no environment set the attribute is omitted and the
// loader loads only on the site's own domain.
const buildEnv = String(process.env.NEXT_PUBLIC_BUILD_ENV || '').trim().toLowerCase();
const LOADER_SRC = '/analytics-tags.js?v=20261212b';
const LOADER_TAG = /<script\b[^>]*\bsrc="\/analytics-tags\.js[^"]*"[^>]*>/i;

async function settingsBlock() {
  let text = '';
  try {
    text = (await readFile(join(root, 'lib/site-config.json'), 'utf8')).trim();
  } catch {
    return '';
  }
  if (!text) return '';
  return '<script type="application/json" id="site-config">' + text.replace(/<\//g, '<\\/') + '</script>';
}

async function injectAnalytics() {
  const settings = await settingsBlock();
  const stamp = buildEnv ? ' data-site-build-env="' + buildEnv + '"' : '';
  const pages = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, {withFileTypes: true})) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && /\.html$/i.test(entry.name)) pages.push(path);
    }
  }
  await walk(dist);
  for (const path of pages) {
    let html = await readFile(path, 'utf8');
    const additions = [];
    if (settings && html.indexOf('id="site-config"') === -1) additions.push(settings);
    if (LOADER_TAG.test(html)) {
      if (buildEnv) {
        html = html.replace(LOADER_TAG, (tag) =>
          /data-site-build-env/i.test(tag) ? tag : tag.replace(/^<script\b/i, '<script' + stamp)
        );
      }
    } else {
      additions.push('<script src="' + LOADER_SRC + '"' + stamp + ' defer></script>');
    }
    const block = additions.join('');
    if (block) {
      if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, block + '</head>');
      else if (/<\/body>/i.test(html)) html = html.replace(/<\/body>/i, block + '</body>');
      else html += block;
    }
    await writeFile(path, html);
  }
}

await rm(dist, {recursive: true, force: true});
await mkdir(dist, {recursive: true});
await copyTree(root);
await injectAnalytics();
console.log('Built the site into dist/' + (buildEnv ? ' for ' + buildEnv : '') + '.');

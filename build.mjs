// Builds the published file set into dist/.
//
// This repository is a static site snapshot: the build copies every file the
// site publishes, leaving out the paths named in .deployignore and the build
// tooling itself. Cloudflare Pages then uploads dist/ as-is, so _worker.js,
// _headers and _routes.json travel with the pages they configure.
import {copyFile, mkdir, readdir, readFile, rm} from 'node:fs/promises';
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

await rm(dist, {recursive: true, force: true});
await mkdir(dist, {recursive: true});
await copyTree(root);
console.log('Built the site into dist/.');

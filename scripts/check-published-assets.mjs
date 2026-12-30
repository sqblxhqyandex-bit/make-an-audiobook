// Guards the published file set against silent under-uploads.
//
// The deploy used to run `rsync --exclude-from=.deployignore`, where an
// unanchored "dist/" also stripped spellophone/dist from the upload and the
// site 404'd every engine module. This check reads the built dist/ and fails
// the build in three cases:
//   1. a critical runtime asset is missing or empty;
//   2. a repository file that the deploy rules keep is missing from dist/;
//   3. .deployignore has an unanchored rule that also hits nested repository
//      files.
// The repository file list comes from `git ls-files` when git and its metadata
// are present, and otherwise from the working tree itself, so the build never
// reads anything outside the repository it is building. An optional directory
// argument lets tests point it at a copy of dist/.
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = process.argv[2] ? resolve(process.argv[2]) : join(root, 'dist');
const failures = [];

const critical = [
  '_worker.js', '_routes.json', '_headers',
  'index.html', 'studio.html', 'audiobook-maker.html',
  'workbench.js', 'workbench-session.js', 'workbench-progress.js', 'narration-worker.js', 'fast-engine.js',
  'model-delivery.js', 'kokoro-candidate.js', 'phonemizer-candidate.js',
  'cloud-speech.js', 'cloud-voice.js', 'cloud-voices.json', 'failure-reasons.js',
  'lib/site-config.json',
  'vendor/jszip.min.js', 'pdf-import.js', 'book-import.js', 'audio-packaging.js',
  'fast/config.json', 'fast/misaki.js', 'fast/paradee_int8.onnx',
  'model-parts/manifest.json',
  'spellophone/dist/browser.js',
  'spellophone/wasm/espeak-ng.wasm',
  'spellophone/espeak-ng-data/manifest.json'
];

// Tooling that lives in git but is never published by build.mjs. The rsync
// deploy copies it, so its absence from dist/ is not an error.
const TOOLING = new Set([
  'package.json', 'package-lock.json', 'build.mjs', '.gitignore', '.gitattributes',
  '.deployignore', 'README.md'
]);

function isTooling(path) {
  return TOOLING.has(path) || path.startsWith('scripts/') || path.startsWith('server-source/')
    || path.startsWith('.github/') || path.startsWith('.git/');
}

// --- rsync-style exclude matching ------------------------------------------
function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '[') {
      const end = glob.indexOf(']', i + 1);
      if (end === -1) out += '\\[';
      else {
        out += glob.slice(i, end + 1);
        i = end;
      }
    } else {
      out += ch.replace(/[.+^${}()|\\]/g, '\\$&');
    }
  }
  return new RegExp('^' + out + '$');
}

function parsePattern(line) {
  let p = line.trim();
  if (!p || p.startsWith('#')) return null;
  const anchored = p.startsWith('/');
  if (anchored) p = p.slice(1);
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.slice(0, -1);
  if (!p) return null;
  return {raw: line.trim(), anchored, dirOnly, re: globToRegExp(p)};
}

function matches(pattern, path) {
  const parts = path.split('/');
  if (pattern.anchored) {
    for (let i = 1; i <= parts.length; i++) {
      const isDir = i < parts.length;
      if (pattern.dirOnly && !isDir) continue;
      if (pattern.re.test(parts.slice(0, i).join('/'))) return true;
    }
    return false;
  }
  for (let start = 0; start < parts.length; start++) {
    for (let end = start + 1; end <= parts.length; end++) {
      const isDir = end < parts.length;
      if (pattern.dirOnly && !isDir) continue;
      if (pattern.re.test(parts.slice(start, end).join('/'))) return true;
    }
  }
  return false;
}

let ignoreText = '';
try {
  ignoreText = readFileSync(join(root, '.deployignore'), 'utf8');
} catch {
  failures.push('.deployignore: missing or unreadable');
}
const patterns = ignoreText.split(/\r?\n/).map(parsePattern).filter(Boolean);

// Unanchored rules that reach BEYOND the root-level path they name are how an
// intended root exclusion (dist) silently drops a published subdirectory
// (spellophone/dist). Excluding the whole .github/ or server-source/ tree is
// fine: every hit stays inside the directory the rule names at the root.
function lintPatterns(tracked) {
  for (const pattern of patterns) {
    if (pattern.anchored) continue;
    const rootOnly = {...pattern, anchored: true};
    const hits = tracked.filter(path => path.includes('/') && matches(pattern, path) && !matches(rootOnly, path));
    if (hits.length) {
      failures.push(`.deployignore: unanchored pattern "${pattern.raw}" also excludes nested tracked files `
        + `(${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ', ...' : ''}); prefix it with "/" to anchor it at the repo root`);
    }
  }
}

// --- dist inventory ---------------------------------------------------------
function walk(directory, prefix = '') {
  const out = [];
  if (!existsSync(directory)) return out;
  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) out.push(...walk(join(directory, entry.name), path));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

if (!existsSync(dist) || !statSync(dist).isDirectory()) {
  console.error(`Published asset check: dist directory not found at ${dist}`);
  process.exit(1);
}
const published = new Set(walk(dist));

for (const path of critical) {
  const info = statSync(join(dist, path), {throwIfNoEntry: false});
  if (!info || !info.isFile() || info.size === 0) failures.push(`critical runtime asset missing from dist/: ${path}`);
}

// Core data files of each engine are content-hashed or numerous, so verify the
// directory as a whole carries its tracked files rather than a fixed few.
for (const directory of ['spellophone/dist', 'spellophone/wasm', 'spellophone/espeak-ng-data', 'fast', 'model-parts']) {
  if (![...published].some(path => path.startsWith(directory + '/'))) {
    failures.push(`engine directory missing from dist/: ${directory}/`);
  }
}

// --- repository inventory ---------------------------------------------------
// The deploy rules are checked against the repository's own files. Where git
// and its metadata exist, `git ls-files` gives the exact tracked set. Preview
// and release working copies ship the files but no .git, so there the working
// tree is walked instead, skipping what .gitignore and .deployignore drop at
// the repository root. Nothing outside the repository is read either way.
const ROOT_SKIPS = new Set(['.git', '.github', '.wrangler', 'dist', 'node_modules', 'scripts', 'server-source']);

function walkRepository(directory, prefix = '') {
  const out = [];
  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    if (!prefix && (entry.name.startsWith('.') || ROOT_SKIPS.has(entry.name))) continue;
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) out.push(...walkRepository(join(directory, entry.name), path));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

function repositoryFiles() {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
    // A parent or sibling repository's metadata is not this repository's.
    if (resolve(top) !== resolve(root)) throw new Error('repository root is not this directory');
    const listed = execFileSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']})
      .split('\0').filter(Boolean);
    if (listed.length) return {source: 'git ls-files', files: listed};
  } catch {
    // No git, no repository metadata, or a repository rooted elsewhere: the
    // working tree is the inventory.
  }
  return {source: 'working tree walk', files: walkRepository(root)};
}

const inventory = repositoryFiles();

if (!inventory.files.length) {
  failures.push('cannot inventory the repository files to check against dist/');
} else {
  lintPatterns(inventory.files);
  for (const path of inventory.files) {
    if (isTooling(path)) continue;
    if (patterns.some(pattern => matches(pattern, path))) continue;
    if (!published.has(path)) failures.push(`tracked file missing from dist/ (would 404): ${path}`);
  }
}

if (failures.length) {
  console.error('Published asset checks failed:\n' + failures.map(message => `  - ${message}`).join('\n'));
  process.exitCode = 1;
} else {
  if (inventory.source !== 'git ls-files') console.log(`Repository file inventory read from the ${inventory.source}; no git metadata needed.`);
  console.log(`Published assets OK: ${critical.length} critical assets, ${inventory.files.length} tracked files checked, ${published.size} files in dist/.`);
}

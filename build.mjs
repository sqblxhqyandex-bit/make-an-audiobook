#!/usr/bin/env node
// Builds the published site into dist/.
//
// The site is static: the build copies every file that may be served and that
// .deployignore does not exclude (the same list the production rsync uses), then
// checks the analytics configuration the loader reads at runtime. No dependency
// and no network access is needed.
import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {dirname, join, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
// Never published, with or without a .deployignore line.
const ALWAYS_EXCLUDED = new Set(['.git', 'node_modules', 'dist', '.wrangler']);
// Files the page needs at runtime; the build fails if one of them is excluded.
const REQUIRED = ['index.html', '_worker.js', '_routes.json', '_headers', 'analytics-tags.js', 'lib/site-config.json'];

function deployIgnoreEntries() {
  const file = join(root, '.deployignore');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.replace(/^\.?\/+/, '').replace(/\/+$/, ''))
    .filter(Boolean);
}

const excluded = deployIgnoreEntries();

// An entry excludes itself and, when it names a directory, everything under it.
function isExcluded(relativePath) {
  if (ALWAYS_EXCLUDED.has(relativePath.split('/')[0])) return true;
  return excluded.some((entry) => relativePath === entry || relativePath.startsWith(entry + '/'));
}

let copied = 0;

function copyTree(sourceDir, targetDir) {
  mkdirSync(targetDir, {recursive: true});
  for (const entry of readdirSync(sourceDir, {withFileTypes: true})) {
    const source = join(sourceDir, entry.name);
    const relativePath = source.slice(root.length + 1).split(sep).join('/');
    if (isExcluded(relativePath)) continue;
    if (entry.isDirectory()) {
      copyTree(source, join(targetDir, entry.name));
    } else if (entry.isFile()) {
      copyFileSync(source, join(targetDir, entry.name));
      copied += 1;
    }
  }
}

// The loader is useless without the ids it reads, and both must reach dist/.
function checkAnalytics() {
  const config = JSON.parse(readFileSync(join(root, 'lib/site-config.json'), 'utf8'));
  const tags = config && config.analyticsTags;
  if (!tags || typeof tags !== 'object' || Array.isArray(tags)) {
    throw new Error('lib/site-config.json has no analyticsTags object');
  }
  const loader = readFileSync(join(root, 'analytics-tags.js'), 'utf8');
  if (!loader.includes('analyticsTags')) {
    throw new Error('analytics-tags.js does not read analyticsTags');
  }
  return Object.keys(tags).filter((key) => tags[key]).join(', ');
}

try {
  rmSync(dist, {recursive: true, force: true});
  copyTree(root, dist);
  for (const required of REQUIRED) {
    if (!existsSync(join(dist, required))) {
      throw new Error(`dist/${required} is missing; check .deployignore`);
    }
  }
  const tags = checkAnalytics();
  console.log(`Built dist/ with ${copied} file(s); analytics tags: ${tags || 'none'}`);
} catch (error) {
  console.error(`Build failed: ${error.message}`);
  process.exit(1);
}

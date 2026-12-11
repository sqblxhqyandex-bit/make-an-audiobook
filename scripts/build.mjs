// Build entry for the platform preview.
//
// Production builds the upload folder with
//   rsync -a --exclude=dist --exclude-from=.deployignore ./ dist/
// This script reproduces that file set with Node's standard library only, so
// `npm ci && npm run build` installs nothing and dist/ matches what
// .github/workflows/deploy.yml publishes. .deployignore stays the single
// source of truth for what is excluded.
//
// Usage: npm run build

import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(rootDir, 'dist');

// Repeated here so a missing or edited .deployignore can never publish the
// repository internals or recurse into a previous build.
const ALWAYS_EXCLUDED = [
  'dist',
  '.git',
  '.github',
  '.wrangler',
  'node_modules',
  'server-source',
  '.deployignore',
];

function readExcludePatterns() {
  const patterns = [...ALWAYS_EXCLUDED];
  let text;
  try {
    text = readFileSync(join(rootDir, '.deployignore'), 'utf8');
  } catch {
    console.warn('.deployignore not found; using the built-in exclude list only.');
    return patterns;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    patterns.push(line.replace(/\/+$/, ''));
  }
  return patterns;
}

function toPosixPath(path) {
  return path.split(sep).join('/');
}

// Mirrors rsync's --exclude rules: a pattern containing "/" matches from the
// repository root, a bare pattern matches that name at any depth.
function isExcluded(relPath, patterns) {
  const segments = relPath.split('/');
  return patterns.some((pattern) => {
    if (!pattern) return false;
    if (pattern.includes('/')) {
      return relPath === pattern || relPath.startsWith(pattern + '/');
    }
    return segments.includes(pattern);
  });
}

function walk(dir, patterns, copied) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const sourcePath = join(dir, entry.name);
    const relPath = toPosixPath(relative(rootDir, sourcePath));
    if (isExcluded(relPath, patterns)) continue;

    const targetPath = join(distDir, relPath);

    if (entry.isDirectory()) {
      mkdirSync(targetPath, { recursive: true });
      walk(sourcePath, patterns, copied);
    } else if (entry.isSymbolicLink()) {
      mkdirSync(dirname(targetPath), { recursive: true });
      symlinkSync(readlinkSync(sourcePath), targetPath);
      copied.push(relPath);
    } else if (entry.isFile()) {
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(sourcePath, targetPath);
      copied.push(relPath);
    } else {
      console.warn(`Skipping unsupported entry: ${relPath}`);
    }
  }
}

const patterns = readExcludePatterns();

// The build is idempotent: start from an empty dist/ every time.
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

const copied = [];
walk(rootDir, patterns, copied);

if (!copied.includes('index.html')) {
  console.error('Build failed: index.html was not copied into dist/.');
  process.exit(1);
}

console.log(`Built dist/ with ${copied.length} file(s).`);
console.log(`Excluded: ${patterns.join(', ')}`);

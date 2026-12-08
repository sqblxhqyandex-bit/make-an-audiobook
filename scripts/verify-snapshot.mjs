import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {siteFiles} from './build-snapshot.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist-snapshot');
const errors = [];
const required = new Set([...siteFiles, 'index.html', '404.html', '_worker.js', '_headers', '_routes.json', 'THIRD-PARTY.md', 'third-party.html', 'server-source/worker.mjs', 'server-source/licenses/waffo-pancake-ts-MIT.txt', 'fast/LICENSE', 'fast/runtime/ThirdPartyNotices.txt', 'runtime/ort-3.5.1/ThirdPartyNotices.txt', 'spellophone/LICENSE', 'vendor/pdfjs/LICENSE', 'vendor/pdfjs/pdf.worker.min.mjs', 'vendor/mediabunny/LICENSE']);
const manifest = join(root, 'model-parts/manifest.json');
if (existsSync(manifest)) {
  for (const part of JSON.parse(readFileSync(manifest, 'utf8'))) required.add('model-parts/' + part.file);
} else errors.push('Missing source manifest: model-parts/manifest.json');
for (const path of [...required].sort()) {
  const staged = join(output, path);
  if (!existsSync(staged)) {
    errors.push('Missing staged file: ' + path);
  } else if (siteFiles.includes(path) && !readFileSync(staged).equals(readFileSync(join(root, path)))) {
    errors.push('Staged file differs from checkout: ' + path);
  }
}
function inventory(dir, prefix = '') {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) inventory(join(dir, entry.name), path + '/');
    else if (!siteFiles.includes(path)) errors.push('Unexpected staged file: ' + path);
  }
}
inventory(output);
if (errors.length) {
  for (const error of errors.sort()) console.error(error);
  process.exitCode = 1;
} else console.log(`Verified ${siteFiles.length} staged snapshot files against the checkout.`);

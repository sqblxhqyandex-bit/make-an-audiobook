import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, rmSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist-snapshot');
const tracked = execFileSync('git', ['ls-files', '-z'], {cwd: root}).toString('utf8').split('\0').filter(Boolean);
const directories = new Set(['guide', 'fast', 'runtime', 'model-parts', 'spellophone', 'vendor', 'sources', 'samples', 'server-source']);
export const siteFiles = tracked.filter(path => {
  if (path.startsWith('server-source/')) return !path.startsWith('server-source/node_modules/') && !path.startsWith('server-source/.env');
  if (directories.has(path.split('/')[0])) return true;
  return !path.includes('/') && (path === '_headers' || path === '_routes.json' || /\.(?:html|js|css|json|md)$/.test(path));
}).sort();

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  rmSync(output, {recursive: true, force: true});
  for (const path of siteFiles) {
    const destination = join(output, path);
    mkdirSync(dirname(destination), {recursive: true});
    copyFileSync(join(root, path), destination);
  }
  console.log(`Staged ${siteFiles.length} tracked snapshot files in dist-snapshot/.`);
}

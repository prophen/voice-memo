import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import nextEnv from '@next/env';
const root = process.cwd();
const out = resolve(root, 'edge-dist');
const assets = {};
const types = { '.wasm': 'application/wasm', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4' };
async function collect(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('Unexpected asset symlink');
    if (entry.isDirectory()) await collect(resolve(directory, entry.name), `${prefix}/${entry.name}`);
    else {
      const content = await readFile(resolve(directory, entry.name));
      const compressed = gzipSync(content);
      assets[`${prefix}/${entry.name}`] = { body: content.toString('base64'), ...(compressed.length < content.length * .9 ? { gzip: compressed.toString('base64') } : {}), type: types[extname(entry.name)] ?? 'application/octet-stream', etag: `"${createHash('sha256').update(content).digest('hex')}"` };
    }
  }
}
await collect(resolve(root, '.edge-ui'));
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const result = await build({
  entryPoints: ['src/edge/worker.ts'], outfile: resolve(out, 'worker.js'),
  bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'es2022',
  external: ['node:*'], metafile: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    { name: 'server-boundary', setup(build) {
      build.onResolve({ filter: /^server-only$/ }, () => ({ path: 'empty', namespace: 'empty' }));
      build.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '', loader: 'js' }));
    } },
    { name: 'embedded-assets', setup(build) {
      build.onResolve({ filter: /^virtual:edge-assets$/ }, () => ({ path: 'assets', namespace: 'embedded' }));
      build.onLoad({ filter: /.*/, namespace: 'embedded' }, () => ({ contents: `export default ${JSON.stringify(assets)};`, loader: 'js' }));
    } },
  ],
});
const worker = await readFile(resolve(out, 'worker.js'));
if (worker.length >= 10 * 1024 * 1024) throw new Error('Edge program exceeds 10 MiB');
const { parsedEnv = {} } = nextEnv.loadEnvConfig(root);
const secrets = Object.values(parsedEnv).filter((value) => value.length >= 8);
for (const secret of secrets) {
  if (worker.includes(Buffer.from(secret))) throw new Error('Environment value found in worker artifact');
  for (const asset of Object.values(assets)) if (Buffer.from(asset.body, 'base64').includes(Buffer.from(secret))) throw new Error('Environment value found in client artifact');
}
const clientFiles = await readdir(resolve(root, '.edge-ui/assets'));
for (const name of clientFiles.filter((name) => name.endsWith('.js'))) {
  const text = await readFile(resolve(root, '.edge-ui/assets', name), 'utf8');
  if (/OPENAI_API_KEY|HARAKUMO_API_KEY|node:async_hooks|server\/openai/.test(text)) throw new Error('Server code found in client bundle');
}
const gitDir = existsSync('.git') ? execFileSync('git', ['rev-parse', '--absolute-git-dir'], {encoding:'utf8'}).trim() : resolve(root, '.git');
await mkdir(resolve(gitDir, 'deployment/edge'), { recursive: true });
await writeFile(resolve(gitDir, 'deployment/edge/metafile.json'), JSON.stringify(result.metafile, null, 2));
await writeFile(resolve(gitDir, 'deployment/edge/manifest.json'), JSON.stringify({ bytes: worker.length, modules: 1, sha256: createHash('sha256').update(worker).digest('hex'), assets: Object.keys(assets) }, null, 2));
console.log(`Edge artifact: ${worker.length.toLocaleString()} bytes, 1 module, ${Object.keys(assets).length} embedded assets. Secret scans passed. No deployment performed.`);

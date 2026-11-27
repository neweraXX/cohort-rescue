import { build } from 'esbuild';
import { mkdir, copyFile, cp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const pages = process.argv.includes('--pages');
const out = pages ? '../site' : '../demo/ui-v0';
await mkdir(out, { recursive: true });
await build({
  entryPoints: ['src/main.jsx'], bundle: true, minify: true, jsx: 'automatic', outfile: `${out}/app.js`,
  define: { 'process.env.NODE_ENV': '"production"', __RECORDED_PAGES__: String(pages) },
  external: ['/fonts/*'],
  plugins: pages ? [{ name: 'recorded-only', setup(builder) {
    builder.onResolve({ filter: /^\.\/api\.js$/ }, () => ({ path: resolve('src/pages-api.js') }));
  } }] : [],
});
let html = await readFile('index.html', 'utf8');
if (pages) {
  html = html.replaceAll('="/app.', '="./app.');
  const css = await readFile(`${out}/app.css`, 'utf8');
  await writeFile(`${out}/app.css`, css.replaceAll('/fonts/', './fonts/'));
  // Ship the original captures too, including the migrated evidence (no extra UI).
  await mkdir(`${out}/recordings`, { recursive: true });
  for (const name of ['state-before', 'simulate-only-reporter', 'simulate-all-off', 'plan', 'plan-broad', 'apply', 'state-after', 'incident', 'noisy-state', 'noisy-plan-stop', 'migrated-state', 'migrated-plan']) {
    await copyFile(`../docs/api-samples/${name}.json`, `${out}/recordings/${name}.json`);
  }
  for (const name of ['agent-run', 'results']) await copyFile(`../bench/${name}.json`, `${out}/recordings/${name}.json`);
  await copyFile('../README.md', `${out}/README.md`);
  await writeFile(`${out}/.nojekyll`, '');
}
await writeFile(`${out}/index.html`, html);
await cp('fonts', `${out}/fonts`, { recursive: true });

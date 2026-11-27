import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { createApi } from '../ui-v0/src/pages-api.js';

test('committed Pages build has relative assets, complete captures and no API transport', async () => {
  const html = await readFile('site/index.html', 'utf8');
  assert.match(html, /src="\.\/app\.js"/);
  assert.match(html, /href="\.\/app\.css"/);
  for (const file of ['index.html', 'app.js', 'app.css']) {
    const content = await readFile(`site/${file}`, 'utf8');
    assert.ok(!content.includes('/api/'), `${file} must not contain API URLs`);
    assert.doesNotMatch(content, /(?:src|href)=["']\/(?!\/)|url\(["']?\/(?!\/)/);
  }
  const js = await readFile('site/app.js', 'utf8');
  assert.ok(!js.includes('fetch('), 'Pages bundle must exclude HTTP transport');
  for (const file of ['.nojekyll', 'README.md', 'fonts/manrope.woff2', 'fonts/dm-mono-400.woff2', 'fonts/dm-mono-500.woff2']) await access(`site/${file}`);
  for (const name of ['state-before', 'simulate-only-reporter', 'simulate-all-off', 'plan', 'plan-broad', 'apply', 'state-after', 'incident', 'noisy-state', 'noisy-plan-stop', 'migrated-state', 'migrated-plan']) {
    assert.equal(await readFile(`site/recordings/${name}.json`, 'utf8'), await readFile(`docs/api-samples/${name}.json`, 'utf8'));
  }
  for (const name of ['agent-run', 'results']) {
    assert.equal(await readFile(`site/recordings/${name}.json`, 'utf8'), await readFile(`bench/${name}.json`, 'utf8'));
  }
});

test('Pages adapter stays recorded when caller requests live mode', async t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Pages must never fetch'); });
  const api = createApi(false);
  assert.equal((await api('state')).customers.length, 12);
  await api('plan', {});
  assert.equal((await api('apply', { approvedBy: 'Mai' })).status, 'applied');
  assert.ok((await api('state')).customers.every(c => c.probe.status === 200));
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

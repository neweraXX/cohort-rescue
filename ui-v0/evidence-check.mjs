// Run via drun's Playwright image after building demo/ui-v0.
import { chromium } from '/tmp/m5-playwright/node_modules/playwright/index.mjs';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createDemoServer } from '../demo/server.mjs';

const round = process.argv[2] || 'r1';
const server = createDemoServer({ stateDir: '/tmp/m5-state', childEnv: {} });
await new Promise(resolve => server.listen(3000, '127.0.0.1', resolve));
await mkdir('shots', { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  for (const [tag, width, height] of [['d', 1440, 900], ['m', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', request => requests.push(request.url()));
    const shot = name => page.screenshot({ path: `shots/m5-${round}-${tag}-${name}.png` });
    const at = async selector => {
      await page.locator(selector).evaluate(el => window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 90, behavior: 'instant' }));
      await page.waitForTimeout(350);
    };
    await page.goto('http://localhost:3000/?mock=1');
    await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile:not(.cr-skeleton)').length === 12 && document.querySelector('.cr-agent-terminal'));
    await page.evaluate(() => document.fonts.ready);
    await shot('fold');
    assert.equal(await page.locator('.cr-progress-step').count(), 6);
    if (tag === 'd') assert.equal(await page.locator('.cr-customers-section').evaluate(el => getComputedStyle(el).position), 'sticky');
    await at('#cr-agent-run');
    await page.getByText('REPLAY COMPLETE', { exact: true }).waitFor();
    await at('#cr-agent-run');
    assert.equal(await page.locator('.cr-agent-line').count(), 12);
    assert.match(await page.locator('.cr-agent-terminal').innerText(), /Sample transcript/);
    await shot('agent');
    await page.locator('.cr-agent-run-section').screenshot({ path: `shots/m5-${round}-${tag}-agent-full.png` });
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await page.getByText('REPLAYING', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Skip replay', exact: true }).click();
    await page.getByText('REPLAY COMPLETE', { exact: true }).waitFor();
    await page.locator('.cr-judges summary').click();
    assert.equal(await page.locator('.cr-bench-card table').count(), 1);
    assert.equal(await page.locator('.cr-token-card').count(), 0);
    assert.deepEqual(await page.locator('.cr-bench-bar i').evaluateAll(bars => bars.map(el => el.style.width)), ['33.3333%', '100%', '40%', '100%']);
    await at('.cr-bench-card');
    await shot('bench');
    if (tag === 'm') {
      await page.locator('.cr-bench-table-wrap').evaluate(el => { el.scrollLeft = el.scrollWidth; });
      await shot('bench-right');
    }
    await page.getByRole('button', { name: /too broad/ }).click();
    await page.locator('.cr-stress-card--blocked').waitFor();
    await page.waitForTimeout(1000);
    const visibleResult = await page.locator('.cr-blocked-result').evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 65 && r.bottom <= innerHeight; });
    assert.ok(visibleResult, 'stress result scrolls into view');
    await shot('blocked');
    await page.getByRole('button', { name: /Find the broken cohort/ }).click();
    await page.getByRole('button', { name: 'Approve & apply', exact: true }).click();
    await page.locator('.cr-receipt').waitFor();
    const receipt = page.locator('.cr-receipt [title]');
    assert.ok((await receipt.innerText()).length <= 32);
    assert.ok((await receipt.getAttribute('title')).length > 32);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, 'no horizontal page overflow');

    await page.goto('http://localhost:3000/?mock=1&stop=1');
    await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile:not(.cr-skeleton)').length === 12 && !document.querySelector('.cr-operation'));
    for (const button of [/Find the broken cohort/, /too broad/]) {
      await page.getByRole('button', { name: button }).click();
      await page.locator('.cr-blocked-result--stop').waitFor();
      await page.waitForTimeout(1000);
      assert.match(await page.locator('.cr-blocked-result--stop').innerText(), /export probes are inconclusive/);
      assert.equal(await page.getByRole('button', { name: 'Approve & apply', exact: true }).count(), 0);
    }
    await shot('stop');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    assert.deepEqual(errors, []);
    assert.ok(requests.every(url => url.startsWith('http://localhost:3000/')));
    await page.close();
    console.log(`${round} ${tag}: fold, replay, benchmark, BLOCKED, STOP (both endpoints), receipt, sticky layout, overflow passed`);
  }

  // Use the HTTP adapter with absent and recorded evidence, including reduced motion.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const sample = async name => JSON.parse(await readFile(`docs/api-samples/${name}.json`, 'utf8'));
  const state = await sample('state-before');
  const customers = JSON.parse(await readFile('fixtures/customers.json', 'utf8'));
  const agentRun = { ...await sample('agent-run'), sample: false, model: 'recorded test model' };
  const bench = { ...await sample('bench'), sample: false, verdict: 'Measured test verdict', measuredAt: '2026-11-27T08:00:00Z' };
  let recorded = false;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let value;
    if (path === '/api/customers') value = customers;
    else if (path === '/api/state') value = state;
    else if (path === '/api/incident') value = { incident: null };
    else if (path === '/api/agent-run') value = { agentRun: recorded ? agentRun : null };
    else if (path === '/api/bench') value = { results: recorded ? bench : null };
    else if (['/api/plan', '/api/plan-broad'].includes(path)) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 4, message: 'STOP: recorded server message for human review' }) });
    else throw new Error(`Unexpected request: ${path}`);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(value) });
  });
  await page.goto('http://localhost:3000/');
  await page.waitForFunction(() => !document.querySelector('.cr-skeleton'));
  assert.equal(await page.locator('.cr-agent-run-section').count(), 0);
  assert.equal(await page.locator('.cr-progress-step').count(), 5);
  await page.locator('.cr-judges summary').click();
  assert.equal(await page.locator('.cr-bench-card').count(), 0);
  recorded = true;
  await page.reload();
  await page.getByText('REPLAY COMPLETE', { exact: true }).waitFor();
  assert.equal(await page.locator('.cr-agent-line').count(), 12);
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  assert.equal(await page.locator('.cr-agent-line').count(), 12);
  assert.equal(await page.getByText('Sample transcript', { exact: true }).count(), 0);
  await page.locator('.cr-judges summary').click();
  assert.equal(await page.locator('.cr-bench-verdict').innerText(), 'Measured test verdict');
  for (const name of [/Find the broken cohort/, /too broad/]) {
    await page.getByRole('button', { name }).click();
    await page.locator('.cr-blocked-result--stop').waitFor();
    await page.waitForTimeout(50);
    assert.match(await page.locator('.cr-blocked-result--stop').innerText(), /recorded server message/);
    assert.ok(await page.locator('.cr-blocked-result--stop').evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 65 && r.bottom <= innerHeight; }));
  }
  console.log(`${round}: HTTP evidence null/recorded, sample labels, reduced-motion passed`);
  await page.close();
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}

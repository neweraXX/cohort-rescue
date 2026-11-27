// Run with drun's Playwright image; serve only the committed static site under a repo prefix.
import { chromium } from '/tmp/m6-playwright/node_modules/playwright/index.mjs';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';

const prefix = '/toggle-wars/';
const root = resolve('site');
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const path = resolve(root, pathname.slice(prefix.length) || 'index.html');
  if (!pathname.startsWith(prefix) || !path.startsWith(root + '/')) { res.writeHead(404); res.end(); return; }
  try {
    const body = await readFile(path);
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' })[extname(path)] || 'text/plain');
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(3100, '127.0.0.1', resolve));
await mkdir('shots', { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  for (const round of ['r1', 'r2']) {
    for (const [tag, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = [], requests = [], failedResponses = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => requests.push(request.url()));
      page.on('response', response => { if (response.status() >= 400) failedResponses.push(response.url()); });
      const shot = async name => {
        const banner = await page.locator('.cr-recorded-banner').evaluate(el => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom, position: getComputedStyle(el).position }));
        assert.equal(banner.top, 0, `banner stays fixed: ${JSON.stringify(banner)}`);
        assert.ok(banner.bottom >= 34);
        await page.screenshot({ path: `shots/m6-${round}-${tag}-${name}.png` });
      };
      const at = async selector => {
        await page.locator(selector).evaluate(el => {
          const offset = 90 + document.querySelector('.cr-recorded-banner').offsetHeight;
          window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - offset, behavior: 'instant' });
        });
        await page.waitForTimeout(400);
      };
      // Trying to turn off mock mode must still make zero API requests.
      await page.goto(`http://localhost:3100${prefix}?mock=0`);
      await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile:not(.cr-skeleton)').length === 12 && document.querySelector('.cr-agent-terminal'));
      await page.evaluate(() => document.fonts.ready);
      assert.match(await page.locator('.cr-recorded-banner').innerText(), /Recorded from a real run.*27 Nov 2026/);
      await shot('fold');

      await page.getByRole('button', { name: /Simulate customer fix/ }).click();
      await page.waitForFunction(() => document.querySelectorAll('.cr-preview--broken').length === 3);
      assert.equal(await page.locator('.cr-preview--recover').count(), 1);
      await page.getByRole('button', { name: /Simulate global off/ }).click();
      await page.waitForFunction(() => document.querySelectorAll('.cr-preview--lost').length === 8);
      await page.getByRole('button', { name: /Find the broken cohort/ }).click();
      await page.waitForFunction(() => document.querySelectorAll('.cr-preview--recover').length === 4);
      await page.getByRole('button', { name: 'Approve & apply', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile--rescued').length === 4 && document.querySelector('.cr-receipt'));
      await page.waitForTimeout(800);
      assert.match(await page.locator('.cr-receipt').innerText(), /12\/12 exports OK/);
      await at('#cr-customers');
      await shot('after-approve');

      await page.getByRole('button', { name: /too broad/ }).click();
      await page.locator('.cr-stress-card--blocked').waitFor();
      await page.waitForTimeout(800);
      assert.match(await page.locator('.cr-blocked-result').innerText(), /BLOCKED BEFORE WRITE/);
      await shot('blocked');

      await page.getByRole('button', { name: 'Try the noisy scenario', exact: true }).click();
      await page.locator('.cr-blocked-result--stop').waitFor();
      await page.waitForTimeout(800);
      assert.match(await page.locator('.cr-blocked-result--stop').innerText(), /plan=legacy would touch 1 healthy \(quan\)/);
      assert.equal(await page.locator('.cr-customer-tile').count(), 13);
      assert.equal(await page.getByRole('button', { name: 'Approve & apply', exact: true }).count(), 0);
      await shot('stop');
      await at('#cr-customers');
      assert.match(await page.locator('.cr-customer-tile').last().innerText(), /Quan Mai/);
      await shot('noisy-grid');
      await page.getByRole('button', { name: /Find the broken cohort/ }).click();
      await page.locator('.cr-blocked-result--stop').waitFor();
      assert.equal(await page.getByRole('button', { name: 'Approve & apply', exact: true }).count(), 0);

      await at('#cr-agent-run');
      await page.getByRole('button', { name: 'Replay', exact: true }).click();
      await page.getByText('REPLAYING', { exact: true }).waitFor();
      await page.waitForTimeout(600);
      await page.getByRole('button', { name: 'Skip replay', exact: true }).click();
      await page.getByText('REPLAY COMPLETE', { exact: true }).waitFor();
      assert.equal(await page.getByText('Sample transcript', { exact: true }).count(), 0);
      assert.equal(await page.locator('.cr-agent-approver-field').inputValue(), 'Tom');
      await at('#cr-agent-run');
      await shot('agent-replay');
      await page.locator('.cr-agent-run-section').screenshot({ path: `shots/m6-${round}-${tag}-agent-full.png` });

      await page.locator('.cr-judges summary').click();
      await at('.cr-bench-card');
      assert.equal(await page.locator('.cr-bench-table tbody tr').count(), 4);
      assert.match(await page.locator('.cr-bench-table').innerText(), /228,976/);
      await shot('tokens');
      if (tag === 'mobile') {
        await page.locator('.cr-bench-table-wrap').evaluate(el => { el.scrollLeft = el.scrollWidth; });
        await shot('tokens-right');
      }
      await page.getByRole('button', { name: /Reset story/ }).click();
      await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile').length === 12 && !document.querySelector('.cr-operation'));
      assert.equal(await page.locator('.cr-customer-tile--failing').count(), 4);
      assert.equal(await page.locator('.cr-receipt, .cr-blocked-result, .cr-preview-toolbar').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, 'no horizontal page overflow');
      assert.ok(requests.every(url => url.startsWith(`http://localhost:3100${prefix}`) && !url.includes('/api/')), 'only local static assets under repo prefix');
      assert.deepEqual(errors, []);
      assert.deepEqual(failedResponses, []);
      console.log(`${round} ${tag}: fold, simulations, approval, BLOCKED, noisy STOP + Quan, replay, tokens, reset, no API requests: PASS`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}

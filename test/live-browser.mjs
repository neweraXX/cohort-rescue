// Run only through the Docker runner, in the approved Playwright image.
// PLAYWRIGHT_MODULE can point to an installation in /tmp (no app dependency).
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { createDemoServer } from '../demo/server.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const sample = async name => JSON.parse(await readFile(`docs/api-samples/${name}.json`, 'utf8'));
const before = await sample('state-before');
const after = await sample('state-after');
const plan = await sample('plan');
const applied = await sample('apply');
const incident = { name: 'live-response.md', markdown: '# Incident from apply response\nApproved by: Mai\n' };
const customers = JSON.parse(await readFile('fixtures/customers.json', 'utf8'));
const server = createDemoServer({ stateDir: '/tmp/browser-live', project: 'fake', envKey: 'fake',
  apiUrl: 'http://127.0.0.1:1', binary: 'unused', childEnv: {} });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const browser = await chromium.launch({ headless: true });
const errors = [];
let incidentRequests = 0;
let appliedState = false;
let applyBody;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let result;
    if (path === '/api/customers') result = customers;
    else if (path === '/api/state') result = { ...(appliedState ? after : before), mode: 'live' };
    else if (path === '/api/plan') result = { ...plan, signature: 'a'.repeat(64) };
    else if (path === '/api/apply') {
      applyBody = request.postDataJSON();
      appliedState = true;
      result = { ...applied, incident };
    } else if (path === '/api/reset') { appliedState = false; result = { reset: true }; }
    else if (path === '/api/bench') result = { results: null };
    else if (path === '/api/agent-run') result = { agentRun: null };
    else if (path === '/api/incident') { incidentRequests++; result = { incident: null }; }
    else throw new Error(`Unexpected endpoint ${path}`);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(result) });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(() => document.querySelector('.cr-recorded-banner')?.textContent.startsWith('Live:'));
  assert.match(await page.locator('.cr-recorded-banner').innerText(), /shared with other visitors/);
  assert.equal(await page.locator('.cr-shell--pages').count(), 1);
  await page.locator('.cr-button--teal.cr-option-button').click();
  await page.getByRole('button', { name: 'Approve & apply', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Approve & apply', exact: true }).click();
  await page.getByRole('button', { name: 'Rescue applied', exact: true }).waitFor();
  assert.equal(applyBody.approvedBy, 'Mai');
  assert.equal(applyBody.signature, 'a'.repeat(64));
  assert.deepEqual(applyBody.plan, plan);
  assert.equal(incidentRequests, 0);
  await page.getByRole('button', { name: /For judges/ }).click();
  await page.waitForFunction(() => document.querySelector('.cr-incident-note')?.textContent.includes('Incident from apply response'));
  await mkdir('shots', { recursive: true });
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: 'shots/live-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'shots/live-mobile.png' });
  await page.getByRole('button', { name: 'Reset story', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.cr-incident-note')?.textContent.includes('Incident from apply response'));
  assert.equal(incidentRequests, 0);
  assert.deepEqual(errors, []);
  console.log('PASS: live banner, signed approval payload, apply response incident, reset, mobile layout; no incident fetch or browser errors');
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}

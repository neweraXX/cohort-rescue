// Run in the approved Playwright Docker image. Tooling is installed in /tmp,
// never in the app: PLAYWRIGHT_MODULE=/tmp/cohort-tools/node_modules/playwright/index.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { once } from 'node:events';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = resolve('demo/ui');
const round = process.argv[2] || 'final';
await mkdir('shots', { recursive: true });
for (const name of await readdir('docs/api-samples')) {
  if (name.endsWith('.json')) assert.equal(await readFile(`demo/ui/samples/${name}`, 'utf8'), await readFile(`docs/api-samples/${name}`, 'utf8'));
}
assert.equal(await readFile('demo/ui/samples/customers.json', 'utf8'), await readFile('fixtures/customers.json', 'utf8'));

const server = http.createServer(async (request, response) => {
  const path = resolve(root, '.' + new URL(request.url, 'http://local').pathname);
  if (!path.startsWith(root + sep)) { response.writeHead(403); response.end(); return; }
  try {
    const content = await readFile(path);
    response.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' }[extname(path)] || 'text/plain' });
    response.end(content);
  } catch { response.writeHead(404); response.end(); }
});
server.listen(4173, '127.0.0.1');
await once(server, 'listening');
const browser = await chromium.launch({ headless: true });
const base = 'http://127.0.0.1:4173/index.html';
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks++; };
const sample = async name => JSON.parse(await readFile(`docs/api-samples/${name}.json`, 'utf8'));
const screenshot = async (page, name) => {
  await page.evaluate(() => { document.activeElement?.blur(); scrollTo({ top: 0, behavior: 'instant' }); });
  await page.screenshot({ path: `shots/${name}-${round}.png`, fullPage: true });
};
const button = (page, action) => page.locator(`[data-action="${action}"]`);
const settled = async (page, action) => {
  await button(page, action).click();
  await page.waitForFunction(() => !document.querySelector('[data-action="reset"]').disabled);
};
const loaded = page => page.waitForFunction(() => document.querySelectorAll('.customer-card').length && !document.querySelector('[data-action="reset"]').disabled);
const noOverflow = async page => check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal page overflow');

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  const liveRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) liveRequests.push(request.url()); });
  await page.goto(`${base}?mock=1`);
  await loaded(page);
  check(await page.locator('.customer-card.failed').count() === 4, 'Initial failing group from captured state');
  check(await page.locator('.customer-card').count() === 12, 'Complete customer roster');
  check(!await page.locator('#judge-details').evaluate(node => node.open), 'Evidence collapsed initially');
  await noOverflow(page);
  await screenshot(page, 'desktop');
  await settled(page, 'only');
  check((await page.locator('#only-result').innerText()).includes('3 unreported'), 'Reporter-only simulation shows remaining failures beside button');
  check((await page.locator('#only-result').innerText()).includes('Chi Tran, Giang Le, Hoa Pham'), 'Silent customers named from directory');
  await settled(page, 'all');
  check((await page.locator('#all-result').innerText()).includes('8 healthy'), 'Full rollback shows lost upgrades');
  check(await page.locator('.customer-card.failed').count() === 4, 'Simulations never mutate roster');
  await settled(page, 'plan');
  check(await page.locator('#approval').isVisible(), 'Approval appears only after planning');
  check((await page.locator('#rescue-result').innerText()).includes('Change 4 · leave 8 untouched'), 'Plan counts come from API');
  await screenshot(page, 'plan');
  await settled(page, 'broad');
  check(!await page.locator('#approval').isVisible(), 'Broad test invalidates an earlier pending plan');
  check((await page.locator('#broad-result').innerText()).includes('BLOCKED'), 'Broad rule is blocked');
  await settled(page, 'plan');
  await page.evaluate(() => {
    window.rescueCounts = [];
    new MutationObserver(() => window.rescueCounts.push(document.querySelector('#count-summary').textContent))
      .observe(document.querySelector('#count-summary'), { childList: true, subtree: true });
  });
  await settled(page, 'apply');
  check(await page.locator('.customer-card.recovered').count() === 4, 'Applied rescue switches exactly the failing group to old version');
  check(await page.locator('.customer-card.failed').count() === 0, 'No failing customers after verified apply');
  check((await page.locator('#count-summary').innerText()).includes('8 still on the new version'), 'Healthy controls keep the upgrade');
  check((await page.locator('#hero-failing').innerText()).includes('4 are safe again'), 'Hero updates to verified rescue state');
  const counts = await page.evaluate(() => window.rescueCounts);
  check([3, 2, 1, 0].every(count => counts.some(text => text.startsWith(`${count} failing`))), 'Visible counts progress with the four customer flips');
  check((await page.locator('#rescue-result').innerText()).includes('Approved by Mai'), 'Result remains beside approval card');
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await screenshot(page, 'desktop-after');
  await settled(page, 'broad');
  check((await page.locator('#broad-result').innerText()).includes('4 healthy customers'), 'Guardrail works after rescue');
  await page.locator('#judge-link').click();
  check(await page.locator('#judge-details').evaluate(node => node.open), 'Judge link opens evidence');
  check((await page.locator('#incident-note').innerText()).includes('Approved by: Mai'), 'Captured incident rendered safely');
  check((await page.locator('#commands-help').innerText()).includes('Older captured notes'), 'Missing historic CLI log disclosed honestly');
  await screenshot(page, 'evidence');
  await settled(page, 'reset');
  check(await page.locator('.customer-card.failed').count() === 4, 'Reset reloads original state');
  check((await page.locator('#only-result').innerText()) === '', 'Reset clears local simulation results');
  check(liveRequests.length === 0, 'Mock mode makes zero live API requests');

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1 });
  mobile.on('pageerror', error => errors.push(error.message));
  await mobile.goto(`${base}?mock=1`);
  await loaded(mobile);
  await noOverflow(mobile);
  await screenshot(mobile, 'mobile');
  await mobile.goto(`${base}?mock=1&stage=after`);
  await loaded(mobile);
  await mobile.waitForFunction(() => document.querySelector('#incident-note').textContent.includes('Approved by: Mai'));
  check(await mobile.locator('.customer-card.recovered').count() === 4, 'After-stage preview uses actual captured state-after');
  await noOverflow(mobile);
  await screenshot(mobile, 'mobile-after');
  await mobile.locator('#judge-link').click();
  await noOverflow(mobile);

  const reduced = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await reduced.goto(`${base}?mock=1`);
  await loaded(reduced);
  await settled(reduced, 'plan');
  await settled(reduced, 'apply');
  check(await reduced.locator('.customer-card.recovered').count() === 4, 'Reduced-motion rescue updates completely');
  check(await reduced.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior === 'auto' && document.getAnimations().length === 0), 'Reduced-motion has no flips or smooth scrolling');

  // Exercise the production fetch adapter, including JSON bodies and errors,
  // without needing a self-hosted Flagsmith or making remote writes.
  const live = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  live.on('pageerror', error => errors.push(error.message));
  let unavailable = true;
  let applied = false;
  let drift = true;
  const calls = [];
  const captures = Object.fromEntries(await Promise.all(['state-before', 'state-after', 'plan', 'apply', 'incident', 'plan-broad', 'simulate-only-reporter', 'simulate-all-off'].map(async key => [key, await sample(key)])));
  const customers = JSON.parse(await readFile('fixtures/customers.json', 'utf8'));
  await live.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const body = request.postDataJSON();
    calls.push({ path, method: request.method(), body });
    let data;
    let status = 200;
    if (path === '/api/state') { data = unavailable ? { code: 4, message: 'STOP: Flagsmith unavailable' } : captures[applied ? 'state-after' : 'state-before']; status = unavailable ? 503 : 200; }
    else if (path === '/api/customers') data = customers;
    else if (path === '/api/incident') data = applied ? captures.incident : { incident: null };
    else if (path === '/api/bench') data = { results: [{ case: 'browser-test-only', tokens: 123 }] };
    else if (path === '/api/simulate') data = captures[`simulate-${body.mode}`];
    else if (path === '/api/plan') data = captures.plan;
    else if (path === '/api/apply') {
      if (drift) { data = { code: 5, message: 'DRIFT: inventory changed; generate and approve a new plan' }; status = 409; drift = false; }
      else { data = captures.apply; applied = true; }
    } else if (path === '/api/plan-broad') { data = captures['plan-broad']; status = 409; }
    else if (path === '/api/reset') { data = { reset: true, removedSegments: 1 }; applied = false; }
    else throw new Error(`Unexpected endpoint ${path}`);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await live.goto(base);
  await live.locator('#load-error').waitFor({ state: 'visible' });
  check(await button(live, 'plan').isDisabled(), 'Unavailable state prevents approval and mutations');
  unavailable = false;
  await live.locator('#retry').click();
  await loaded(live);
  await settled(live, 'only');
  check(calls.some(call => call.path === '/api/simulate' && call.method === 'POST' && call.body.mode === 'only-reporter'), 'Production simulation POST body matches server');
  await settled(live, 'plan');
  await settled(live, 'apply');
  check((await live.locator('#rescue-result').innerText()).includes('DRIFT'), 'Drift error stays beside clicked action');
  check(!await live.locator('#approval').isVisible(), 'Drift clears stale approval');
  check(await live.locator('.customer-card.failed').count() === 4, 'Drift reconciles actual server state');
  await settled(live, 'plan');
  await settled(live, 'apply');
  check(calls.filter(call => call.path === '/api/apply').every(call => call.body.approvedBy === 'Mai'), 'Mai is explicitly sent as approver');
  check(await live.locator('.customer-card.recovered').count() === 4, 'Production fetch flow reloads actual state after apply');
  await settled(live, 'broad');
  check((await live.locator('#broad-result').innerText()).includes('BLOCKED'), 'HTTP 409 BLOCKED handled as expected guardrail outcome');
  await live.locator('#judge-link').click();
  check(await live.locator('#bench-results table').count() === 1, 'Available benchmark data creates a table');
  await settled(live, 'reset');
  check(await live.locator('.customer-card.failed').count() === 4, 'Production reset fetches fresh state');
  check(errors.length === 0, `No browser errors: ${errors.join('; ')}`);
  console.log(`PASS: ${checks} browser checks; byte-identical sample copies; screenshots saved to shots/*-${round}.png`);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}

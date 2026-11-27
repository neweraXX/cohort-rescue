import { chromium } from '/tmp/m3-playwright/node_modules/playwright/index.mjs';
import { readFile, mkdir, access } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createDemoServer } from '../demo/server.mjs';
const server = createDemoServer({ apiUrl: 'http://127.0.0.1:8000', project: 'preview', envKey: 'preview-only', stateDir: '/tmp/m3-state', binary: 'unavailable', childEnv: {}, demoUrl: 'http://localhost:3000' });
await new Promise(resolve => server.listen(3000, '0.0.0.0', resolve));
const round = process.argv[2] || 'r1';
await mkdir('shots', { recursive: true });
const browser = await chromium.launch({ headless: true });
for (const [tag, width, height] of [['d',1440,900],['m',390,844]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => requests.push(r.url()));
  const shot = async (name, fullPage = false) => page.screenshot({ path: `shots/m3-${round}-${tag}-${name}.png`, fullPage });
  await page.goto('http://localhost:3000/?mock=1');
  await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile:not(.cr-skeleton)').length === 12);
  await page.evaluate(() => document.fonts.ready);
  await shot('fold');
  await shot('initial', true);
  const click = async pattern => {
    await page.getByRole('button', { name: pattern }).first().click();
    await page.waitForTimeout(900);
  };
  await click(/Simulate customer fix/);
  assert.equal(await page.locator('.cr-preview--broken').count(), 3);
  assert.equal(await page.locator('.cr-preview--recover').count(), 1);
  await shot('only');
  await click(/Clear preview/);
  await click(/Simulate global off/);
  assert.equal(await page.locator('.cr-preview--lost').count(), 8);
  await shot('everyone');
  await click(/Find the broken cohort/);
  assert.equal(await page.locator('.cr-preview--recover').count(), 4);
  await shot('plan');
  await page.getByRole('button', { name: 'Approve & apply', exact: true }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot('before-click');
  await page.getByRole('button', { name: 'Approve & apply', exact: true }).click();
  await shot('approve');
  await page.waitForTimeout(1500);
  await shot('approve-1500');
  const flipBounds = await page.locator('.cr-customer-tile').evaluateAll(tiles => tiles.slice(0,4).map(tile => ({ top: tile.getBoundingClientRect().top, bottom: tile.getBoundingClientRect().bottom })));
  assert.ok(flipBounds.every(rect => rect.top >= 65 && rect.bottom <= height), 'the four changing tiles must be visible');
  await page.waitForFunction(() => document.querySelector('.cr-cohort-count').textContent.includes('0 broken'));
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('.cr-customer-tile--rescued').count(), 4);
  assert.match(await page.locator('#cr-hero-title').innerText(), /Four are safe again/);
  assert.match(await page.locator('.cr-receipt').innerText(), /12\/12 exports OK/);
  await shot('after');
  await shot('after-full', true);
  await click(/too broad/);
  assert.equal(await page.locator('.cr-preview--touched').count(), 4);
  await shot('broad');
  await page.locator('.cr-judges summary').click();
  await page.locator('.cr-judges').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.cr-token-card').count(), 0);
  await shot('judges', true);
  const dimensions = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewport: innerWidth, fonts: [...document.fonts].map(f => ({ family:f.family,status:f.status })) }));
  assert.equal(dimensions.scrollWidth, width, 'horizontal overflow');
  assert.ok(requests.every(url => url.startsWith('http://localhost:3000/')), 'external resource request');
  assert.deepEqual(errors, [], 'browser errors');
  await page.getByRole('button', { name: /Reset story/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile--failing').length === 4 && !document.querySelector('.cr-operation'));
  assert.equal(await page.locator('.cr-preview-toolbar').count(), 0);
  assert.equal(await page.locator('.cr-receipt').count(), 0);
  console.log(round, tag, JSON.stringify(dimensions), 'checks passed');
  await page.close();
}
// Browser integration: exercise the real HTTP adapter without a Flagsmith host.
const samples = {};
for (const name of ['state-before','state-after','customers','plan','apply','incident','plan-broad']) {
  samples[name] = JSON.parse(await readFile(`ui-v0/src/samples/${name}.json`, 'utf8'));
}
let failState = true, failApply = true, didApply = false, applyStarted = false;
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
await page.route('**/api/**', async route => {
  const path = new URL(route.request().url()).pathname;
  const send = (body, status = 200) => route.fulfill({ status, contentType:'application/json', body:JSON.stringify(body) });
  if (path === '/api/customers') return send(samples.customers);
  if (path === '/api/state') {
    await new Promise(resolve => setTimeout(resolve, 500));
    return failState ? send({message:'Flagsmith test host unavailable'},503) : send(didApply ? samples['state-after'] : samples['state-before']);
  }
  if (path === '/api/bench') return send({results:[{case:'recorded test benchmark',skill:100,baseline:200}]});
  if (path === '/api/incident') return send(didApply ? samples.incident : {incident:null});
  if (path === '/api/plan') return send(samples.plan);
  if (path === '/api/plan-broad') return send(samples['plan-broad'],409);
  if (path === '/api/apply') {
    assert.equal(route.request().postDataJSON().approvedBy,'Mai');
    applyStarted = true;
    await new Promise(resolve => setTimeout(resolve, 650));
    if (failApply) return send({code:6,message:'ROLLED_BACK: post-check failed'},409);
    didApply = true; return send(samples.apply);
  }
  throw new Error('Unexpected browser test request '+path);
});
await page.goto('http://localhost:3000/');
assert.equal(await page.locator('.cr-skeleton').count(),12);
await page.getByText('Flagsmith unreachable').waitFor();
assert.match(await page.locator('#cr-hero-title').innerText(), /Status unavailable/);
assert.equal(await page.getByRole('button',{name:/Simulate customer fix/}).isDisabled(), true);
failState = false;
await page.getByRole('button',{name:/Reload customer status/}).click();
await page.getByText('Flagsmith connected').waitFor();
await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile--failing').length === 4);
await page.getByRole('button',{name:/Find the broken cohort/}).click();
await page.getByRole('button',{name:'Approve & apply',exact:true}).waitFor();
await page.getByRole('button',{name:/too broad/}).click();
await page.waitForFunction(() => document.querySelectorAll('.cr-preview--touched').length === 4);
assert.equal(await page.getByRole('button',{name:'Approve & apply',exact:true}).count(),0,'blocked broad invalidates earlier plan');
await page.getByRole('button',{name:/Find the broken cohort/}).click();
await page.getByRole('button',{name:'Approve & apply',exact:true}).click();
await page.getByText('ROLLED_BACK: post-check failed',{exact:true}).waitFor();
await page.waitForFunction(() => !document.querySelector('.cr-operation'));
assert.equal(await page.locator('.cr-customer-tile--rescued').count(),0,'failed apply must not flip tiles');
assert.equal(await page.locator('.cr-receipt').count(),0);
assert.equal(await page.getByRole('button',{name:'Approve & apply',exact:true}).count(),0);
failApply = false; applyStarted = false;
await page.getByRole('button',{name:/Find the broken cohort/}).click();
await page.getByRole('button',{name:'Approve & apply',exact:true}).click();
while (!applyStarted) await page.waitForTimeout(50);
await page.waitForTimeout(200);
assert.equal(await page.locator('.cr-customer-tile--failing').count(),4,'no animation before apply response');
await page.waitForFunction(() => document.querySelectorAll('.cr-customer-tile--rescued').length === 4);
await page.locator('.cr-judges summary').click();
assert.match(await page.locator('.cr-token-card').innerText(), /recorded test benchmark/);
console.log(round, 'HTTP adapter browser checks passed: loading, unreachable, retry, blocked invalidation, rollback, no early flips, reduced motion, measured bench');
await page.close();
// Side-by-side sheets: v0 on the left, M3 on the right.
for (const comparisonRound of [...new Set(['r1', 'r2', round])]) {
try { await access(`shots/m3-${comparisonRound}-d-fold.png`); } catch { continue; }
for (const [tag, name, ref, width, height] of [
  ['d','fold','d-0-fold.png',1440,900],
  ['d','approve','d-3-mid-apply.png',1440,900],
  ['d','approve-1500','d-3-mid-apply.png',1440,900],
  ['d','after-full','d-4-after.png',1440,900],
  ['d','only','d-2b-sims.png',1440,900],
  ['d','broad','d-5-broad.png',1440,900],
  ['d','judges','d-6-judges.png',1440,900],
  ['m','fold','m-0-fold.png',390,844],
  ['m','approve-1500','m-3-mid-apply.png',390,844],
  ['m','after-full','m-4-after.png',390,844],
  ['m','only','m-2b-sims.png',390,844],
  ['m','broad','m-5-broad.png',390,844],
  ['m','judges','m-6-judges.png',390,844],
]) {
  try { await access('shots/v0-ref/'+ref); } catch { continue; }
  const page = await browser.newPage({ viewport: { width: tag === 'd' ? 1440 : 800, height: tag === 'd' ? 480 : 890 } });
  const source = async path => `data:image/png;base64,${(await readFile(path)).toString('base64')}`;
  await page.setContent(`<body style="margin:0;background:#242934;color:white;font:14px sans-serif"><div style="display:flex;gap:12px"><div><p>v0 reference</p><img style="width:${tag === 'd' ? 714 : 390}px" src="${await source('shots/v0-ref/'+ref)}"></div><div><p>M3 ${comparisonRound} · ${name}</p><img style="width:${tag === 'd' ? 714 : 390}px" src="${await source(`shots/m3-${comparisonRound}-${tag}-${name}.png`)}"></div></div>`);
  await page.screenshot({ path:`shots/m3-${comparisonRound}-compare-${tag}-${name}.png`, fullPage:true });
  await page.close();
}
}
await browser.close();
server.closeAllConnections();
await new Promise(resolve => server.close(resolve));

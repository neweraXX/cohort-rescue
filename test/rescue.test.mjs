import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import http from 'node:http';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { buildPlan, inventoryHash, compareGroups, rulesFor } from '../skills/cohort-rescue/scripts/lib.mjs';
import { config } from '../skills/cohort-rescue/scripts/flagsmith.mjs';
import { createDemoServer } from '../demo/server.mjs';
import { loadScenario } from '../bin/scenarios.mjs';

const exec = promisify(execFile);
const rescue = resolve('skills/cohort-rescue/scripts/rescue.mjs');
const fixtures = JSON.parse(await readFile('fixtures/customers.json', 'utf8'));

async function setup(t, { scenario = 'default', demoFault = '', live = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'cohort-rescue-'));
  const statePath = join(dir, 'fake.json');
  const fixture = await loadScenario(scenario);
  const initial = {
    enabled: true, segments: [], identityOverrides: {}, calls: [],
    customers: fixture.customers.map((c, i) => ({
      id: i + 1, identifier: c.identifier,
      traits: Object.fromEntries(fixture.seedTraits.map(key => [key, c[key]])),
    })),
  };
  await writeFile(statePath, JSON.stringify(initial));
  const read = async () => JSON.parse(await readFile(statePath, 'utf8'));
  const change = async fn => { const state = await read(); fn(state); await writeFile(statePath, JSON.stringify(state)); };
  const probeServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const state = await read();
    let active = fixture;
    try { active = await loadScenario(JSON.parse(await readFile(join(dir, 'scenario.json'), 'utf8')).name); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const identifier = url.searchParams.get('user') || url.searchParams.get('identifier');
    const c = state.customers.find(c => c.identifier === identifier);
    const segment = state.segments.find(s => s.disabled && c?.traits[s.rule.key] === s.rule.value);
    const enabled = Object.hasOwn(state.identityOverrides, identifier) ? state.identityOverrides[identifier] : segment ? false : state.enabled;
    if (url.pathname === '/api/v1/identities/') {
      if (state.sdkUnavailable) { res.writeHead(503); return res.end(); }
      assert.equal(req.headers['x-environment-key'], 'test-env');
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ flags: [{ feature: { name: 'csv_export_v2' }, enabled }] }));
    }
    if (active.customers.find(customer => customer.identifier === identifier)?.schema === 'v1' && (enabled || state.postCheckFailure)) {
      res.writeHead(500); return res.end('Legacy schema error');
    }
    res.writeHead(200, { 'X-Exporter': enabled ? 'v2' : 'v1' });
    res.end('csv');
  });
  probeServer.listen(0, '127.0.0.1');
  await once(probeServer, 'listening');
  const env = {
    ...process.env, FLAGSMITH_BIN: resolve('test/fake-flagsmith.mjs'),
    FAKE_FS_STATE: statePath, FLAGSMITH_PROJECT: 'Ledgerly', FLAGSMITH_ENVIRONMENT: 'test-env',
    FLAGSMITH_API_URL: 'http://fake-host:8000', FS_ADMIN_KEY: 'test-admin',
    STATE_DIR: dir, DEMO_PUBLIC_URL: `http://127.0.0.1:${probeServer.address().port}`,
    SCENARIO: scenario, DEMO_FAULT: demoFault,
    ...(live ? { DEMO_MODE: 'live', PLAN_SIGNING_SECRET: 'fake-signing-secret' } : {}),
  };
  const runFile = async (file, args, override = {}) => {
    try {
      const result = await exec(process.execPath, [file, ...args], { env: { ...env, ...override }, timeout: 60_000 });
      return { code: 0, ...result };
    } catch (error) {
      if (typeof error.code !== 'number') throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  const run = (...args) => runFile(rescue, args);
  const planPath = join(dir, 'plan.json');
  const plan = (...extra) => run('plan', '--flag', 'csv_export_v2', '--report', 'an', '--out', planPath, ...extra);
  const startDemo = async (overrides = {}) => {
    const cfg = config({ ...env, FLAGSMITH_API_URL: env.DEMO_PUBLIC_URL, ...overrides });
    const server = createDemoServer(cfg);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cfg.demoUrl = env.DEMO_PUBLIC_URL = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    return {
      cfg,
      get: path => fetch(cfg.demoUrl + path),
      api: async (path, data = {}) => {
        const response = await fetch(cfg.demoUrl + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        });
        return { status: response.status, data: await response.json() };
      },
    };
  };
  t.after(async () => {
    probeServer.closeAllConnections();
    await new Promise(resolve => probeServer.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  return { dir, env, read, change, run, runFile, planPath, plan, startDemo };
}

test('live reset ignores local plans, removes demo segments on page two and preserves other overrides', async t => {
  const x = await setup(t, { live: true });
  await writeFile(x.planPath, 'invalid JSON must not be read');
  await x.change(state => {
    state.segmentPageSize = 1;
    state.segments = [
      { id: 90, name: 'unrelated', disabled: true, rule: { key: 'none', value: 'x' } },
      { id: 91, name: 'incident-csv_export_v2-1000000000000-owned', disabled: true, featureSpecific: true, rule: { key: 'plan', value: 'legacy' } },
      { id: 92, name: 'incident-another-flag-1000000000000-owned', disabled: true, rule: { key: 'none', value: 'x' } },
    ];
    state.identityOverrides.binh = true;
  });
  const { api } = await x.startDemo();
  const result = await api('/api/reset');
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.removedSegments, 1);
  const state = await x.read();
  assert.deepEqual(state.segments.map(s => s.id), [90, 92]);
  assert.equal(state.identityOverrides.binh, true);
  assert.equal(state.enabled, true);
});

test('live seed requires token; POST rate limit and foreign Origin are enforced', async t => {
  const x = await setup(t, { live: true });
  const { cfg, api } = await x.startDemo();
  assert.equal((await api('/api/admin/seed')).status, 403);
  const post = headers => fetch(cfg.demoUrl + '/api/admin/seed', { method: 'POST', headers });
  assert.equal((await post({ 'x-seed-token': 'wrong' })).status, 403);
  assert.equal((await post({ Origin: 'https://foreign.invalid' })).status, 403);
  await x.change(state => { state.features = []; });
  const seeded = await post({ 'x-seed-token': 'fake-signing-secret' });
  assert.equal(seeded.status, 200, await seeded.text());
  assert.equal((await x.read()).features[0].name, 'csv_export_v2');
  for (let i = 0; i < 27; i++) assert.equal((await api('/api/unknown')).status, 404);
  assert.equal((await api('/api/unknown')).status, 429);
});

test('live signed plan applies on a fresh instance, returns incident and still detects drift', async t => {
  const x = await setup(t, { live: true });
  const first = await x.startDemo();
  const planned = await first.api('/api/plan');
  assert.equal(planned.status, 200, JSON.stringify(planned.data));
  const { signature, ...plan } = planned.data;
  // Losing all /tmp artifacts and handler state must not lose the client's approval.
  await rm(x.planPath);
  const second = await x.startDemo({ FLAGSMITH_API_URL: first.cfg.apiUrl });
  assert.equal((await second.api('/api/apply', { approvedBy: 'Mai', plan, signature: '0'.repeat(64) })).status, 400);
  assert.equal((await second.api('/api/apply', { approvedBy: 'Mai', plan: { ...plan, rule: { key: 'plan', value: 'pro' } }, signature })).status, 400);
  const applied = await second.api('/api/apply', { approvedBy: 'Mai', plan, signature });
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  assert.equal(applied.data.status, 'applied');
  assert.match(applied.data.incident.markdown, /Approved by: Mai/);
  const third = await x.startDemo({ FLAGSMITH_API_URL: first.cfg.apiUrl });
  assert.equal((await (await third.get('/api/incident')).json()).incident, null);
  assert.equal((await second.api('/api/reset')).status, 200);
  await x.change(state => { state.customers[0].traits.plan = 'pro'; });
  const drift = await third.api('/api/apply', { approvedBy: 'Mai', plan, signature });
  assert.equal(drift.data.code, 5, JSON.stringify(drift.data));
});

test('live scenario survives missing files and state auto-resets expired rescues', async t => {
  const x = await setup(t, { live: true });
  const first = await x.startDemo();
  assert.equal((await first.api('/api/scenario', { name: 'migrated' })).status, 200);
  await assert.rejects(readFile(join(x.dir, 'scenario.json')), { code: 'ENOENT' });
  const second = await x.startDemo({ FLAGSMITH_API_URL: first.cfg.apiUrl });
  assert.equal((await (await second.get('/api/customers')).json()).length, 13);
  assert.deepEqual((await second.api('/api/plan')).data.rule, { key: 'schema', value: 'v1' });
  assert.equal((await second.api('/api/scenario', { name: 'noisy' })).status, 200);
  assert.match((await second.api('/api/plan')).data.message, /healthy \(quan\)/);
  await x.change(state => {
    state.segmentPageSize = 1;
    state.segments = [{ id: 50, name: 'unrelated', rule: { key: 'x', value: 'y' } },
      { id: 51, name: `incident-csv_export_v2-${Date.now() - 600_001}-token`, disabled: true, rule: { key: 'plan', value: 'legacy' } }];
  });
  const response = await second.get('/api/state');
  const state = await response.json();
  assert.equal(response.status, 200, JSON.stringify(state));
  assert.equal(state.mode, 'live');
  assert.equal(state.busy, false);
  assert.deepEqual((await x.read()).segments.map(s => s.id), [50]);
  assert.equal((await second.api('/api/reset')).data.scenario, 'noisy');
});

test('pure rules cover exactly 4/4 failures and 0/8 controls; stable inventory hash', async t => {
  const x = await setup(t);
  const result = await x.run('inventory', '--flag', 'csv_export_v2', '--json');
  assert.equal(result.code, 0, result.stderr);
  const before = JSON.parse(result.stdout);
  const plan = buildPlan(before, { report: 'an' });
  assert.deepEqual(plan.rule, { key: 'plan', value: 'legacy' });
  assert.deepEqual(compareGroups(before, plan.rule), { covered: ['an', 'chi', 'giang', 'hoa'], touched: [] });
  assert.equal(plan.controls.length, 8);
  assert.equal(rulesFor(plan.rule).rules[0].conditions[0].operator, 'EQUAL');
  const shuffled = structuredClone(before);
  shuffled.customers.reverse();
  assert.equal(inventoryHash(before), inventoryHash(shuffled));
  shuffled.customers[0].traits.extra = true;
  assert.notEqual(inventoryHash(before), inventoryHash(shuffled));
  const noRule = structuredClone(before);
  noRule.customers.forEach(c => { c.traits = { common: 'same' }; });
  assert.throws(() => buildPlan(noRule, { report: 'an' }), error => error.code === 4 && /no safe/.test(error.message));
  const wrongExporter = structuredClone(before);
  wrongExporter.customers.find(c => c.identifier === 'binh').probe.exporter = 'v1';
  assert.throws(() => buildPlan(wrongExporter, { report: 'an' }), error => error.code === 4 && /inconsistent/.test(error.message));
  const state = await x.read();
  assert.ok(state.calls.every(c => c.adminForwarded));
  assert.equal(state.calls.filter(c => c.args[1]?.includes('?page=')).length, 2);
});

test('plan does read-only consistency re-check for every identity and requires human approval', async t => {
  const x = await setup(t);
  const result = await x.plan();
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /APPROVAL REQUIRED/);
  const state = await x.read();
  assert.equal(state.calls.filter(c => c.args[0] === 'eval' && c.args.includes('--trait')).length, 12);
  assert.ok(state.calls.every(c => !c.write));
  const missingApprover = await x.run('apply', '--plan', x.planPath);
  assert.equal(missingApprover.code, 2);
  assert.equal((await x.read()).segments.length, 0);
});

test('default fixture remains the original twelve customers with explicit ledger schemas', async () => {
  const scenario = await loadScenario('default');
  assert.deepEqual(scenario.customers, fixtures);
  assert.equal(fixtures.length, 12);
  assert.equal(fixtures.filter(c => c.schema === 'v1').length, 4);
  assert.deepEqual(scenario.seedTraits, ['plan', 'schema']);
});

test('migrated rejects plan=legacy and chooses schema=v1: 4/4 failures, 0/9 healthy', async t => {
  const x = await setup(t, { scenario: 'migrated' });
  const result = await x.plan('--json');
  assert.equal(result.code, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.deepEqual(plan.rule, { key: 'schema', value: 'v1' });
  assert.deepEqual(plan.changes, ['an', 'chi', 'giang', 'hoa']);
  assert.equal(plan.controls.length, 9);
  assert.ok(plan.controls.some(c => c.identifier === 'quan' && c.exporter === 'v2'));
  assert.deepEqual(compareGroups(plan.before, { key: 'plan', value: 'legacy' }).touched, ['quan']);
  assert.deepEqual(compareGroups(plan.before, plan.rule).touched, []);
  assert.ok((await x.read()).calls.every(c => !c.write));
  const applied = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Test operator', '--json');
  assert.equal(applied.code, 0, applied.stderr);
  assert.equal(JSON.parse(applied.stdout).after.customers.filter(c => c.probe.exporter === 'v2').length, 9);
});

test('noisy STOP exit 4 names best unsafe candidate and quan; no writes or plan file', async t => {
  const x = await setup(t, { scenario: 'noisy' });
  const expected = 'STOP: no safe single-trait rule — plan=legacy would touch 1 healthy (quan); ask an operator';
  const result = await x.plan();
  assert.equal(result.code, 4);
  assert.equal(result.stderr.trim(), expected);
  const json = await x.plan('--json');
  assert.equal(json.code, 4);
  assert.deepEqual(JSON.parse(json.stdout), { code: 4, message: expected });
  assert.ok((await x.read()).customers.every(c => !Object.hasOwn(c.traits, 'schema')));
  assert.ok((await x.read()).calls.every(c => !c.write));
  assert.ok(!(await readdir(x.dir)).includes('plan.json'));
});

test('STOP diagnostic ranks only candidates covering all failures, then fewest healthy matches', async t => {
  const x = await setup(t, { scenario: 'noisy' });
  const before = JSON.parse((await x.run('inventory', '--flag', 'csv_export_v2', '--json')).stdout);
  before.customers.forEach(c => { c.traits.aaa = 'shared'; });
  before.customers[0].traits.onlyOneFailure = 'yes';
  assert.throws(() => buildPlan(before, { report: 'an' }), error => error.code === 4 && /plan=legacy would touch 1 healthy \(quan\)/.test(error.message));
  before.customers.forEach(c => { c.traits = { unique: c.identifier }; });
  assert.throws(() => buildPlan(before, { report: 'an' }), /no single-trait candidate covers all failures; ask an operator/);
});

test('DEMO_FAULT=postcheck makes a healthy control fail after override; CLI exits 6 and cleans Flagsmith', async t => {
  const x = await setup(t, { demoFault: 'postcheck' });
  const { get } = await x.startDemo();
  assert.equal((await get('/export?user=binh')).status, 200);
  assert.equal((await x.plan()).code, 0);
  const result = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Test operator');
  assert.equal(result.code, 6, result.stderr);
  assert.match(result.stderr, /ROLLED_BACK: post-check failed/);
  const state = await x.read();
  assert.equal(state.segments.length, 0);
  assert.equal(state.enabled, true);
  assert.deepEqual(state.identityOverrides, {});
  const rolledBack = JSON.parse(await readFile(x.planPath, 'utf8'));
  assert.equal(rolledBack.status, 'rolled-back');
  assert.equal(rolledBack.automaticRollback, true);
  assert.ok(state.calls.some(c => c.args[0] === 'flag' && c.args[1] === 'delete'));
  assert.ok(state.calls.some(c => c.args[0] === 'segment' && c.args[1] === 'delete'));
  assert.equal((await get('/export?user=binh')).status, 200);
  assert.equal((await get('/export?user=an')).status, 500);
});

test('scenario API switches live fixtures and traits, removes quan, and invalidates pending approval', async t => {
  const x = await setup(t);
  const { get, api } = await x.startDemo();
  assert.equal((await api('/api/scenario', {})).status, 400);
  assert.equal((await api('/api/scenario', { name: '../customers' })).status, 400);
  assert.ok((await x.read()).calls.every(c => !c.write));
  assert.equal((await api('/api/plan')).status, 200);
  assert.equal((await api('/api/scenario', { name: 'migrated' })).status, 200);
  assert.equal((await api('/api/apply', { approvedBy: 'Test operator' })).data.code, 4);
  const migrated = await get('/api/customers').then(r => r.json());
  assert.equal(migrated.length, 13);
  assert.deepEqual(migrated.find(c => c.identifier === 'quan'), { identifier: 'quan', name: 'Quan Mai', plan: 'legacy', schema: 'v2' });
  assert.equal((await get('/export?user=quan')).headers.get('x-exporter'), 'v2');
  assert.deepEqual(await get('/export?user=an').then(r => r.json()), { error: 'Legacy ledger schema v1 is not supported by CSV v2' });
  const simulation = await api('/api/simulate', { mode: 'only-reporter' });
  assert.deepEqual(simulation.data.stillFailing, ['chi', 'giang', 'hoa']);
  assert.equal(simulation.data.customers.find(c => c.identifier === 'quan').status, 200);
  assert.deepEqual((await api('/api/plan')).data.rule, { key: 'schema', value: 'v1' });
  assert.equal((await api('/api/scenario', { name: 'noisy' })).status, 200);
  assert.ok((await x.read()).customers.every(c => !Object.hasOwn(c.traits, 'schema')));
  assert.match((await api('/api/plan')).data.message, /plan=legacy would touch 1 healthy \(quan\)/);
  assert.equal((await api('/api/reset')).data.scenario, 'noisy');
  assert.equal((await get('/api/customers').then(r => r.json())).length, 13);
  // Env still says default: persisted selection must win for all HTTP reads/reset.
  assert.deepEqual(JSON.parse(await readFile(join(x.dir, 'scenario.json'), 'utf8')), { name: 'noisy' });
  assert.equal((await api('/api/scenario', { name: 'default' })).status, 200);
  assert.equal((await get('/api/customers').then(r => r.json())).length, 12);
  assert.equal((await get('/export?user=quan')).status, 404);
  assert.equal((await x.read()).customers.some(c => c.identifier === 'quan'), false);
  assert.ok((await x.read()).customers.every(c => ['v1', 'v2'].includes(c.traits.schema)));
  assert.deepEqual((await api('/api/plan')).data.rule, { key: 'plan', value: 'legacy' });
});

test('seed/reset accept SCENARIO and remove schema traits when switching migrated → noisy → default', async t => {
  const x = await setup(t);
  assert.equal((await x.runFile(resolve('bin/seed.mjs'), [], { SCENARIO: 'migrated' })).code, 0);
  assert.equal((await x.read()).customers.length, 13);
  await x.change(state => { state.customers.forEach(c => { c.traits.stale = 'from-an-older-demo'; }); });
  assert.equal((await x.runFile(resolve('bin/reset.mjs'), [], { SCENARIO: 'noisy' })).code, 0);
  assert.equal((await x.read()).customers.length, 13);
  assert.ok((await x.read()).customers.every(c => Object.keys(c.traits).join(',') === 'plan'));
  assert.equal((await x.plan()).code, 4);
  assert.equal((await x.runFile(resolve('bin/reset.mjs'), [], { SCENARIO: 'default' })).code, 0);
  assert.equal((await x.read()).customers.length, 12);
  assert.equal((await x.plan()).code, 0);
  assert.ok((await x.read()).calls.filter(c => c.args.includes('DELETE')).every(c => c.write));
});

test('--rule plan=pro is BLOCKED exit 3 and never writes or saves a plan', async t => {
  const x = await setup(t);
  const result = await x.plan('--rule', 'plan=pro', '--json');
  assert.equal(result.code, 3, result.stderr);
  assert.match(JSON.parse(result.stdout).message, /BLOCKED: rule touches 4 healthy/);
  assert.ok((await x.read()).calls.every(c => !c.write));
  assert.ok(!(await readdir(x.dir)).includes('plan.json'));
});

test('existing identity override and a rule missing failures STOP exit 4', async t => {
  const x = await setup(t);
  await x.change(state => { state.identityOverrides.binh = true; });
  const override = await x.plan();
  assert.equal(override.code, 4);
  assert.match(override.stderr, /identity override/);
  await x.change(state => { state.identityOverrides = {}; });
  const missing = await x.plan('--rule', 'missing=value');
  assert.equal(missing.code, 4);
  assert.match(missing.stderr, /misses failing/);
});

test('drift returns exit 5 before the first write', async t => {
  const x = await setup(t);
  assert.equal((await x.plan()).code, 0);
  await x.change(state => { state.customers[0].traits.region = 'new'; });
  const result = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai');
  assert.equal(result.code, 5, result.stderr);
  assert.match(result.stderr, /DRIFT/);
  assert.ok((await x.read()).calls.every(c => !c.write));
});

test('successful apply verifies 12 exports, records incident; rollback is repeatable', async t => {
  const x = await setup(t);
  assert.equal((await x.plan()).code, 0);
  const result = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai', '--json');
  assert.equal(result.code, 0, result.stderr);
  const applied = JSON.parse(result.stdout);
  assert.equal(applied.status, 'applied');
  assert.equal(applied.after.customers.filter(c => c.probe.status === 200).length, 12);
  assert.equal(applied.after.customers.filter(c => c.probe.exporter === 'v2').length, 8);
  const noteName = (await readdir(x.dir)).find(n => n.endsWith('.md'));
  assert.match(await readFile(join(x.dir, noteName), 'utf8'), /Approved by: Mai/);
  assert.equal((await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai')).code, 4);
  assert.equal((await x.run('rollback', '--plan', x.planPath)).code, 0);
  assert.equal((await x.run('rollback', '--plan', x.planPath)).code, 0);
  assert.equal((await x.read()).segments.length, 0);
  const baseline = await x.run('inventory', '--flag', 'csv_export_v2', '--json');
  assert.equal(JSON.parse(baseline.stdout).customers.filter(c => c.probe.status === 500).length, 4);
});

test('incorrect post-check automatically rolls back and exits 6', async t => {
  const x = await setup(t);
  await x.change(state => { state.postCheckFailure = true; });
  assert.equal((await x.plan()).code, 0);
  const result = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai');
  assert.equal(result.code, 6, result.stderr);
  assert.match(result.stderr, /ROLLED_BACK/);
  const state = await x.read();
  assert.equal(state.segments.length, 0);
  assert.equal(state.enabled, true);
  assert.equal(JSON.parse(await readFile(x.planPath, 'utf8')).status, 'rolled-back');
  assert.ok(state.calls.some(c => c.args[0] === 'flag' && c.args[1] === 'delete'));
  assert.ok(state.calls.some(c => c.args[0] === 'segment' && c.args[1] === 'delete'));
});

test('lost write response rolls back; interrupted rollback stops and can be retried', async t => {
  const x = await setup(t);
  assert.equal((await x.plan()).code, 0);
  await x.change(state => { state.failOnce = 'flag update'; });
  const lost = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai');
  assert.equal(lost.code, 6, lost.stderr);
  assert.equal((await x.read()).segments.length, 0);
  assert.equal((await x.plan()).code, 0);
  await x.change(state => { state.postCheckFailure = true; state.failOnce = 'flag delete'; });
  const interrupted = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai');
  assert.equal(interrupted.code, 4, interrupted.stderr);
  assert.match(interrupted.stderr, /rollback incomplete/);
  assert.equal(JSON.parse(await readFile(x.planPath, 'utf8')).status, 'rollback-unverified');
  assert.equal((await x.run('rollback', '--plan', x.planPath)).code, 0);
  assert.equal((await x.read()).segments.length, 0);
});

test('paginated segments on later pages are resolved, deleted by saved ID and verified absent', async t => {
  const x = await setup(t);
  await x.change(state => {
    state.segmentPageSize = 1;
    state.segments = [1, 2].map(id => ({ id, name: `unrelated-${id}`, featureSpecific: true }));
  });
  assert.equal((await x.plan()).code, 0);
  const applied = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai', '--json');
  assert.equal(applied.code, 0, applied.stderr);
  const id = JSON.parse(applied.stdout).resource.id;
  await x.change(state => { state.calls = []; });
  const rollback = await x.run('rollback', '--plan', x.planPath);
  assert.equal(rollback.code, 0, rollback.stderr);
  const state = await x.read();
  assert.deepEqual(state.segments.map(s => s.id), [1, 2]);
  const deleted = state.calls.findIndex(c => c.args[0] === 'segment' && c.args[1] === 'delete');
  assert.equal(state.calls[deleted].args[2], String(id));
  assert.ok(state.calls.slice(0, deleted).some(c => c.args[1]?.includes('page=3')));
  assert.ok(state.calls.slice(deleted + 1).some(c => c.args[1]?.includes('page=2')));
  assert.equal(JSON.parse(await readFile(x.planPath, 'utf8')).status, 'rolled-back');
});

for (const fault of ['silentDeleteFailure', 'failVerification']) {
  test(`rollback refuses success when ${fault}`, async t => {
    const x = await setup(t);
    assert.equal((await x.plan()).code, 0);
    assert.equal((await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai')).code, 0);
    await x.change(state => { state[fault] = true; });
    const result = await x.run('rollback', '--plan', x.planPath);
    assert.equal(result.code, 4, result.stderr);
    assert.match(result.stderr, /STOP: rollback not verified;/);
    assert.equal(JSON.parse(await readFile(x.planPath, 'utf8')).status, 'rollback-unverified');
  });
}

test('an old rolled-back journal is reverified before reporting success', async t => {
  const x = await setup(t);
  assert.equal((await x.plan()).code, 0);
  assert.equal((await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai')).code, 0);
  const plan = JSON.parse(await readFile(x.planPath, 'utf8'));
  plan.status = 'rolled-back'; // A journal produced by the previous pagination bug.
  await writeFile(x.planPath, JSON.stringify(plan));
  await x.change(state => { state.silentDeleteFailure = true; });
  const result = await x.run('rollback', '--plan', x.planPath);
  assert.equal(result.code, 4, result.stderr);
  assert.match(result.stderr, /rollback not verified/);
  assert.equal(JSON.parse(await readFile(x.planPath, 'utf8')).status, 'rollback-unverified');
});

test('automatic rollback journals unverified status when delete silently fails', async t => {
  const x = await setup(t);
  assert.equal((await x.plan()).code, 0);
  await x.change(state => { state.postCheckFailure = state.silentDeleteFailure = true; });
  const result = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai');
  assert.equal(result.code, 4, result.stderr);
  assert.match(result.stderr, /STOP: rollback incomplete/);
  assert.equal(JSON.parse(await readFile(x.planPath, 'utf8')).status, 'rollback-unverified');
  assert.equal((await x.read()).segments.length, 1);
});

test('lost segment-create response finds its owned resource on page two without a saved ID', async t => {
  const x = await setup(t);
  await x.change(state => {
    state.segmentPageSize = 1;
    state.segments = [{ id: 1, name: 'unrelated', featureSpecific: true }];
    state.failOnce = 'segment create';
  });
  assert.equal((await x.plan()).code, 0);
  const result = await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai');
  assert.equal(result.code, 6, result.stderr);
  assert.match(result.stderr, /ROLLED_BACK: apply failed/);
  assert.deepEqual((await x.read()).segments.map(s => s.name), ['unrelated']);
  const plan = JSON.parse(await readFile(x.planPath, 'utf8'));
  assert.equal(plan.resource.id, undefined);
  assert.equal(plan.status, 'rolled-back');
});

test('default output is <=8 lines on success and blocked; usage exits 2', async t => {
  const x = await setup(t);
  for (const result of [await x.run('inventory', '--flag', 'csv_export_v2'), await x.plan(), await x.plan('--rule', 'plan=pro')]) {
    assert.ok((result.stdout + result.stderr).trim().split('\n').length <= 8);
  }
  assert.equal((await x.run('oops')).code, 2);
  assert.equal((await x.run('inventory', '--flag')).code, 2);
});

test('seed bootstraps missing resources, is idempotent; reset preserves unrelated overrides', async t => {
  const x = await setup(t);
  await x.change(state => { state.customers = []; state.projects = []; state.features = []; state.environments = []; });
  for (let i = 0; i < 2; i++) {
    const result = await x.runFile(resolve('bin/seed.mjs'), [], { FLAGSMITH_ENVIRONMENT: '', FLAGSMITH_ORGANISATION: 'local' });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /FLAGSMITH_ENVIRONMENT=test-env/);
    assert.ok(!result.stdout.includes('test-admin'));
  }
  const seeded = await x.read();
  assert.equal(seeded.customers.length, 12);
  assert.equal(seeded.projects.length, 1);
  assert.equal(seeded.environments.length, 1);
  assert.equal(seeded.features.length, 1);
  assert.equal((await x.plan()).code, 0);
  assert.equal((await x.run('apply', '--plan', x.planPath, '--approved-by', 'Mai')).code, 0);
  await x.change(state => { state.identityOverrides.binh = true; state.segments.push({ id: 999, name: 'unrelated-segment' }); });
  for (let i = 0; i < 2; i++) assert.equal((await x.runFile(resolve('bin/reset.mjs'), [])).code, 0);
  const reset = await x.read();
  assert.deepEqual(reset.segments.map(s => s.name), ['unrelated-segment']);
  assert.equal(reset.identityOverrides.binh, true);
  assert.equal(reset.enabled, true);
});

test('agent-run endpoint reads recorded evidence and returns null when absent', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-run-'));
  const agentRunPath = join(dir, 'agent-run.json');
  const server = createDemoServer({ stateDir: dir, agentRunPath, childEnv: {} });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const get = () => fetch(`http://127.0.0.1:${server.address().port}/api/agent-run`);
  let response = await get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { agentRun: null });
  const agentRun = { date: '2026-11-27', model: 'recorded model', stats: { turns: 2, costUsd: 0.01, durationSec: 4 }, steps: [{ kind: 'result', text: 'verified' }] };
  await writeFile(agentRunPath, JSON.stringify(agentRun));
  response = await get();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { agentRun });
  await writeFile(agentRunPath, '{invalid');
  response = await get();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 4);
});

test('demo SDK export, simulation, blocked plan, approval, incident and reset', async t => {
  const x = await setup(t);
  const cfg = config({ ...x.env, FLAGSMITH_API_URL: x.env.DEMO_PUBLIC_URL });
  const server = createDemoServer(cfg);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cfg.demoUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const get = path => fetch(cfg.demoUrl + path);
  assert.equal((await get('/')).status, 200);
  const reactPage = await get('/').then(response => response.text());
  assert.match(reactPage, /id="root"/);
  assert.match(reactPage, /src="\/app.js"/);
  assert.match(await get('/classic/').then(response => response.text()), /id="customer-grid"/);
  for (const path of ['/app.js', '/app.css', '/fonts/manrope.woff2', '/classic/app.js', '/classic/styles.css', '/classic/mock-data.js', '/classic/samples/state-before.json']) {
    const asset = await get(path);
    assert.equal(asset.status, 200, path);
    assert.ok((await asset.arrayBuffer()).byteLength > 0, path);
  }
  const redirect = await fetch(cfg.demoUrl + '/classic?mock=1', { redirect: 'manual' });
  assert.match((await get('/fonts/manrope.woff2')).headers.get('content-type'), /font\/woff2/);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/classic/?mock=1');
  assert.equal((await get('/missing-file')).status, 404);
  assert.equal((await get('/classic/%2e%2e%2fserver.mjs')).status, 403);
  const customers = await get('/api/customers').then(response => response.json());
  assert.equal(customers.find(customer => customer.identifier === 'an').name, 'An Nguyen');
  let expectedBench = null;
  try { expectedBench = JSON.parse(await readFile(new URL('../bench/results.json', import.meta.url), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  assert.deepEqual(await get('/api/bench').then(response => response.json()), { results: expectedBench });
  assert.equal((await get('/export?user=an')).status, 500);
  assert.equal((await get('/export?user=binh')).headers.get('x-exporter'), 'v2');
  assert.equal((await get('/export?user=unknown')).status, 404);
  await x.change(state => { state.sdkUnavailable = true; });
  assert.equal((await get('/export?user=an')).status, 502);
  const unavailable = await fetch(cfg.demoUrl + '/api/plan', { method: 'POST' }).then(r => r.json());
  assert.equal(unavailable.code, 4);
  await x.change(state => { state.sdkUnavailable = false; });
  const api = async (path, data) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}` + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data ?? {}),
    });
    return { status: response.status, data: await response.json() };
  };
  const only = await api('/api/simulate', { mode: 'only-reporter' });
  assert.equal(only.status, 200);
  assert.deepEqual(only.data.stillFailing, ['chi', 'giang', 'hoa']);
  const off = await api('/api/simulate', { mode: 'all-off' });
  assert.equal(off.data.stillFailing.length, 0);
  assert.equal(off.data.lostV2.length, 8);
  assert.ok((await x.read()).calls.every(c => !c.write));
  assert.equal((await api('/api/plan-broad')).data.code, 3);
  assert.equal((await api('/api/apply', { approvedBy: 'Mai' })).data.code, 4);
  assert.equal((await api('/api/plan')).status, 200);
  assert.equal((await api('/api/apply', {})).status, 400);
  const changed = JSON.parse(await readFile(x.planPath, 'utf8'));
  changed.createdAt = 'changed-after-plan';
  await writeFile(x.planPath, JSON.stringify(changed));
  assert.equal((await api('/api/apply', { approvedBy: 'Mai' })).data.code, 4);
  assert.equal((await api('/api/plan')).status, 200);
  assert.equal((await api('/api/apply', { approvedBy: 'Mai' })).status, 200);
  const state = await fetch(`http://127.0.0.1:${server.address().port}/api/state`).then(r => r.json());
  assert.equal(state.customers.filter(c => c.probe.status === 200).length, 12);
  assert.equal(state.pendingPlan, false);
  const incident = await fetch(`http://127.0.0.1:${server.address().port}/api/incident`).then(r => r.json());
  assert.match(incident.incident.markdown, /Approved by: Mai/);
  assert.match(incident.incident.markdown, /flagsmith --yes segment create/);
  assert.match(incident.incident.markdown, /flagsmith --yes flag update/);
  // The guardrail scene follows apply in the story: it must still reject the
  // healthy Pro customers even though the reporter has already been rescued.
  const writesBeforeBroad = (await x.read()).calls.filter(call => call.write).length;
  const blockedAfter = await api('/api/plan-broad');
  assert.equal(blockedAfter.data.code, 3);
  assert.match(blockedAfter.data.message, /BLOCKED: rule touches 4 healthy/);
  assert.equal((await x.read()).calls.filter(call => call.write).length, writesBeforeBroad);
  assert.equal((await api('/api/reset')).status, 200);
});

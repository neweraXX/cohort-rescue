import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter, resetExpiredStory, signPlan, verifyPlan } from '../demo/live.mjs';
import { config } from '../skills/cohort-rescue/scripts/flagsmith.mjs';
import { readBatch } from '../skills/cohort-rescue/scripts/runtime.mjs';
import { createDemoHandler } from '../demo/server.mjs';
import { setTimeout } from 'node:timers/promises';
import { readFile, stat } from 'node:fs/promises';
import vercelHandler from '../api/index.mjs';

test('HMAC covers the complete canonical plan and rejects altered or missing signatures', () => {
  const plan = { rule: { value: 'legacy', key: 'plan' }, changes: ['an', 'chi'], status: 'planned' };
  const signature = signPlan(plan, 'fake-secret');
  assert.equal(verifyPlan({ status: 'planned', changes: ['an', 'chi'], rule: { key: 'plan', value: 'legacy' } }, signature, 'fake-secret'), true);
  for (const value of [null, {}, { ...plan, changes: ['an'] }, { ...plan, resource: { id: 1 } }]) {
    assert.equal(verifyPlan(value, signature, 'fake-secret'), false);
  }
  for (const sig of [undefined, '0', 'g'.repeat(64), signature + '00']) assert.equal(verifyPlan(plan, sig, 'fake-secret'), false);
  assert.equal(verifyPlan(plan, signature, 'other-secret'), false);
});

test('live config maps both CLI admin keys and the SDK edge setting', () => {
  const cfg = config({ FLAGSMITH_API_URL: 'https://api.flagsmith.com', FLAGSMITH_SDK_URL: 'https://edge.api.flagsmith.com',
    FS_ADMIN_KEY: 'fake-admin', FLAGSMITH_PROJECT: '123', FLAGSMITH_ENVIRONMENT: 'fake-env', DEMO_MODE: 'live', PLAN_SIGNING_SECRET: 'fake-secret' });
  assert.equal(cfg.childEnv.FLAGSMITH_API_KEY, 'fake-admin');
  assert.equal(cfg.childEnv.FLAGSMITH_API_KEY_api_flagsmith_com, 'fake-admin');
  assert.equal(cfg.childEnv.FLAGSMITH_SDK_API_URL, 'https://edge.api.flagsmith.com');
  assert.equal(cfg.mode, 'live');
});

test('rate limiter permits 30 POSTs per IP per ten-minute window', () => {
  let time = 0;
  const allow = createRateLimiter({ now: () => time });
  for (let i = 0; i < 30; i++) assert.equal(allow('a'), true);
  assert.equal(allow('a'), false);
  assert.equal(allow('b'), true);
  time = 599_999;
  assert.equal(allow('a'), false);
  time = 600_000;
  assert.equal(allow('a'), true);
});

test('auto-reset checks paginated incident timestamps and leaves recent/unrelated segments alone', async () => {
  const now = 1_800_000_000_000;
  let calls = 0;
  let resets = 0;
  const cfg = { apiUrl: 'http://fake-host:8000' };
  const cli = async args => {
    calls++;
    return args[0] === 'segment'
      ? { results: [{ name: 'other-segment' }], next: '/api/v1/projects/1/segments/?page=2' }
      : { results: [{ name: `incident-csv_export_v2-${now - 600_001}-token` }], next: null };
  };
  assert.equal(await resetExpiredStory(cfg, { now, cli, resetFn: async actual => { assert.equal(actual, cfg); resets++; } }), true);
  assert.equal(calls, 2);
  assert.equal(resets, 1);
  for (const name of [`incident-csv_export_v2-${now - 600_000}-token`, 'incident-no-timestamp', `other-${now - 900_000}-token`]) {
    assert.equal(await resetExpiredStory(cfg, { now, cli: async () => [{ name }], resetFn: async () => { throw new Error('must not reset'); } }), false);
  }
});

test('live reads bound concurrency and drain failures; local reads retain their order', async () => {
  for (const mode of ['local', 'live']) {
    let active = 0;
    let peak = 0;
    const values = await readBatch({ mode }, [1, 2, 3, 4, 5], async n => {
      active++;
      peak = Math.max(active, peak);
      await setTimeout(1);
      active--;
      return n * 2;
    });
    assert.deepEqual(values, [2, 4, 6, 8, 10]);
    assert.equal(peak, mode === 'live' ? 4 : 1);
  }
  const finished = [];
  await assert.rejects(readBatch({ mode: 'live' }, [1, 2, 3, 4, 5], async n => {
    if (n === 1) throw new Error('read failed');
    await setTimeout(1);
    finished.push(n);
  }), /read failed/);
  assert.deepEqual(finished, [2, 3, 4]);
});

test('Vercel handler accepts parsed bodies and rejects malformed JSON without remote calls', async () => {
  const handle = createDemoHandler({ mode: 'live', signingSecret: 'fake-secret', stateDir: '/tmp/live-unit', childEnv: {} });
  for (const body of [{ name: '../invalid' }, 'null', '[1]', '{', 'x'.repeat(16_385)]) {
    let status;
    let response;
    await handle({ method: 'POST', url: '/api/scenario', headers: { host: 'local' }, body }, {
      writeHead: code => { status = code; }, end: value => { response = JSON.parse(value); },
    });
    assert.equal(status, 400);
    assert.equal(response.code, 2);
  }
});

test('Vercel packages the official CLI as an ELF64 Linux x86_64 binary', async () => {
  const binary = await readFile('vercel-bin/flagsmith');
  assert.equal(binary.subarray(0, 4).toString('hex'), '7f454c46');
  assert.equal(binary[4], 2); // ELF64
  assert.equal(binary.readUInt16LE(18), 62); // EM_X86_64
  const vercel = JSON.parse(await readFile('vercel.json', 'utf8'));
  assert.equal(vercel.functions['api/index.mjs'].maxDuration, 60);
  assert.ok(vercel.functions['api/index.mjs'].includeFiles.includes('vercel-bin/flagsmith'));
  const fakeEnv = { FLAGSMITH_API_URL: 'http://127.0.0.1:1', FLAGSMITH_PROJECT: 'fake-project',
    FLAGSMITH_ENVIRONMENT: 'fake-env', DEMO_MODE: 'live', PLAN_SIGNING_SECRET: 'fake-secret' };
  const previous = Object.fromEntries(Object.keys(fakeEnv).map(key => [key, process.env[key]]));
  Object.assign(process.env, fakeEnv);
  try {
    let status;
    await vercelHandler({ method: 'POST', url: '/api/admin/seed', headers: { host: 'demo.local', 'x-seed-token': 'wrong' } }, {
      writeHead: code => { status = code; }, end: () => {},
    });
    assert.equal(status, 403);
    assert.ok((await stat('/tmp/cohort/flagsmith')).mode & 0o100);
    assert.equal((await readFile('/tmp/cohort/flagsmith')).equals(binary), true);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

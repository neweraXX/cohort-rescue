import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, mapCustomers, incidentEvidence } from '../ui-v0/src/api.js';

test('adapter maps real probe / exporter / enabled combinations without inventing a healthy state', async () => {
  const api = createApi(true);
  const directory = await api('/api/customers');
  const before = await api('/api/state');
  const mapped = mapCustomers(before, directory);
  assert.equal(mapped.filter(c => c.status === 'failing').length, 4);
  assert.equal(mapped.filter(c => c.status === 'healthy').length, 8);
  assert.equal(mapped.find(c => c.reported).name, 'An Nguyen');
  assert.equal(mapped.find(c => c.id === 'chi').plan, 'legacy');
  before.customers[0].probe = { status: 200, exporter: 'v1' };
  assert.equal(mapCustomers(before, directory)[0].status, 'unverified');
  before.customers[0].enabled = false;
  assert.equal(mapCustomers(before, directory)[0].status, 'rescued');
  before.customers[0].probe.status = 0;
  assert.equal(mapCustomers(before, directory)[0].status, 'unverified');
  assert.throws(() => mapCustomers({ customers: [] }, directory), /incomplete/);
});

test('captured API preserves approval, blocked-plan invalidation, reset and result shapes', async () => {
  const api = createApi(true);
  await assert.rejects(api('/api/apply', { approvedBy: 'Mai' }), /Generate/);
  const only = await api('/api/simulate', { mode: 'only-reporter' });
  assert.deepEqual(only.stillFailing, ['chi', 'giang', 'hoa']);
  const all = await api('/api/simulate', { mode: 'all-off' });
  assert.equal(all.lostV2.length, 8);
  await api('/api/plan', {});
  await assert.rejects(api('/api/plan-broad', {}), error => error.code === 3);
  await assert.rejects(api('/api/apply', { approvedBy: 'Mai' }), /Generate/);
  const plan = await api('/api/plan', {});
  assert.equal(plan.changes.length, 4);
  const applied = await api('/api/apply', { approvedBy: 'Mai' });
  assert.equal(applied.status, 'applied');
  assert.equal(mapCustomers(applied.after, []).filter(c => c.status === 'rescued').length, 4);
  assert.ok((await api('/api/incident')).incident.markdown.includes('Approved by: Mai'));
  assert.deepEqual((await api('/api/simulate', { mode: 'only-reporter' })).stillFailing, []);
  await api('/api/reset', {});
  assert.equal((await api('/api/incident')).incident, null);
  assert.equal(mapCustomers(await api('/api/state'), []).filter(c => c.status === 'failing').length, 4);
});

test('incident evidence shows executed commands only, with recorded time and approver', () => {
  assert.deepEqual(incidentEvidence(null).commands, []);
  const oldNote = incidentEvidence({ markdown: 'Time: 2026-11-27T04:17:17.485Z\nApproved by: Mai\nRollback:\n```sh\nrollback command\n```' });
  assert.deepEqual(oldNote.commands, []);
  assert.equal(oldNote.approvedBy, 'Mai');
  assert.equal(oldNote.time, '2026-11-27T04:17:17.485Z');
  const executed = incidentEvidence({ markdown: 'Flagsmith CLI commands executed (shared context omitted):\n```sh\nflagsmith --yes segment create rescue\nflagsmith --yes flag update csv_export_v2\n```' });
  assert.equal(executed.commands.length, 2);
});

test('recorded evidence uses the real transcript and benchmark; STOP invalidates approval', async () => {
  const api = createApi(true, { stop: true });
  const { agentRun } = await api('/api/agent-run');
  assert.equal(agentRun.sample, false);
  assert.deepEqual([...new Set(agentRun.steps.map(step => step.kind))].sort(), ['agent', 'gate', 'result', 'ticket', 'tool']);
  const { results } = await api('/api/bench');
  assert.notEqual(results.sample, true);
  assert.equal(results.rows.length, 4);
  assert.equal(results.rows[0].tokens, 228976);
  for (const path of ['/api/plan', '/api/plan-broad']) {
    await assert.rejects(api(path, {}), error => error.code === 4 && /Human review/.test(error.message));
    await assert.rejects(api('/api/apply', { approvedBy: 'Mai' }), /Generate/);
  }
});

test('noisy recording shows Quan, blocks planning and invalidates approval; reset restores default', async () => {
  const api = createApi(true);
  await api('plan', {});
  await api('scenario', { name: 'noisy' });
  const customers = mapCustomers(await api('state'), await api('customers'));
  assert.equal(customers.length, 13);
  assert.equal(customers.find(c => c.id === 'quan').name, 'Quan Mai');
  assert.equal(customers.find(c => c.id === 'quan').status, 'healthy');
  for (const path of ['plan', 'plan-broad']) {
    await assert.rejects(api(path, {}), error => error.code === 4 && /healthy \(quan\)/.test(error.message));
    await assert.rejects(api('apply', { approvedBy: 'Mai' }), /Generate/);
  }
  await api('reset', {});
  assert.equal((await api('state')).customers.length, 12);
  assert.equal((await api('plan', {})).changes.length, 4);
});

test('HTTP adapter sends approvedBy and exposes server / transport / malformed JSON errors', async t => {
  let request;
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    request = { path, options };
    return { ok: true, json: async () => ({ status: 'applied' }) };
  });
  const api = createApi();
  await api('/api/apply', { approvedBy: 'Mai' });
  assert.equal(request.path, '/api/apply');
  assert.equal(request.options.method, 'POST');
  assert.deepEqual(JSON.parse(request.options.body), { approvedBy: 'Mai' });
  globalThis.fetch.mock.mockImplementation(async () => ({ ok: false, json: async () => ({ code: 5, message: 'DRIFT: inventory changed' }) }));
  await assert.rejects(api('/api/apply', {}), error => error.code === 5 && /DRIFT/.test(error.message));
  globalThis.fetch.mock.mockImplementation(async () => { throw new Error('network'); });
  await assert.rejects(api('/api/state'), /did not respond/);
  globalThis.fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => { throw new Error('bad json'); } }));
  await assert.rejects(api('/api/state'), /unreadable/);
});

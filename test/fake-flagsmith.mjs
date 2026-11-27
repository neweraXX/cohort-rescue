#!/usr/bin/env node
import { readFile, writeFile, rename } from 'node:fs/promises';
import { mkdirSync, rmdirSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';

const path = process.env.FAKE_FS_STATE;
// The real service handles concurrent reads; keep this file-backed fake's
// request log atomic when live mode reads four customers at a time.
for (;;) {
  try { mkdirSync(`${path}.lock`); break; }
  catch (error) { if (error.code !== 'EEXIST') throw error; await setTimeout(2); }
}
process.on('exit', () => rmdirSync(`${path}.lock`));
const state = JSON.parse(await readFile(path, 'utf8'));
const argv = process.argv.slice(2);
const has = flag => argv.includes(flag);
const option = flag => argv[argv.indexOf(flag) + 1];
if (!has('--no-input') || !has('--json') || !has('-p')) throw new Error('Missing global safety flags');
const globalWithValue = ['-p', '-e', '--jq'];
const globalBoolean = ['--no-input', '--json', '--yes'];
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (globalWithValue.includes(argv[i])) { i++; continue; }
  if (globalBoolean.includes(argv[i])) continue;
  args.push(argv[i]);
}
const [command, subcommand] = args;
const get = flag => args[args.indexOf(flag) + 1];
const write = ['create', 'update', 'delete'].includes(subcommand) || has('--persist') || get('-X') === 'DELETE';
if (write && !has('--yes')) throw new Error('Missing --yes');
if (!['project', 'env'].includes(command) && !has('-e')) throw new Error('Missing environment');
state.calls ??= [];
state.calls.push({ args, write, adminForwarded: process.env.FLAGSMITH_API_KEY_fake__host_8000 === 'test-admin' });
state.segments ??= [];
state.identityOverrides ??= {};
state.features ??= [{ name: 'csv_export_v2' }];
state.projects ??= [{ id: 1, name: 'Ledgerly' }];
state.environments ??= [{ name: 'Production', api_key: 'test-env' }];

function evaluate(identifier, traits = {}) {
  const customer = state.customers.find(c => c.identifier === identifier);
  let enabled = state.enabled;
  // Mirrors self-host 2.295.2: environment default -> STATIC, identity=null.
  let reason = 'STATIC';
  let identity = null;
  const segment = state.segments.find(s => s.disabled && Object.entries({ ...customer?.traits, ...traits }).some(
    ([key, value]) => key === s.rule.key && value === s.rule.value));
  if (segment) { enabled = false; reason = `TARGETING_MATCH;segment=${segment.name}`; }
  if (Object.hasOwn(state.identityOverrides, identifier)) {
    enabled = state.identityOverrides[identifier];
    reason = 'TARGETING_MATCH;segment=identity_overrides';
    identity = 1;
  }
  return { name: 'csv_export_v2', enabled, value: null, reason, identity };
}

let output;
if (command === 'api' && args.includes('--sdk')) {
  const url = new URL(args.at(-1), 'http://fake-host:8000');
  const evaluated = evaluate(url.searchParams.get('identifier'));
  const known = state.customers.find(c => c.identifier === url.searchParams.get('identifier'));
  // Mirrors the real SDK identity response: flags plus the identity's traits (trait_key/trait_value).
  const traits = Object.entries(known?.traits || {}).map(([trait_key, trait_value]) => ({ trait_key, trait_value }));
  output = { identifier: url.searchParams.get('identifier'), traits, flags: [{ feature: { name: evaluated.name }, enabled: evaluated.enabled, feature_state_value: null, identity: evaluated.identity }] };
} else if (command === 'api') {
  const url = new URL(subcommand, 'http://fake-host:8000');
  const deletion = url.pathname.match(/\/identities\/(\d+)\/(?:traits\/([^/]+)\/)?$/);
  const match = url.pathname.match(/\/identities\/(\d+)\/traits\/$/);
  if (get('-X') === 'DELETE' && deletion) {
    const c = state.customers.find(c => String(c.id) === deletion[1]);
    if (!c) throw new Error('Missing identity');
    if (deletion[2]) delete c.traits[decodeURIComponent(deletion[2])];
    else {
      state.customers = state.customers.filter(customer => customer !== c);
      delete state.identityOverrides[c.identifier];
    }
    output = null;
  } else if (url.pathname.endsWith('/segments/')) {
    if (state.segmentReadFailure) throw new Error('Segment list unavailable');
    output = segmentPage(Number(url.searchParams.get('page') || 1));
  } else if (match) {
    const c = state.customers.find(c => String(c.id) === match[1]);
    output = { count: Object.keys(c.traits).length, next: null, results: Object.entries(c.traits).map(([trait_key, v]) => ({ id: trait_key, trait_key, value_type: 'unicode', string_value: v, integer_value: null, float_value: null, boolean_value: null })) };
  } else if (url.pathname.endsWith('/identities/')) {
    const page = Number(url.searchParams.get('page') || 1);
    const list = state.customers.map(({ id, identifier }) => ({ id, identifier }));
    // Exercise both absolute and relative pagination links.
    output = { results: list.slice((page - 1) * 5, page * 5), next: page * 5 < list.length ?
      `${page === 1 ? process.env.FLAGSMITH_API_URL : ''}${url.pathname}?page=${page + 1}` : null };
  } else throw new Error('Unexpected API path');
} else if (command === 'eval') {
  const identifier = get('--identity');
  const traits = Object.fromEntries(args.flatMap((arg, i) => {
    if (arg !== '--trait') return [];
    const trait = args[i + 1];
    const index = trait.indexOf('=');
    return [[trait.slice(0, index), trait.slice(index + 1)]];
  }));
  if (has('--persist')) {
    let c = state.customers.find(c => c.identifier === identifier);
    if (!c) { c = { id: Math.max(0, ...state.customers.map(c => c.id)) + 1, identifier, traits: {} }; state.customers.push(c); }
    Object.assign(c.traits, traits);
  }
  output = evaluate(identifier, traits);
} else if (command === 'segment' && subcommand === 'list') {
  if (state.segmentReadFailure) throw new Error('Segment list unavailable');
  const rows = state.segments.filter(s => !s.featureSpecific || args.includes('--include-feature-specific'));
  output = state.segmentPageSize ? segmentPage(1) : rows.map(({ id, name }) => ({ id, name }));
} else if (command === 'segment' && subcommand === 'create') {
  const rulesArg = get('--rules');
  const rules = JSON.parse(rulesArg.startsWith('@') ? await readFile(rulesArg.slice(1), 'utf8') : rulesArg);
  const condition = rules.rules[0].conditions[0];
  const segment = {
    id: (state.nextId ??= 100), name: args[2], featureSpecific: args.includes('--feature'),
    rule: { key: condition.property, value: condition.value },
  };
  state.nextId++;
  state.segments.push(segment);
  output = { deliberatelyUnverifiedCreateShape: true };
} else if (command === 'segment' && subcommand === 'delete') {
  if (!state.silentDeleteFailure) state.segments = state.segments.filter(s => String(s.id) !== args[2] && s.name !== args[2]);
  if (state.failVerification) state.segmentReadFailure = true;
  output = null;
} else if (command === 'flag' && subcommand === 'update') {
  if (args.includes('--segment')) {
    const segment = state.segments.find(s => String(s.id) === get('--segment'));
    segment.disabled = has('--disable');
  } else if (args.includes('--identifier')) {
    state.identityOverrides[get('--identifier')] = has('--enable');
  } else state.enabled = has('--enable');
  output = { updated: true };
} else if (command === 'flag' && subcommand === 'delete') {
  if (args.includes('--segment')) {
    const segment = state.segments.find(s => String(s.id) === get('--segment'));
    if (segment) delete segment.disabled;
  } else delete state.identityOverrides[get('--identifier')];
  output = null;
} else if (command === 'feature' && subcommand === 'list') {
  output = state.features;
} else if (command === 'feature' && subcommand === 'create') {
  state.features.push({ name: args[2] });
  output = { name: args[2] };
} else if (command === 'env' && subcommand === 'list') {
  output = state.environments;
} else if (command === 'env' && subcommand === 'create') {
  state.environments.push({ name: args[2], api_key: 'test-env' });
  output = { created: true };
} else if (command === 'project' && subcommand === 'list') {
  output = state.projects;
} else if (command === 'project' && subcommand === 'create') {
  state.projects.push({ id: 1, name: args[2] });
  output = { created: true };
} else throw new Error('Unexpected CLI command');
const fail = state.failOnce === `${command} ${subcommand}`;
if (fail) delete state.failOnce;
await writeFile(`${path}.tmp`, JSON.stringify(state));
await rename(`${path}.tmp`, path);
if (fail) process.exit(1); // Simulate a completed remote write whose response was lost.
if (output !== null) console.log(JSON.stringify(output));

function segmentPage(page) {
  const size = state.segmentPageSize || state.segments.length || 1;
  return {
    results: state.segments.slice((page - 1) * size, page * size).map(({ id, name }) => ({ id, name })),
    next: page * size < state.segments.length
      ? `${page === 1 ? process.env.FLAGSMITH_API_URL : ''}/api/v1/projects/Ledgerly/segments/?page=${page + 1}&include_feature_specific=true` : null,
  };
}

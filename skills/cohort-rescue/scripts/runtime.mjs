import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { client, listAll } from './flagsmith.mjs';
import { buildPlan, inventoryHash, rulesFor, RescueError } from './lib.mjs';

export async function saveJson(path, value) {
  await mkdir(resolve(path, '..'), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  await rename(temp, path);
}

export async function loadPlan(path, cfg) {
  const plan = JSON.parse(await readFile(path, 'utf8'));
  if (plan.version !== 1 || plan.apiUrl !== cfg.apiUrl || plan.project !== cfg.project ||
    plan.envKey !== cfg.envKey || !plan.flag || !plan.before ||
    plan.inventoryHash !== inventoryHash(plan.before)) {
    throw new RescueError(4, 'STOP: invalid plan or Flagsmith context mismatch');
  }
  const expected = buildPlan(plan.before, { report: plan.report, rule: plan.rule, now: plan.createdAt });
  if (JSON.stringify(expected.changes) !== JSON.stringify(plan.changes) ||
    JSON.stringify(expected.controls) !== JSON.stringify(plan.controls) || plan.flag !== plan.before.flag) {
    throw new RescueError(4, 'STOP: inconsistent plan');
  }
  return plan;
}

// Admin API trait rows (self-host 2.295.2) carry the value in a typed column:
// {trait_key, value_type, string_value, integer_value, float_value, boolean_value}.
export function traitValue(t) {
  for (const k of ['string_value', 'integer_value', 'float_value', 'boolean_value', 'trait_value']) {
    if (t[k] !== null && t[k] !== undefined) return String(t[k]);
  }
  return undefined;
}

export async function probe(cfg, identifier) {
  const url = new URL('/export', cfg.demoUrl);
  url.searchParams.set('user', identifier);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
    await response.arrayBuffer();
    return { status: response.status, exporter: response.headers.get('x-exporter') };
  } catch {
    throw new RescueError(4, `STOP: probe unavailable for ${identifier}`);
  }
}

// Bound Cloud latency without changing local ordering. Drain each read batch on
// failure so no in-flight probe outlives the handler's mutation guard.
export async function readBatch(cfg, rows, read) {
  const width = cfg.mode === 'live' ? 4 : 1;
  const values = [];
  for (let offset = 0; offset < rows.length; offset += width) {
    const batch = await Promise.allSettled(rows.slice(offset, offset + width).map(read));
    const failed = batch.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    values.push(...batch.map(result => result.value));
  }
  return values;
}

async function readFixtureIdentifiers() {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const file = fileURLToPath(new URL('../../../fixtures/customers.json', import.meta.url));
  return JSON.parse(await readFile(file, 'utf8')).map(c => c.identifier);
}

export async function inventory(cfg, flag, { cli = client(cfg), probeFn = id => probe(cfg, id) } = {}) {
  const base = `/api/v1/environments/${encodeURIComponent(cfg.envKey)}/identities/`;
  // Live (Flagsmith Cloud): the Admin identity list returned only part of the environment in
  // verification, so the demo cohort is read by identifier through the SDK API instead.
  // Local self-host keeps the Admin list. Traits come from the SDK identity response either way in live.
  const live = cfg.mode === 'live';
  const identities = live
    ? (await readFixtureIdentifiers()).map(identifier => ({ id: identifier, identifier }))
    : await listAll(cli, base, cfg.apiUrl);
  const customers = await readBatch(cfg, identities, async identity => {
    const traits = live ? null : await listAll(cli, `${base}${encodeURIComponent(identity.id)}/traits/`, cfg.apiUrl);
    const sdk = await cli(['api', '--sdk', `/api/v1/identities/?identifier=${encodeURIComponent(identity.identifier)}`]);
    const state = sdk?.flags?.find(f => f.feature?.name === flag);
    if (typeof state?.enabled !== 'boolean') throw new RescueError(4, `STOP: missing SDK flag for ${identity.identifier}`);
    const evaluated = await cli(['eval', flag, '--identity', identity.identifier]);
    if (typeof evaluated?.enabled !== 'boolean' || typeof evaluated?.reason !== 'string' || evaluated.enabled !== state.enabled) {
      throw new RescueError(4, 'STOP: inconsistent CLI/SDK evaluation');
    }
    const checked = await probeFn(identity.identifier);
    if (![200, 500].includes(checked.status) ||
      (checked.status === 200 && checked.exporter !== (state.enabled ? 'v2' : 'v1')) ||
      (checked.status === 500 && !state.enabled)) {
      throw new RescueError(4, `STOP: invalid or inconsistent export probe for ${identity.identifier}`);
    }
    return {
      id: identity.id, identifier: identity.identifier,
      traits: live
        ? Object.fromEntries((sdk.traits || []).map(t => [t.trait_key, String(t.trait_value)]))
        : Object.fromEntries(traits.map(t => [t.trait_key, traitValue(t)])),
      enabled: state.enabled, value: state.feature_state_value ?? null,
      reason: evaluated.reason,
      // Verified on self-host 2.295.2: plain environment defaults report reason "STATIC" with
      // identity=null; an identity override sets `identity` and eval reports "segment=identity_overrides".
      identityOverride: state.identity != null || /identity_overrides/.test(evaluated.reason),
      probe: checked,
    };
  });
  if (new Set(customers.map(c => c.identifier)).size !== customers.length) {
    throw new RescueError(4, 'STOP: duplicate identity');
  }
  return { apiUrl: cfg.apiUrl, project: cfg.project, envKey: cfg.envKey, flag, customers };
}

export async function planRescue(cfg, { flag, report, rule, out }) {
  const before = await inventory(cfg, flag);
  const plan = buildPlan(before, { report, rule });
  const cli = client(cfg);
  await readBatch(cfg, before.customers, async c => {
    const currentTraitValue = c.traits[plan.rule.key];
    if (currentTraitValue === undefined) throw new RescueError(4, 'STOP: missing consistency re-check trait');
    // Re-evaluate existing traits only; proposed segment membership is pure inventory logic.
    const rechecked = await cli(['eval', flag, '--identity', c.identifier, '--trait', `${plan.rule.key}=${currentTraitValue}`]);
    if (rechecked.enabled !== c.enabled || rechecked.reason !== c.reason) {
      throw new RescueError(4, 'STOP: consistency re-check (CLI eval vs SDK) differs from inventory');
    }
  });
  await saveJson(out, plan);
  return plan;
}

export async function allSegments(cli, cfg) {
  const data = await cli(['segment', 'list', '--include-feature-specific']);
  const rows = Array.isArray(data) ? data : data?.results;
  if (!Array.isArray(rows)) throw new RescueError(4, 'STOP: invalid segment list');
  return Array.isArray(data) || !data.next ? rows : [...rows, ...await listAll(cli, data.next, cfg.apiUrl)];
}

async function findSegment(cli, cfg, name) {
  return (await allSegments(cli, cfg)).find(s => s.name === name);
}

export async function rollbackRescue(cfg, path, { internal = false } = {}) {
  const plan = await loadPlan(path, cfg);
  if (!plan.resource) return plan;
  const cli = client(cfg);
  const resource = plan.resource;
  if (!resource.name?.startsWith(`incident-${plan.flag}-`) || !resource.name.endsWith(resource.token)) {
    throw new RescueError(4, 'STOP: invalid resource ownership');
  }
  try {
    const segments = await allSegments(cli, cfg);
    const segment = resource.id != null
      ? segments.find(s => String(s.id) === String(resource.id))
      : segments.find(s => s.name === resource.name);
    const sameName = segments.find(s => s.name === resource.name);
    if ((segment && segment.name !== resource.name) ||
      (sameName && resource.id != null && String(sameName.id) !== String(resource.id))) {
      throw new RescueError(4, 'STOP: segment ownership changed');
    }
    if (segment) {
      if (resource.overrideAttempted) {
        await cli(['flag', 'delete', plan.flag, '--segment', String(segment.id)], { write: true });
        resource.overrideAttempted = false;
        await saveJson(path, plan);
      }
      await cli(['segment', 'delete', String(resource.id ?? segment.id)], { write: true });
    }
    const remaining = await allSegments(cli, cfg);
    if (remaining.some(s => s.name === resource.name ||
      (resource.id != null && String(s.id) === String(resource.id)))) {
      throw new RescueError(4, 'segment still present after delete');
    }
  } catch {
    plan.status = 'rollback-unverified';
    await saveJson(path, plan);
    throw new RescueError(4, 'STOP: rollback not verified; inspect plan resource and retry rollback immediately');
  }
  plan.status = 'rolled-back';
  plan.rolledBackAt = new Date().toISOString();
  plan.automaticRollback = internal;
  await saveJson(path, plan);
  return plan;
}

export async function applyRescue(cfg, path, approvedBy) {
  if (!approvedBy?.trim()) throw new RescueError(2, 'USAGE: --approved-by must name the human approver');
  const plan = await loadPlan(path, cfg);
  if (plan.status !== 'planned' || plan.resource) throw new RescueError(4, 'STOP: plan already used; make a new plan');
  const current = await inventory(cfg, plan.flag);
  if (inventoryHash(current) !== plan.inventoryHash) throw new RescueError(5, 'DRIFT: inventory changed; generate and approve a new plan');
  const cli = client(cfg);
  const token = randomUUID();
  plan.resource = { token, name: `incident-${plan.flag}-${Date.now()}-${token}`, overrideAttempted: false };
  plan.approvedBy = approvedBy.trim();
  plan.status = 'applying';
  await saveJson(path, plan); // Journal ownership before the first remote write.
  try {
    const rulesPath = `${path}.rules.json`;
    await saveJson(rulesPath, rulesFor(plan.rule));
    await cli(['segment', 'create', plan.resource.name, '--feature', plan.flag, '--rules', `@${resolve(rulesPath)}`], { write: true });
    // Resolve through list: segment-create JSON has not been verified on the live API.
    const segment = await findSegment(cli, cfg, plan.resource.name);
    if (segment?.id == null) throw new RescueError(4, 'STOP: created segment not found');
    plan.resource.id = segment.id;
    plan.resource.overrideAttempted = true;
    await saveJson(path, plan);
    await cli(['flag', 'update', plan.flag, '--disable', '--segment', String(segment.id), '--priority', '0'], { write: true });
    const after = await inventory(cfg, plan.flag);
    const good = after.customers.length === plan.before.customers.length && after.customers.every(c => {
      if (plan.changes.includes(c.identifier)) return !c.enabled && c.probe.status === 200 && c.probe.exporter === 'v1';
      const control = plan.controls.find(x => x.identifier === c.identifier);
      return control && c.probe.status === 200 && c.enabled === control.enabled && c.probe.exporter === control.exporter;
    });
    if (!good) throw new RescueError(6, 'post-check failed');
    plan.after = after;
    plan.status = 'applied';
    plan.appliedAt = new Date().toISOString();
    await saveJson(path, plan);
    await writeIncident(cfg, plan, path);
    return plan;
  } catch (error) {
    try { await rollbackRescue(cfg, path, { internal: true }); } catch {
      const failed = JSON.parse(await readFile(path, 'utf8'));
      failed.status = 'rollback-unverified';
      await saveJson(path, failed);
      throw new RescueError(4, 'STOP: rollback incomplete; inspect plan resource and retry rollback immediately');
    }
    throw new RescueError(6, `ROLLED_BACK: ${error.code === 6 ? 'post-check failed' : 'apply failed'}; owned override and segment removed`);
  }
}

async function writeIncident(cfg, plan, path) {
  await mkdir(cfg.stateDir, { recursive: true });
  const quote = value => `'${String(value).replaceAll("'", "'\\''")}'`;
  const note = [
    '# Cohort Rescue incident', '',
    `Time: ${plan.appliedAt}`, `Approved by: ${plan.approvedBy.replace(/[\r\n]/g, ' ')}`,
    `Flag: ${plan.flag}`, `Rule: ${plan.rule.key} = ${JSON.stringify(plan.rule.value)}`,
    `Before: ${plan.changes.length} reproduced failures; ${plan.controls.length} controls.`,
    `After: ${plan.after.customers.length}/${plan.after.customers.length} exports succeed; controls retain their exporter.`,
    `Segment: ${plan.resource.name} (${plan.resource.id})`, '',
    'Flagsmith CLI commands executed (shared context omitted):',
    '```sh',
    `flagsmith --yes segment create ${quote(plan.resource.name)} --feature ${quote(plan.flag)} --rules ${quote('@' + resolve(path) + '.rules.json')}`,
    `flagsmith --yes flag update ${quote(plan.flag)} --disable --segment ${quote(plan.resource.id)} --priority 0`,
    '```', '',
    'Rollback (same Flagsmith context):',
    '```sh', `node skills/cohort-rescue/scripts/rescue.mjs rollback --plan '${resolve(path).replaceAll("'", "'\\''")}'`, '```', '',
  ].join('\n');
  await writeFile(join(cfg.stateDir, `incident-${plan.appliedAt.replaceAll(/[:.]/g, '-')}.md`), note, { mode: 0o600 });
}

export async function latestIncident(cfg) {
  let names;
  try { names = await readdir(cfg.stateDir); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const name = names.filter(n => /^incident-.*\.md$/.test(n)).sort().at(-1);
  return name ? { name, markdown: await readFile(join(cfg.stateDir, name), 'utf8') } : null;
}

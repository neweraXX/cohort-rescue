import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { client, listAll } from '../skills/cohort-rescue/scripts/flagsmith.mjs';
import { RescueError } from '../skills/cohort-rescue/scripts/lib.mjs';
import { saveJson, traitValue } from '../skills/cohort-rescue/scripts/runtime.mjs';

const names = ['default', 'migrated', 'noisy'];

export async function loadScenario(name = 'default') {
  if (!names.includes(name)) throw new RescueError(2, 'USAGE: SCENARIO must be default, migrated or noisy');
  return JSON.parse(await readFile(new URL(`../fixtures/scenarios/${name}.json`, import.meta.url), 'utf8'));
}

export async function currentScenario(cfg) {
  if (cfg.mode === 'live') {
    const cli = client(cfg);
    const base = `/api/v1/environments/${encodeURIComponent(cfg.envKey)}/identities/`;
    const reporter = (await listAll(cli, base, cfg.apiUrl)).find(c => c.identifier === 'an');
    if (!reporter) return loadScenario('default');
    const traits = await listAll(cli, `${base}${encodeURIComponent(reporter.id)}/traits/`, cfg.apiUrl);
    const marker = traits.find(t => t.trait_key === '__demo_scenario');
    return loadScenario(marker ? traitValue(marker) : 'default');
  }
  let name;
  try {
    const saved = JSON.parse(await readFile(join(cfg.stateDir, 'scenario.json'), 'utf8'));
    if (typeof saved?.name !== 'string') throw new RescueError(4, 'STOP: invalid scenario state');
    name = saved.name;
  }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return loadScenario(name ?? cfg.childEnv.SCENARIO ?? 'default');
}

// Demo-owned identities only. Preserve unrelated identities and identity overrides.
export async function seedScenario(cfg, scenario) {
  const cli = client(cfg);
  const base = `/api/v1/environments/${encodeURIComponent(cfg.envKey)}/identities/`;
  const owned = new Set((await loadScenario('migrated')).customers.map(c => c.identifier));
  const wanted = new Set(scenario.customers.map(c => c.identifier));
  const identities = await listAll(cli, base, cfg.apiUrl);
  for (const identity of identities) {
    if (!owned.has(identity.identifier)) continue;
    const path = `${base}${encodeURIComponent(identity.id)}/`;
    if (!wanted.has(identity.identifier)) {
      await cli(['api', path, '-X', 'DELETE'], { write: true });
      continue;
    }
    // Persist merges traits; remove stale traits so noisy really exposes only plan.
    const traits = await listAll(cli, `${path}traits/`, cfg.apiUrl);
    for (const trait of traits.filter(t => !scenario.seedTraits.includes(t.trait_key) &&
      !(cfg.mode === 'live' && t.trait_key === '__demo_scenario'))) {
      if (trait.id == null) throw new RescueError(4, 'STOP: missing trait ID for scenario cleanup');
      await cli(['api', `${path}traits/${encodeURIComponent(trait.id)}/`, '-X', 'DELETE'], { write: true });
    }
  }
  for (const customer of scenario.customers) {
    const args = ['eval', '--identity', customer.identifier];
    for (const key of scenario.seedTraits) args.push('--trait', `${key}=${customer[key]}`);
    await cli([...args, '--persist'], { write: true });
  }
  // Publish only after all remote writes succeed; readers use this selection.
  if (cfg.mode === 'live') {
    await cli(['eval', '--identity', 'an', '--trait', `__demo_scenario=${scenario.name}`, '--persist'], { write: true });
  } else {
    await saveJson(join(cfg.stateDir, 'scenario.json'), { name: scenario.name });
  }
  return scenario;
}

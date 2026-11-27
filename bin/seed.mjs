#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { config, client, listAll } from '../skills/cohort-rescue/scripts/flagsmith.mjs';
import { RescueError } from '../skills/cohort-rescue/scripts/lib.mjs';
import { loadScenario, seedScenario } from './scenarios.mjs';

// The live project/environment are provisioned by the owner, never by visitors.
export async function seedLive(cfg) {
  const cli = client(cfg);
  const data = await cli(['feature', 'list']);
  let features = Array.isArray(data) ? data : data?.results;
  if (!Array.isArray(features)) throw new RescueError(4, 'STOP: invalid feature list');
  if (data.next) features = [...features, ...await listAll(cli, data.next, cfg.apiUrl)];
  if (!features.some(f => f.name === 'csv_export_v2')) {
    await cli(['feature', 'create', 'csv_export_v2', '--enabled', '--description', 'Ledgerly CSV exporter v2'], { write: true });
  }
  await cli(['flag', 'update', 'csv_export_v2', '--enable'], { write: true });
  await seedScenario(cfg, await loadScenario('default'));
  return { seeded: true, scenario: 'default' };
}

export async function seed(env = process.env) {
  const cfg = config(env, { bootstrap: true });
  const scenario = await loadScenario(env.SCENARIO || 'default');
  let cli = client(cfg);
  const rows = data => Array.isArray(data) ? data : data?.results;
  const projects = rows(await cli(['project', 'list']));
  if (!Array.isArray(projects)) throw new RescueError(4, 'STOP: invalid project list');
  if (!projects.some(p => p.name === cfg.project || String(p.id) === cfg.project)) {
    if (!env.FLAGSMITH_ORGANISATION) throw new RescueError(2, 'USAGE: project missing; set FLAGSMITH_ORGANISATION to create it');
    await cli(['project', 'create', cfg.project, '--organisation', env.FLAGSMITH_ORGANISATION], { write: true });
  }
  const environments = rows(await cli(['env', 'list']));
  if (!Array.isArray(environments)) throw new RescueError(4, 'STOP: invalid environment list');
  let production = environments.find(e => e.name === 'Production');
  if (!production) {
    await cli(['env', 'create', 'Production'], { write: true });
    production = rows(await cli(['env', 'list'])).find(e => e.name === 'Production');
  }
  if (!production?.api_key) throw new RescueError(4, 'STOP: Production environment key missing');
  cfg.envKey = production.api_key;
  cli = client(cfg);
  const features = rows(await cli(['feature', 'list']));
  if (!Array.isArray(features)) throw new RescueError(4, 'STOP: invalid feature list');
  if (!features.some(f => f.name === 'csv_export_v2')) {
    await cli(['feature', 'create', 'csv_export_v2', '--enabled', '--description', 'Ledgerly CSV exporter v2'], { write: true });
  }
  await cli(['flag', 'update', 'csv_export_v2', '--enable'], { write: true });
  await seedScenario(cfg, scenario);
  // Deliberately print only the local SDK key, never the admin credential.
  return [
    '# Local self-host only. Copy stdout to infra/.env.local; add FS_ADMIN_KEY separately.',
    `FLAGSMITH_PROJECT=${cfg.project}`, `FLAGSMITH_ENVIRONMENT=${cfg.envKey}`,
    '# FS_ADMIN_KEY=<local self-host admin key>', '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(await seed()); } catch (error) {
    console.error(error instanceof RescueError ? error.message : 'STOP: seed failed');
    process.exitCode = error instanceof RescueError ? error.code : 4;
  }
}

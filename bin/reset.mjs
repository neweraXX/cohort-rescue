#!/usr/bin/env node
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config, client } from '../skills/cohort-rescue/scripts/flagsmith.mjs';
import { allSegments, loadPlan, rollbackRescue } from '../skills/cohort-rescue/scripts/runtime.mjs';
import { RescueError } from '../skills/cohort-rescue/scripts/lib.mjs';
import { currentScenario, loadScenario, seedScenario } from './scenarios.mjs';

export async function reset(cfg = config(), { scenario: name = cfg.mode === 'live' ? undefined : cfg.childEnv.SCENARIO } = {}) {
  const scenario = name === undefined ? await currentScenario(cfg) : await loadScenario(name);
  const cli = client(cfg);
  let files = [];
  try { if (cfg.mode !== 'live') files = await readdir(cfg.stateDir); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // Only helpers' own plans are considered; never delete unrelated identity overrides.
  for (const name of files.filter(n => /^plan.*\.json$/.test(n) && !n.endsWith('.rules.json'))) {
    const path = join(cfg.stateDir, name);
    const plan = await loadPlan(path, cfg);
    if (plan.resource && plan.status !== 'rolled-back') await rollbackRescue(cfg, path);
  }
  const segments = cfg.mode === 'live' ? await allSegments(cli, cfg) : null;
  const data = segments ?? await cli(['segment', 'list', '--include-feature-specific']);
  const rows = Array.isArray(data) ? data : data?.results;
  if (!Array.isArray(rows)) throw new RescueError(4, 'STOP: invalid segment list');
  let removed = 0;
  const prefix = cfg.mode === 'live' ? 'incident-csv_export_v2-' : 'incident-';
  for (const segment of rows.filter(s => s.name.startsWith(prefix))) {
    // Segment deletion also removes its feature-specific override. No guessed REST paths.
    await cli(['segment', 'delete', String(segment.id)], { write: true });
    removed++;
  }
  if (cfg.mode === 'live' && (await allSegments(cli, cfg)).some(s => s.name.startsWith(prefix))) {
    throw new RescueError(4, 'STOP: reset segment cleanup not verified');
  }
  await cli(['flag', 'update', 'csv_export_v2', '--enable'], { write: true });
  await seedScenario(cfg, scenario);
  return { reset: true, removedSegments: removed, scenario: scenario.name };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await reset())); } catch (error) {
    console.error(error instanceof RescueError ? error.message : 'STOP: reset failed');
    process.exitCode = error instanceof RescueError ? error.code : 4;
  }
}

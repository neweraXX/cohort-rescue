#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { config } from './flagsmith.mjs';
import { RescueError, summary } from './lib.mjs';
import { inventory, planRescue, applyRescue, rollbackRescue } from './runtime.mjs';

export async function main(argv = process.argv.slice(2)) {
  let json = argv.includes('--json');
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      flag: { type: 'string' }, report: { type: 'string' }, rule: { type: 'string' },
      out: { type: 'string' }, plan: { type: 'string' },
      'approved-by': { type: 'string' }, json: { type: 'boolean' },
    } });
    json = values.json;
    const [command] = positionals;
    if (positionals.length !== 1 || !['inventory', 'plan', 'apply', 'rollback'].includes(command)) {
      throw new RescueError(2, 'USAGE: rescue.mjs inventory|plan|apply|rollback [options]');
    }
    if (['inventory', 'plan'].includes(command) && !values.flag) throw new RescueError(2, 'USAGE: --flag required');
    if (command === 'plan' && (!values.report || !values.out)) throw new RescueError(2, 'USAGE: --report and --out required');
    if (['apply', 'rollback'].includes(command) && !values.plan) throw new RescueError(2, 'USAGE: --plan required');
    let rule;
    if (values.rule) {
      const index = values.rule.indexOf('=');
      if (index < 1 || index === values.rule.length - 1) throw new RescueError(2, 'USAGE: --rule key=value');
      rule = { key: values.rule.slice(0, index), value: values.rule.slice(index + 1) };
    }
    const cfg = config();
    let result, message;
    if (command === 'inventory') {
      result = await inventory(cfg, values.flag);
      message = summary(result);
    } else if (command === 'plan') {
      result = await planRescue(cfg, { flag: values.flag, report: values.report, rule, out: values.out });
      message = `PLAN: ${result.rule.key}=${result.rule.value} · rescue ${result.changes.length} · controls ${result.controls.length}\nSaved: ${values.out}\nAPPROVAL REQUIRED: stop here; apply only after explicit human confirmation.`;
    } else if (command === 'apply') {
      result = await applyRescue(cfg, values.plan, values['approved-by']);
      message = `APPLIED: rescued ${result.changes.length}; ${result.controls.length} controls unchanged\nIncident saved in ${cfg.stateDir}`;
    } else {
      result = await rollbackRescue(cfg, values.plan);
      message = `ROLLBACK: ${result.status}`;
    }
    console.log(json ? JSON.stringify(result) : message);
    return 0;
  } catch (error) {
    const code = error instanceof RescueError ? error.code : error.code?.startsWith?.('ERR_PARSE_ARGS') ? 2 : 4;
    const message = error instanceof RescueError ? error.message : code === 2 ? 'USAGE: invalid arguments' : 'STOP: operation failed; inspect local configuration/state';
    (json ? console.log : console.error)(json ? JSON.stringify({ code, message }) : message);
    return code;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}

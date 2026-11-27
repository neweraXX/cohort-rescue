import before from '../../docs/api-samples/state-before.json' with { type: 'json' };
import after from '../../docs/api-samples/state-after.json' with { type: 'json' };
import directory from '../../fixtures/customers.json' with { type: 'json' };
import noisyDirectory from '../../fixtures/scenarios/noisy.json' with { type: 'json' };
import plan from '../../docs/api-samples/plan.json' with { type: 'json' };
import applied from '../../docs/api-samples/apply.json' with { type: 'json' };
import incident from '../../docs/api-samples/incident.json' with { type: 'json' };
import only from '../../docs/api-samples/simulate-only-reporter.json' with { type: 'json' };
import all from '../../docs/api-samples/simulate-all-off.json' with { type: 'json' };
import broad from '../../docs/api-samples/plan-broad.json' with { type: 'json' };
import noisyState from '../../docs/api-samples/noisy-state.json' with { type: 'json' };
import noisyStop from '../../docs/api-samples/noisy-plan-stop.json' with { type: 'json' };
import agentRun from '../../bench/agent-run.json' with { type: 'json' };
import bench from '../../bench/results.json' with { type: 'json' };

export function createRecordedApi({ stop = false } = {}) {
  let rescued = false, pending = false, noisy = false;
  return async (path, body) => {
    // Accept the live adapter's endpoint spelling for existing callers as well.
    if (path.startsWith('/')) path = path.slice(5);
    await new Promise(resolve => setTimeout(resolve, 180));
    let result;
    if (path === 'customers') result = noisy ? noisyDirectory.customers : directory;
    if (path === 'state') result = { ...(noisy ? noisyState : rescued ? after : before), pendingPlan: pending };
    if (path === 'bench') result = { results: bench };
    if (path === 'agent-run') result = { agentRun };
    if (path === 'incident') result = rescued ? incident : { incident: null };
    if (path === 'simulate') {
      if (noisy) throw Object.assign(new Error(noisyStop.message), { code: noisyStop.code });
      result = body.mode === 'only-reporter' ? only : all;
      if (rescued && body.mode === 'only-reporter') result = {
        ...only, stillFailing: [], lostV2: [],
        customers: after.customers.map(c => ({ identifier: c.identifier, enabled: c.enabled, status: c.probe.status, exporter: c.probe.exporter })),
      };
    }
    if (path === 'scenario' && body.name === 'noisy') {
      noisy = true; rescued = pending = false; result = { scenario: 'noisy' };
    }
    if ((stop || noisy) && ['plan', 'plan-broad'].includes(path)) {
      pending = false;
      const error = noisy ? noisyStop : { code: 4, message: 'STOP: export probes are inconclusive. Human review is required before planning; no writes made.' };
      throw Object.assign(new Error(error.message), { code: error.code });
    }
    if (path === 'plan') { pending = true; result = plan; }
    if (path === 'plan-broad') { pending = false; throw Object.assign(new Error(broad.message), { code: broad.code }); }
    if (path === 'apply') {
      if (!pending || noisy || body.approvedBy !== 'Mai') throw new Error('Generate and approve a plan first.');
      rescued = true; pending = false; result = applied;
    }
    if (path === 'reset') { rescued = pending = noisy = false; result = { reset: true }; }
    if (result === undefined) throw new Error('Unknown recorded endpoint');
    return structuredClone(result);
  };
}

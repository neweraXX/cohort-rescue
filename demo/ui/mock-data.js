// These unmodified captures are copied from docs/api-samples/. Customer names
// come from a copy of fixtures/customers.json. This adapter never calls /api/*.
export async function createMockApi(params) {
  const cache = new Map();
  async function sample(name) {
    if (!cache.has(name)) {
      const response = await fetch(new URL(`./samples/${name}.json`, import.meta.url));
      if (!response.ok) throw new Error(`Could not load captured sample: ${name}`);
      cache.set(name, await response.json());
    }
    return structuredClone(cache.get(name));
  }
  let after = params.get('stage') === 'after';
  let pending = false;
  let hasIncident = after;
  return async (path, body) => {
    await new Promise(resolve => setTimeout(resolve, 300));
    if (path === '/api/customers') return sample('customers');
    if (path === '/api/state') return { ...await sample(after ? 'state-after' : 'state-before'), pendingPlan: pending };
    if (path === '/api/incident') return hasIncident ? sample('incident') : { incident: null };
    if (path === '/api/bench') return { results: null };
    if (path === '/api/plan-broad') {
      pending = false;
      const blocked = await sample('plan-broad');
      throw Object.assign(new Error(blocked.message), { code: blocked.code });
    }
    if (path === '/api/plan') {
      if (after) throw Object.assign(new Error('STOP: reporter is not a reproduced v2 failure'), { code: 4 });
      pending = true;
      return sample('plan');
    }
    if (path === '/api/apply') {
      if (!pending || !body.approvedBy) throw Object.assign(new Error('STOP: generate a plan before approving'), { code: 4 });
      pending = false;
      after = hasIncident = true;
      return sample('apply');
    }
    if (path === '/api/reset') {
      pending = false;
      const removedSegments = after ? 1 : 0;
      after = false;
      return { reset: true, removedSegments };
    }
    if (path === '/api/simulate') {
      const captured = await sample(`simulate-${body.mode}`);
      if (!after) return captured;
      // Mirror the live what-if semantics against the captured post-apply state.
      const state = await sample('state-after');
      const customers = state.customers.map(customer => {
        const enabled = body.mode === 'all-off' || customer.identifier === 'an' ? false : customer.enabled;
        return { identifier: customer.identifier, enabled, status: enabled && customer.traits.plan === 'legacy' ? 500 : 200, exporter: enabled ? 'v2' : 'v1' };
      });
      return { ...captured, customers, stillFailing: customers.filter(customer => customer.status === 500).map(customer => customer.identifier),
        lostV2: customers.filter(customer => !customer.enabled && state.customers.find(before => before.identifier === customer.identifier).enabled).map(customer => customer.identifier) };
    }
    throw new Error(`No sample for ${path}`);
  };
}

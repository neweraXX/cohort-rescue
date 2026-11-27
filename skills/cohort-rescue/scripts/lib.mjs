import { createHash } from 'node:crypto';

export class RescueError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function groups(inventory) {
  const failing = inventory.customers.filter(c => c.enabled && c.probe.status === 500);
  const healthy = inventory.customers.filter(c => c.probe.status === 200);
  return { failing, healthy };
}

export function matches(customer, rule) {
  return Object.hasOwn(customer.traits, rule.key) && customer.traits[rule.key] === rule.value;
}

export function compareGroups(inventory, rule) {
  const { failing, healthy } = groups(inventory);
  return {
    covered: failing.filter(c => matches(c, rule)).map(c => c.identifier),
    touched: healthy.filter(c => matches(c, rule)).map(c => c.identifier),
  };
}

export function findRule(inventory, { diagnose = false } = {}) {
  const { failing } = groups(inventory);
  let best = null;
  for (const key of Object.keys(failing[0]?.traits || {}).sort()) {
    const rule = { key, value: failing[0].traits[key] };
    const { covered, touched } = compareGroups(inventory, rule);
    if (covered.length !== failing.length) continue;
    if (!best || touched.length < best.touched.length) best = { rule, covered, touched };
  }
  const rule = best?.touched.length === 0 ? best.rule : null;
  return diagnose ? { rule, best } : rule;
}

export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  }
  return value;
}

export function inventoryHash(inventory) {
  const stable = { ...inventory, customers: [...inventory.customers].sort((a, b) => a.identifier.localeCompare(b.identifier)) };
  return createHash('sha256').update(JSON.stringify(canonical(stable))).digest('hex');
}

export function rulesFor(rule) {
  return { type: 'ALL', rules: [{ type: 'ANY', conditions: [
    { property: rule.key, operator: 'EQUAL', value: rule.value },
  ] }] };
}

export function buildPlan(inventory, { report, rule, now = new Date().toISOString() }) {
  const { failing, healthy } = groups(inventory);
  if (inventory.customers.some(c => c.identityOverride)) {
    throw new RescueError(4, 'STOP: existing identity override; ask an operator to inspect');
  }
  if (inventory.customers.some(c => ![200, 500].includes(c.probe.status) ||
    (c.probe.status === 200 && c.probe.exporter !== (c.enabled ? 'v2' : 'v1')) ||
    (c.probe.status === 500 && !c.enabled))) {
    throw new RescueError(4, 'STOP: incomplete or inconsistent probes');
  }
  if (!failing.some(c => c.identifier === report)) {
    throw new RescueError(4, 'STOP: reporter is not a reproduced v2 failure');
  }
  const found = rule ? { rule } : findRule(inventory, { diagnose: true });
  const chosen = found.rule;
  if (!chosen) {
    const best = found.best;
    const diagnostic = best ? `${best.rule.key}=${best.rule.value} would touch ${best.touched.length} healthy (${best.touched.join(',')})` : 'no single-trait candidate covers all failures';
    throw new RescueError(4, `STOP: no safe single-trait rule — ${diagnostic}; ask an operator`);
  }
  const { covered, touched } = compareGroups(inventory, chosen);
  if (touched.length) throw new RescueError(3, `BLOCKED: rule touches ${touched.length} healthy (${touched.join(',')})`);
  if (covered.length !== failing.length) throw new RescueError(4, 'STOP: rule misses failing customers');
  return {
    version: 1, createdAt: now, apiUrl: inventory.apiUrl,
    project: inventory.project, envKey: inventory.envKey, flag: inventory.flag,
    report, rule: chosen, changes: covered,
    controls: healthy.map(c => ({ identifier: c.identifier, enabled: c.enabled, exporter: c.probe.exporter })),
    inventoryHash: inventoryHash(inventory), before: inventory, status: 'planned',
  };
}

export function summary(inventory) {
  const { failing, healthy } = groups(inventory);
  return `${inventory.customers.length} identities · v2 on ${inventory.customers.filter(c => c.enabled).length} · failing ${failing.length} (${failing.map(c => c.identifier).join(',')}) · healthy ${healthy.length}`;
}

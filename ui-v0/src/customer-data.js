export function mapCustomers(state, customers) {
  if (!Array.isArray(state?.customers) || !state.customers.length || state.customers.some(c => !c.probe || !c.traits || typeof c.enabled !== 'boolean')) {
    throw new Error('Customer status is incomplete. Reload before approving.');
  }
  return state.customers.map(c => ({
    id: c.identifier,
    name: customers.find(person => person.identifier === c.identifier)?.name || c.identifier,
    plan: customers.find(person => person.identifier === c.identifier)?.plan ?? c.traits.plan ?? 'unknown',
    reported: c.identifier === 'an',
    status: c.probe.status === 200 && c.enabled && c.probe.exporter === 'v2' ? 'healthy'
      : c.probe.status === 200 && !c.enabled && c.probe.exporter === 'v1' ? 'rescued'
      : c.probe.status >= 400 && c.enabled ? 'failing' : 'unverified',
  }));
}

export function incidentEvidence(incident) {
  const markdown = incident?.markdown || '';
  const commandBlock = markdown.match(/Flagsmith CLI commands executed[^\n]*\n```(?:sh)?\n([\s\S]*?)```/);
  return {
    markdown,
    commands: commandBlock ? commandBlock[1].trim().split('\n') : [],
    time: markdown.match(/^Time: (.+)$/m)?.[1],
    approvedBy: markdown.match(/^Approved by: (.+)$/m)?.[1],
  };
}

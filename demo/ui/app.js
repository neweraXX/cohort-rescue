const $ = id => document.getElementById(id);
const actionButton = action => document.querySelector(`[data-action="${action}"]`);
const params = new URLSearchParams(location.search);
const isMock = params.get('mock') === '1';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let mockApi;
let state;
let directory = new Map();
let pendingPlan = null;
let locked = false;
let ready = false;
let timeline = [];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function api(path, body) {
  if (isMock) {
    mockApi ??= import('./mock-data.js').then(module => module.createMockApi(params));
    return (await mockApi)(path, body);
  }
  let response;
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store', signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new Error('The local demo did not respond. Reload status before trying again.');
  }
  let data;
  try { data = await response.json(); } catch { throw new Error('The demo returned an unreadable response.'); }
  if (!response.ok) throw Object.assign(new Error(data.message || data.error || `Request failed (HTTP ${response.status}).`), { code: data.code });
  return data;
}

const failing = inventory => inventory.customers.filter(customer => customer.probe.status === 500);
const healthy = inventory => inventory.customers.filter(customer => customer.probe.status === 200);
const usingNew = inventory => healthy(inventory).filter(customer => customer.enabled && customer.probe.exporter === 'v2');
const customerName = identifier => directory.get(identifier)?.name || identifier;
const names = identifiers => identifiers.map(customerName).join(', ');
const number = count => new Intl.NumberFormat('en').format(count);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function status(customer) {
  if (customer.probe.status === 500) return { className: 'failed', icon: '×', label: 'Failing · new version' };
  if (customer.probe.status !== 200) return { className: 'unverified', icon: '!', label: 'Check unavailable' };
  if (!customer.enabled && customer.probe.exporter === 'v1') return { className: 'recovered', icon: '↩', label: 'Safe · old version' };
  if (customer.enabled && customer.probe.exporter === 'v2') return { className: '', icon: '✓', label: 'Healthy · new version' };
  return { className: 'unverified', icon: '!', label: 'Check inconsistent' };
}

function customerCard(customer) {
  const current = status(customer);
  const card = element('article', `customer-card ${current.className}`);
  card.id = `customer-${customer.identifier}`;
  card.setAttribute('role', 'listitem');
  if (customer.identifier === 'an') card.append(element('span', 'reported', 'Reported'));
  const person = element('div', 'customer-person');
  const initials = customerName(customer.identifier).split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase();
  const avatar = element('div', 'avatar', initials);
  avatar.setAttribute('aria-hidden', 'true');
  const info = element('div', 'customer-info');
  info.append(element('strong', '', customerName(customer.identifier)), element('span', 'plan-tag', customer.traits.plan));
  person.append(avatar, info);
  const indicator = element('div', 'customer-status');
  const icon = element('span', 'status-icon', current.icon);
  icon.setAttribute('aria-hidden', 'true');
  indicator.append(icon, element('span', '', current.label));
  card.append(person, indicator);
  return card;
}

function renderCounts(inventory) {
  const errors = failing(inventory).length;
  const good = healthy(inventory).length;
  const unknown = inventory.customers.length - errors - good;
  const old = inventory.customers.some(customer => status(customer).className === 'recovered');
  const summary = $('count-summary');
  summary.replaceChildren(element('strong', errors ? 'coral' : 'teal', `${number(errors)} failing`), document.createTextNode(' · '),
    element('span', '', old ? `${number(usingNew(inventory).length)} still on the new version` : `${number(good)} healthy`));
  if (unknown) summary.append(document.createTextNode(` · ${number(unknown)} unverified`));
  $('impact-failing').textContent = number(errors);
  $('impact-failing').className = errors ? 'coral' : 'teal';
  $('impact-healthy').textContent = number(usingNew(inventory).length);
  $('impact-bars').replaceChildren(...inventory.customers.map(customer => element('span', status(customer).className)));
  const recovered = inventory.customers.filter(customer => status(customer).className === 'recovered').length;
  $('hero-failing').textContent = !errors && recovered ? `${number(recovered)} are safe again.` : `${number(errors)} are failing.`;
  $('hero-failing').className = errors ? 'coral' : 'teal';
  $('hero-healthy').textContent = recovered ? `${number(usingNew(inventory).length)} kept their upgrade.` : `${number(good)} are doing fine.`;
}

function renderState(inventory) {
  if (!Array.isArray(inventory?.customers) || !inventory.customers.length ||
      inventory.customers.some(customer => !customer.probe || !customer.traits || typeof customer.enabled !== 'boolean')) {
    throw new Error('Customer status is incomplete. Reload before approving any changes.');
  }
  state = inventory;
  $('customer-grid').replaceChildren(...inventory.customers.map(customerCard));
  $('customer-grid').setAttribute('role', 'list');
  $('customer-grid').setAttribute('aria-busy', 'false');
  renderCounts(inventory);
  const reporter = directory.get('an');
  $('reporter-name').textContent = reporter?.name || 'an';
  $('reporter-plan').textContent = reporter?.plan || 'Unknown plan';
  $('ticket-flag').textContent = inventory.flag;
  $('roster-note').textContent = `${number(inventory.customers.length)} customers checked · status comes from each customer’s export response.${isMock ? ' Captured sample responses in preview mode.' : ''}`;
}

function updateButtons() {
  document.querySelectorAll('[data-action]').forEach(button => {
    const action = button.dataset.action;
    button.disabled = locked || !ready || Boolean(state?.busy) ||
      (action === 'apply' && !pendingPlan) || (action === 'plan' && !failing(state).length);
  });
  $('approval').hidden = !pendingPlan;
}

function result(id, kind, title, message, rule) {
  const box = $(id);
  box.className = `action-result ${kind}`;
  box.replaceChildren();
  if (id === 'only-result' || id === 'all-result') box.append(element('span', 'result-kicker', 'Simulation snapshot'));
  if (rule) box.append(element('code', '', rule));
  if (title) box.append(element('strong', '', title));
  if (message) box.append(element('span', '', message));
}

function rulesFor(rule) {
  return { type: 'ALL', rules: [{ type: 'ANY', conditions: [{ property: rule.key, operator: 'EQUAL', value: rule.value }] }] };
}

function record(label, time = new Date().toISOString()) {
  timeline.push({ label, time });
  renderTimeline();
}

function renderTimeline() {
  $('timeline').replaceChildren(...timeline.map(item => {
    const line = element('li', '', item.label);
    const time = element('time', '', new Date(item.time).toLocaleString('en-GB', { timeZone: 'UTC' }) + ' UTC');
    time.dateTime = item.time;
    line.prepend(time);
    return line;
  }));
}

async function loadIncident() {
  try {
    const { incident } = await api('/api/incident');
    $('incident-note').textContent = incident?.markdown || 'No incident recorded yet. Approve a rescue to create one.';
    const recorded = incident?.markdown.match(/Flagsmith CLI commands executed[^\n]*\n```(?:sh)?\n([\s\S]*?)```/);
    $('cli-commands').textContent = recorded?.[1].trim() || 'This incident has no executed CLI command log.';
    $('commands-help').textContent = recorded ? 'Executed write commands, recorded in the incident note. Shared CLI context omitted.' :
      'Older captured notes contain only a rollback instruction, not an executed command log. The original note is shown below.';
    if (!incident) $('commands-help').textContent = 'Commands will appear here after an approved rescue is recorded.';
    const incidentTime = incident?.markdown.match(/^Time: (.+)$/m)?.[1];
    if (incidentTime && !Number.isNaN(Date.parse(incidentTime)) && !timeline.some(item => item.time === incidentTime)) {
      record('Latest recorded incident (may predate this session).', incidentTime);
    }
    const recordedRule = incident?.markdown.match(/^Rule: ([\w.-]+) = (.+)$/m);
    if (recordedRule && state && !pendingPlan && !failing(state).length) {
      try { $('rule-json').textContent = JSON.stringify(rulesFor({ key: recordedRule[1], value: JSON.parse(recordedRule[2]) }), null, 2); } catch { /* Preserve the original note if an older rule cannot be parsed. */ }
    }
  } catch (error) {
    $('incident-note').textContent = `Evidence unavailable: ${error.message}`;
    $('cli-commands').textContent = 'Could not load the recorded commands.';
  }
}

async function loadBench() {
  try {
    const { results } = await api('/api/bench');
    $('bench-panel').hidden = results == null;
    if (results == null) return;
    const rows = Array.isArray(results) ? results : results.results;
    if (!Array.isArray(rows) || !rows.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
      $('bench-results').replaceChildren(element('pre', '', JSON.stringify(results, null, 2)));
      return;
    }
    const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
    const table = element('table');
    const caption = element('caption', '', 'Recorded benchmark results · bench/results.json');
    const head = element('thead');
    const headRow = element('tr');
    keys.forEach(key => { const th = element('th', '', key); th.scope = 'col'; headRow.append(th); });
    head.append(headRow);
    const body = element('tbody');
    rows.forEach(row => {
      const tr = element('tr');
      keys.forEach(key => tr.append(element('td', '', typeof row[key] === 'object' ? JSON.stringify(row[key]) : String(row[key] ?? '—'))));
      body.append(tr);
    });
    table.append(caption, head, body);
    $('bench-results').replaceChildren(table);
  } catch (error) {
    $('bench-panel').hidden = false;
    $('bench-results').replaceChildren(element('p', 'evidence-help', `Benchmark unavailable: ${error.message}`));
  }
}

async function load() {
  if (locked) return;
  locked = true;
  ready = false;
  pendingPlan = null;
  updateButtons();
  $('retry').disabled = true;
  $('load-error').hidden = true;
  $('customer-grid').setAttribute('aria-busy', 'true');
  try {
    const [inventory, customers] = await Promise.all([api('/api/state'), api('/api/customers')]);
    if (!Array.isArray(customers)) throw new Error('The customer directory is unavailable.');
    directory = new Map(customers.map(customer => [customer.identifier, customer]));
    renderState(inventory);
    ready = true;
    $('connection').textContent = isMock ? 'Sample preview · no live writes' : '● Connected to local Flagsmith';
    $('connection').className = `connection ${isMock ? 'mock-mode' : 'connected'}`;
    if (isMock) {
      $('write-label').textContent = 'Sample preview · no live writes';
      $('evidence-source').textContent = 'Sample preview · simulated customer data · captured real HTTP and Flagsmith API responses';
      document.querySelector('.source-label').textContent = '↗ Captured real HTTP responses · sample preview';
      document.querySelector('.live-label').textContent = '● Captured probes';
    }
    if (inventory.busy) throw new Error('Another operation is running. Reload status when it finishes.');
    if (!timeline.length) record('Customer export responses loaded.');
    if (!failing(inventory).length) {
      actionButton('plan').textContent = 'No failing customers ✓';
      result('rescue-result', 'success', 'No failing exports in the current state.', `${number(usingNew(inventory).length)} customers retain the new version.`);
    }
  } catch (error) {
    $('connection').textContent = 'Customer status unavailable';
    $('connection').className = 'connection';
    $('load-error-text').textContent = error.message;
    $('load-error').hidden = false;
    $('count-summary').textContent = 'Status unavailable — reload to verify.';
    $('customer-grid').setAttribute('aria-busy', 'false');
  } finally {
    locked = false;
    $('retry').disabled = false;
    updateButtons();
  }
}

async function animateRescue(after) {
  const previous = state;
  // Animate only after the server has verified the real post-apply inventory.
  const changed = after.customers.filter(customer => previous.customers.find(before => before.identifier === customer.identifier)?.probe.status === 500 && customer.probe.status === 200);
  if (reducedMotion.matches || !changed.length) { renderState(after); return; }
  $('customers').scrollIntoView({ behavior: 'smooth', block: 'start' });
  await wait(400);
  const intermediate = structuredClone(previous);
  for (const customer of changed) {
    const card = $(`customer-${customer.identifier}`);
    card.classList.add('flipping');
    await wait(230);
    const replacement = customerCard(customer);
    // Finish the second half of the flip with the verified safe state.
    replacement.classList.add('flipping');
    replacement.style.animationDelay = '-230ms';
    card.replaceWith(replacement);
    const index = intermediate.customers.findIndex(before => before.identifier === customer.identifier);
    intermediate.customers[index] = customer;
    renderCounts(intermediate);
    await wait(280);
  }
  renderState(after);
}

const actions = {
  async only() {
    const data = await api('/api/simulate', { mode: 'only-reporter' });
    result('only-result', data.stillFailing.length ? 'warning' : 'success', `${number(data.stillFailing.length)} unreported customers still failing`,
      data.stillFailing.length ? `${names(data.stillFailing)}. Simulation only; no changes were written.` : 'No remaining failures in this simulation. No changes were written.');
  },
  async all() {
    const data = await api('/api/simulate', { mode: 'all-off' });
    result('all-result', data.lostV2.length ? 'warning' : 'success', `${number(data.lostV2.length)} healthy customers lose the new version`, 'Simulation only; no changes were written.');
  },
  async plan() {
    pendingPlan = null;
    const plan = await api('/api/plan', {});
    pendingPlan = plan;
    result('rescue-result', 'success', `Change ${number(plan.changes.length)} · leave ${number(plan.controls.length)} untouched`,
      `Give ${names(plan.changes)} the safe version. Review this plan, then approve as Mai.`, `${plan.rule.key} = ${plan.rule.value}`);
    $('rule-json').textContent = JSON.stringify(rulesFor(plan.rule), null, 2);
    record('Rescue plan generated. Waiting for Mai’s approval.', plan.createdAt);
  },
  async apply() {
    const plan = pendingPlan;
    pendingPlan = null;
    const applied = await api('/api/apply', { approvedBy: 'Mai' });
    // Always reload the live state rather than treating a write response as the UI truth.
    const after = await api('/api/state');
    await animateRescue(after);
    if (failing(after).length || after.customers.some(customer => status(customer).className === 'unverified')) {
      throw new Error('The latest export checks are not all healthy. Inspect the evidence before continuing.');
    }
    const controlsRetained = plan.controls.every(control => after.customers.some(customer =>
      customer.identifier === control.identifier && customer.enabled === control.enabled && customer.probe.exporter === control.exporter));
    const rescued = plan.changes.every(identifier => after.customers.some(customer =>
      customer.identifier === identifier && status(customer).className === 'recovered'));
    if (!controlsRetained || !rescued || after.customers.length !== plan.before.customers.length) {
      throw new Error('Customer state changed after verification. Inspect the evidence and reload before continuing.');
    }
    const retained = usingNew(after).length;
    result('rescue-result', 'success', `${number(healthy(after).length)}/${number(after.customers.length)} exports working. Approved by ${applied.approvedBy}.`,
      `${number(retained)} still on the new version. ${number(plan.changes.length)} rescued on the safe version.`, `${applied.rule.key} = ${applied.rule.value}`);
    actionButton('plan').textContent = 'Rescue applied ✓';
    record(`Approved and applied by ${applied.approvedBy}. All export checks verified.`, applied.appliedAt);
    await loadIncident();
  },
  async broad() {
    // The server invalidates an earlier plan even when this safety test is blocked.
    const hadPlan = Boolean(pendingPlan);
    pendingPlan = null;
    if (hadPlan) result('rescue-result', '', 'Previous plan cleared.', 'Find the affected group again before approving.');
    try {
      await api('/api/plan-broad', {});
      result('broad-result', 'warning', 'The test returned a plan.', 'Nothing was applied. Inspect the rule in Flagsmith.');
    } catch (error) {
      if (error.code !== 3 || !error.message.startsWith('BLOCKED:')) throw error;
      const details = error.message.match(/^BLOCKED: rule touches (\d+) healthy \(([^)]*)\)/);
      result('broad-result', 'error', 'BLOCKED · before any write', details ?
        `The rule touches ${number(Number(details[1]))} healthy customers (${names(details[2].split(','))}). No changes written.` : error.message);
      record('Overly broad rule blocked before any write.');
    }
  },
  async reset() {
    pendingPlan = null;
    await api('/api/reset', {});
    renderState(await api('/api/state'));
    for (const id of ['only-result', 'all-result', 'rescue-result', 'broad-result']) $(id).replaceChildren();
    $('rule-json').textContent = 'Generate a rescue plan to inspect its rule.';
    actionButton('plan').textContent = 'Find the affected group →';
    timeline = [];
    record('Story reset. Customer export responses reloaded.');
    $('reset-result').textContent = 'Story reset. Ready for a fresh rescue.';
    await loadIncident();
  },
};

const resultIds = { only: 'only-result', all: 'all-result', plan: 'rescue-result', apply: 'rescue-result', broad: 'broad-result' };
const loadingLabels = { only: 'Checking An’s fix…', all: 'Checking a full rollback…', plan: 'Finding the affected group…', apply: 'Applying & verifying…', broad: 'Checking the broad rule…', reset: 'Resetting the story…' };

document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', async () => {
  if (locked || button.disabled) return;
  const action = button.dataset.action;
  const previousLabel = button.textContent;
  locked = true;
  button.textContent = loadingLabels[action];
  updateButtons();
  if (resultIds[action]) result(resultIds[action], '', 'Checking real responses…', isMock ? 'Previewing captured API samples.' : 'Waiting for the local Flagsmith demo.');
  else $('reset-result').textContent = loadingLabels[action];
  try {
    await actions[action]();
  } catch (error) {
    if (action === 'plan' || action === 'apply') pendingPlan = null;
    if (resultIds[action]) result(resultIds[action], 'error', 'Could not complete this step.', error.message);
    else $('reset-result').textContent = error.message;
    // A timed-out mutation might have completed or rolled back. Reconcile, never auto-retry it.
    if (action === 'apply' || action === 'reset') {
      try { renderState(await api('/api/state')); } catch {
        ready = false;
        $('load-error-text').textContent = 'The final state could not be verified. Reload status before continuing.';
        $('load-error').hidden = false;
      }
      await loadIncident();
    }
  } finally {
    button.textContent = action === 'plan' && ready && !failing(state).length ? 'No failing customers ✓' : previousLabel;
    locked = false;
    updateButtons();
  }
}));

$('retry').addEventListener('click', load);
$('judge-link').addEventListener('click', () => { $('judge-details').open = true; });
const steps = [...document.querySelectorAll('.story-nav a')];
function updateProgress() {
  const threshold = innerHeight * .35;
  let current = steps[0];
  for (const link of steps) if (document.querySelector(link.hash).getBoundingClientRect().top <= threshold) current = link;
  if (scrollY + innerHeight >= document.documentElement.scrollHeight - 8) current = steps.at(-1);
  for (const link of steps) {
    if (link === current) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
  }
}
addEventListener('scroll', updateProgress, { passive: true });
addEventListener('resize', updateProgress);
await load();
await Promise.allSettled([loadIncident(), loadBench()]);
updateProgress();

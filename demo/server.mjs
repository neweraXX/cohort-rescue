import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config, client } from '../skills/cohort-rescue/scripts/flagsmith.mjs';
import { RescueError, summary, compareGroups } from '../skills/cohort-rescue/scripts/lib.mjs';
import { inventory, planRescue, loadPlan, applyRescue, latestIncident, saveJson, readBatch } from '../skills/cohort-rescue/scripts/runtime.mjs';
import { reset } from '../bin/reset.mjs';
import { currentScenario, loadScenario } from '../bin/scenarios.mjs';
import { seedLive } from '../bin/seed.mjs';
import { createRateLimiter, resetExpiredStory, seedTokenMatches, signPlan, verifyPlan } from './live.mjs';

const uiRoot = fileURLToPath(new URL('./ui-v0/', import.meta.url));
const classicRoot = fileURLToPath(new URL('./ui/', import.meta.url));
const flag = 'csv_export_v2';

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function body(request) {
  // Vercel can supply an already parsed body, whereas the local server streams it.
  if (request.body !== undefined) {
    const raw = typeof request.body === 'string' || Buffer.isBuffer(request.body)
      ? String(request.body) : JSON.stringify(request.body);
    if (Buffer.byteLength(raw) > 16_384) throw new RescueError(2, 'USAGE: body too large');
    try {
      const value = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      return value;
    } catch { throw new RescueError(2, 'USAGE: invalid JSON'); }
  }
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 16_384) throw new RescueError(2, 'USAGE: body too large');
  }
  try {
    const value = raw ? JSON.parse(raw) : {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new RescueError(2, 'USAGE: invalid JSON'); }
}

export function createDemoHandler(cfg = config()) {
  // Serialize mutations; reject a second action while one is in progress.
  let busy = false;
  let pendingPlan = null;
  let lastIncident = null;
  const live = cfg.mode === 'live';
  const allowPost = createRateLimiter();
  const planPath = join(cfg.stateDir, 'plan.json');
  const cli = client(cfg);
  async function sdkFlag(identifier) {
    const result = await fetch(`${cfg.sdkUrl ?? cfg.apiUrl}/api/v1/identities/?identifier=${encodeURIComponent(identifier)}`, {
      headers: { 'X-Environment-Key': cfg.envKey }, signal: AbortSignal.timeout(10_000), redirect: 'error',
    });
    if (!result.ok) throw new Error('SDK unavailable');
    const sdk = await result.json();
    const state = sdk?.flags?.find(f => f.feature?.name === flag);
    if (typeof state?.enabled !== 'boolean') throw new Error('Missing exporter flag');
    return state;
  }
  return async function handle(request, response) {
    let mutation = false;
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/export') {
        const { customers: fixture } = await currentScenario(cfg);
        const customer = fixture.find(c => c.identifier === url.searchParams.get('user'));
        if (!customer) return json(response, 404, { error: 'Unknown customer' });
        let state;
        try {
          state = await sdkFlag(customer.identifier);
        } catch { return json(response, 502, { error: 'Flagsmith SDK unavailable' }); }
        if (state.enabled && customer.schema === 'v1') return json(response, 500, { error: 'Legacy ledger schema v1 is not supported by CSV v2' });
        // Demo-only fault: one healthy control fails while an incident override is effective.
        // Check SDK state as well as segment existence so creation alone cannot trigger it.
        if (cfg.childEnv.DEMO_FAULT === 'postcheck' && state.enabled &&
          customer.identifier === fixture.find(c => c.schema === 'v2')?.identifier) {
          const data = await cli(['segment', 'list', '--include-feature-specific']);
          const segments = Array.isArray(data) ? data : data?.results;
          const rescued = fixture.find(c => c.schema === 'v1');
          if (segments?.some(s => s.name.startsWith(`incident-${flag}-`)) && rescued && !(await sdkFlag(rescued.identifier)).enabled) {
            return json(response, 500, { error: 'DEMO_FAULT=postcheck: healthy control failed after override' });
          }
        }
        response.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8', 'X-Exporter': state.enabled ? 'v2' : 'v1',
          'Cache-Control': 'no-store',
        });
        return response.end(`customer,amount,exporter\n${customer.identifier},120,${state.enabled ? 'v2' : 'v1'}\n`);
      }
      if (request.method === 'GET' && url.pathname === '/api/state') {
        if (live && !busy) {
          busy = mutation = true;
          if (await resetExpiredStory(cfg)) lastIncident = pendingPlan = null;
        }
        const state = await inventory(cfg, flag);
        return json(response, 200, { ...state, mode: cfg.mode ?? 'local', summary: summary(state), pendingPlan: Boolean(pendingPlan), busy: busy && !mutation });
      }
      if (request.method === 'GET' && url.pathname === '/api/incident') {
        return json(response, 200, { incident: live ? lastIncident : await latestIncident(cfg) });
      }
      if (request.method === 'GET' && url.pathname === '/api/customers') {
        return json(response, 200, (await currentScenario(cfg)).customers);
      }
      if (request.method === 'GET' && url.pathname === '/api/agent-run') {
        try {
          const path = cfg.agentRunPath ?? new URL('../bench/agent-run.json', import.meta.url);
          return json(response, 200, { agentRun: JSON.parse(await readFile(path, 'utf8')) });
        } catch (error) {
          if (error.code === 'ENOENT') return json(response, 200, { agentRun: null });
          throw error;
        }
      }
      if (request.method === 'GET' && url.pathname === '/api/bench') {
        try {
          return json(response, 200, { results: JSON.parse(await readFile(new URL('../bench/results.json', import.meta.url), 'utf8')) });
        } catch (error) {
          if (error.code === 'ENOENT') return json(response, 200, { results: null });
          throw error;
        }
      }
      if (request.method === 'POST' && url.pathname.startsWith('/api/')) {
        // No cross-origin writes from public pages to this local demo.
        let foreignOrigin = false;
        try { foreignOrigin = request.headers.origin && new URL(request.headers.origin).host !== request.headers.host; }
        catch { foreignOrigin = true; }
        if (foreignOrigin) {
          return json(response, 403, { error: 'Origin rejected' });
        }
        if (live && !allowPost(String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || 'unknown').split(',')[0].trim())) {
          response.setHeader('Retry-After', '600');
          return json(response, 429, { error: 'Too many actions; try again in 10 minutes' });
        }
        if (url.pathname === '/api/admin/seed') {
          if (!live || !seedTokenMatches(request.headers['x-seed-token'], cfg.signingSecret)) {
            return json(response, 403, { error: 'Seed token rejected' });
          }
        }
        if (busy) return json(response, 409, { error: 'Another operation is running' });
        busy = mutation = true;
        const input = await body(request);
        if (url.pathname === '/api/admin/seed') return json(response, 200, await seedLive(cfg));
        if (url.pathname === '/api/simulate') {
          if (!['only-reporter', 'all-off'].includes(input.mode)) throw new RescueError(2, 'USAGE: invalid simulation mode');
          const state = await inventory(cfg, flag);
          const { customers: fixture } = await currentScenario(cfg);
          const customers = await readBatch(cfg, state.customers, async c => {
            // Consistency re-check of current traits; scope simulation below is pure logic.
            const evaluated = await cli(['eval', flag, '--identity', c.identifier, '--trait', `plan=${c.traits.plan}`]);
            const known = fixture.find(f => f.identifier === c.identifier);
            if (!known || typeof evaluated.enabled !== 'boolean') throw new RescueError(4, 'STOP: unknown simulation customer');
            if (evaluated.enabled !== c.enabled || evaluated.reason !== c.reason) {
              throw new RescueError(4, 'STOP: consistency re-check (CLI eval vs SDK) differs from inventory');
            }
            const enabled = input.mode === 'all-off' || c.identifier === 'an' ? false : evaluated.enabled;
            return { identifier: c.identifier, enabled, status: enabled && known.schema === 'v1' ? 500 : 200, exporter: enabled ? 'v2' : 'v1' };
          });
          return json(response, 200, {
            simulated: true, mode: input.mode, customers,
            stillFailing: customers.filter(c => c.status === 500).map(c => c.identifier),
            lostV2: customers.filter(c => !c.enabled && state.customers.find(b => b.identifier === c.identifier)?.enabled &&
              state.customers.find(b => b.identifier === c.identifier)?.probe.status === 200).map(c => c.identifier),
          });
        }
        if (url.pathname === '/api/plan' || url.pathname === '/api/plan-broad') {
          pendingPlan = null;
          const broad = url.pathname.endsWith('-broad');
          if (broad) {
            // Keep the guardrail demonstrable after a rescue, when the reporter
            // no longer fails. Check real healthy customers before planning.
            const { touched } = compareGroups(await inventory(cfg, flag), { key: 'plan', value: 'pro' });
            if (touched.length) throw new RescueError(3, `BLOCKED: rule touches ${touched.length} healthy (${touched.join(',')})`);
          }
          const plan = await planRescue(cfg, {
            flag, report: 'an', rule: broad ? { key: 'plan', value: 'pro' } : undefined,
            out: broad ? join(cfg.stateDir, 'plan-broad.json') : planPath,
          });
          if (live) {
            const approvedPlan = { ...plan, approvalRequired: true };
            return json(response, 200, { ...approvedPlan, signature: signPlan(approvedPlan, cfg.signingSecret) });
          }
          pendingPlan = broad ? null : JSON.stringify(plan);
          return json(response, 200, { ...plan, approvalRequired: true });
        }
        if (url.pathname === '/api/apply') {
          if (live && !verifyPlan(input.plan, input.signature, cfg.signingSecret)) {
            throw new RescueError(2, 'USAGE: invalid plan signature; generate a new plan');
          }
          if (!live && !pendingPlan) throw new RescueError(4, 'STOP: generate a plan before approving');
          if (typeof input.approvedBy !== 'string' || !input.approvedBy.trim()) throw new RescueError(2, 'USAGE: approvedBy is required');
          if (live) await saveJson(planPath, input.plan);
          if (!live && JSON.stringify(await loadPlan(planPath, cfg)) !== pendingPlan) {
            pendingPlan = null;
            throw new RescueError(4, 'STOP: pending plan changed; generate and approve a new plan');
          }
          pendingPlan = null;
          const applied = await applyRescue(cfg, planPath, input.approvedBy);
          if (live) {
            lastIncident = await latestIncident(cfg);
            return json(response, 200, { ...applied, incident: lastIncident });
          }
          return json(response, 200, applied);
        }
        if (url.pathname === '/api/reset') {
          pendingPlan = null;
          lastIncident = null;
          return json(response, 200, await reset(cfg, { scenario: (await currentScenario(cfg)).name }));
        }
        if (url.pathname === '/api/scenario') {
          if (typeof input.name !== 'string') throw new RescueError(2, 'USAGE: scenario name is required');
          const scenario = await loadScenario(input.name);
          pendingPlan = null;
          lastIncident = null;
          return json(response, 200, await reset(cfg, { scenario: scenario.name }));
        }
        return json(response, 404, { error: 'Unknown endpoint' });
      }
      if (request.method !== 'GET') return json(response, 405, { error: 'Method not allowed' });
      if (url.pathname === '/classic') { response.writeHead(302, { Location: '/classic/' + url.search }); return response.end(); }
      const classic = url.pathname.startsWith('/classic/');
      const root = classic ? classicRoot : uiRoot;
      const relative = classic ? url.pathname.slice('/classic'.length) : url.pathname;
      const path = resolve(root, '.' + decodeURIComponent(relative === '/' ? '/index.html' : relative));
      if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) return json(response, 403, { error: 'Forbidden' });
      try {
        if (!(await stat(path)).isFile()) return json(response, 404, { error: 'Not found' });
        const content = await readFile(path);
        const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' }[extname(path)] || 'application/octet-stream';
        response.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
        response.end(content);
      } catch (error) {
        if (error.code === 'ENOENT') return json(response, 404, { error: 'Not found' });
        throw error;
      }
    } catch (error) {
      const code = error instanceof RescueError ? error.code : 4;
      json(response, code === 2 ? 400 : code === 4 ? 503 : 409, {
        code, message: error instanceof RescueError ? error.message : 'STOP: request failed',
      });
    } finally {
      if (mutation) busy = false;
    }
  };
}

export function createDemoServer(cfg = config()) {
  return http.createServer(createDemoHandler(cfg));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createDemoServer();
  server.listen(3000, '0.0.0.0', () => console.log('Ledgerly listening on :3000'));
}

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { RescueError } from './lib.mjs';

const execute = promisify(execFile);

export function config(env = process.env, { bootstrap = false } = {}) {
  const apiUrl = new URL(env.FLAGSMITH_API_URL || 'http://flagsmith:8000');
  if (!['http:', 'https:'].includes(apiUrl.protocol) || apiUrl.username || apiUrl.password ||
    apiUrl.pathname !== '/' || apiUrl.search || apiUrl.hash) {
    throw new RescueError(2, 'USAGE: FLAGSMITH_API_URL must be a host root without credentials');
  }
  const project = env.FLAGSMITH_PROJECT;
  const envKey = env.FLAGSMITH_ENVIRONMENT;
  if (!project || (!envKey && !bootstrap)) {
    throw new RescueError(2, 'USAGE: set FLAGSMITH_PROJECT and FLAGSMITH_ENVIRONMENT');
  }
  const hostKey = apiUrl.host.replaceAll('-', '__').replace(/[.:]/g, '_');
  const childEnv = { ...env };
  if (env.FS_ADMIN_KEY) {
    childEnv.FLAGSMITH_API_KEY = env.FS_ADMIN_KEY;
    childEnv[`FLAGSMITH_API_KEY_${hostKey}`] = env.FS_ADMIN_KEY;
  }
  const sdkUrl = new URL(env.FLAGSMITH_SDK_URL || apiUrl.origin);
  if (!['http:', 'https:'].includes(sdkUrl.protocol) || sdkUrl.username || sdkUrl.password ||
    sdkUrl.pathname !== '/' || sdkUrl.search || sdkUrl.hash) {
    throw new RescueError(2, 'USAGE: FLAGSMITH_SDK_URL must be a host root without credentials');
  }
  childEnv.FLAGSMITH_SDK_URL = sdkUrl.origin;
  // CLI v2 calls this SDK_API_URL; the app's public setting is SDK_URL.
  childEnv.FLAGSMITH_SDK_API_URL = sdkUrl.origin;
  const mode = env.DEMO_MODE === 'live' ? 'live' : 'local';
  if (mode === 'live' && !env.PLAN_SIGNING_SECRET) throw new RescueError(2, 'USAGE: set PLAN_SIGNING_SECRET');
  return {
    apiUrl: apiUrl.origin, sdkUrl: sdkUrl.origin, project, envKey, mode,
    signingSecret: env.PLAN_SIGNING_SECRET,
    binary: env.FLAGSMITH_BIN || 'flagsmith', childEnv,
    demoUrl: env.DEMO_PUBLIC_URL || 'http://127.0.0.1:3000',
    stateDir: env.STATE_DIR || 'state',
  };
}

export function client(cfg) {
  return async function cli(args, { write = false, jq } = {}) {
    const flags = ['--no-input', '--json', '-p', cfg.project];
    if (cfg.envKey) flags.push('-e', cfg.envKey);
    if (write) flags.push('--yes');
    if (jq) flags.push('--jq', jq);
    let stdout;
    try {
      ({ stdout } = await execute(cfg.binary, [...flags, ...args], {
        env: cfg.childEnv, timeout: 30_000, maxBuffer: 8 * 1024 * 1024,
      }));
    } catch {
      // Never surface CLI stderr: it can include URLs, headers or credentials.
      throw new RescueError(4, `STOP: Flagsmith CLI failed (${args.slice(0, 2).join(' ')})`);
    }
    if (!stdout.trim()) return null; // DELETE may have an empty response.
    try { return JSON.parse(stdout); } catch {
      throw new RescueError(4, 'STOP: Flagsmith CLI returned invalid JSON');
    }
  };
}

export async function listAll(cli, path, apiUrl) {
  const rows = [];
  const visited = new Set();
  while (path) {
    const url = new URL(path, apiUrl);
    if (url.origin !== apiUrl || !url.pathname.startsWith('/api/v1/')) {
      throw new RescueError(4, 'STOP: unexpected pagination URL');
    }
    path = url.pathname + url.search;
    if (visited.has(path)) throw new RescueError(4, 'STOP: pagination loop');
    visited.add(path);
    const page = await cli(['api', path]);
    if (Array.isArray(page)) { rows.push(...page); break; }
    if (!Array.isArray(page?.results)) throw new RescueError(4, 'STOP: invalid list response');
    rows.push(...page.results);
    path = page.next;
  }
  return rows;
}

import { copyFile, chmod, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { config } from '../skills/cohort-rescue/scripts/flagsmith.mjs';
import { createDemoHandler } from '../demo/server.mjs';

let ready;
async function initialize() {
  const binary = '/tmp/cohort/flagsmith';
  await mkdir('/tmp/cohort', { recursive: true });
  await copyFile(fileURLToPath(new URL('../vercel-bin/flagsmith', import.meta.url)), binary);
  await chmod(binary, 0o700);
  const cfg = config({ ...process.env, FLAGSMITH_BIN: binary, STATE_DIR: '/tmp/cohort' });
  return { cfg, handle: createDemoHandler(cfg) };
}

export default async function handler(req, res) {
  try {
    ready ??= initialize().catch(error => { ready = undefined; throw error; });
    const { cfg, handle } = await ready;
    // Vercel terminates TLS; its Host is the origin visitors are using.
    cfg.demoUrl = new URL(`https://${req.headers.host}`).origin;
    return await handle(req, res);
  } catch {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'Live demo configuration unavailable' }));
  }
}

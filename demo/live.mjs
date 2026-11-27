import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonical } from '../skills/cohort-rescue/scripts/lib.mjs';
import { client } from '../skills/cohort-rescue/scripts/flagsmith.mjs';
import { allSegments } from '../skills/cohort-rescue/scripts/runtime.mjs';
import { reset } from '../bin/reset.mjs';

export function signPlan(plan, secret) {
  return createHmac('sha256', secret).update(JSON.stringify(canonical(plan))).digest('hex');
}

export function verifyPlan(plan, signature, secret) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) ||
    typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(signPlan(plan, secret), 'hex'));
}

export function seedTokenMatches(token, secret) {
  if (typeof token !== 'string' || !secret) return false;
  // Hash first so comparison always has the same length.
  const digest = value => createHmac('sha256', secret).update(value).digest();
  return timingSafeEqual(digest(token), digest(secret));
}

export function createRateLimiter({ now = Date.now, limit = 30, windowMs = 600_000 } = {}) {
  const visitors = new Map();
  return ip => {
    const time = now();
    for (const [key, entry] of visitors) if (time - entry.start >= windowMs) visitors.delete(key);
    const entry = visitors.get(ip) || { start: time, count: 0 };
    visitors.set(ip, entry);
    return ++entry.count <= limit;
  };
}

export async function resetExpiredStory(cfg, { now = Date.now(), cli = client(cfg), resetFn = reset } = {}) {
  const expired = (await allSegments(cli, cfg)).some(segment => {
    const match = /^incident-.*-(\d{13})-/.exec(segment.name);
    return match && now - Number(match[1]) > 600_000;
  });
  if (expired) await resetFn(cfg);
  return expired;
}

import { HttpError } from './http';

/** In-memory fixed-window limiter (single-instance app). Keyed per IP+identifier. */
const hits = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, max = 10, windowMs = 15 * 60_000) {
  const now = Date.now();
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return; }
  if (++h.n > max) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts, try again later');
}
export function clientIp(req: Request) {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'local';
}
export function resetLimit(key: string) { hits.delete(key); }

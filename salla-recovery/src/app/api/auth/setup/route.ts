import { z } from 'zod';
import { prisma } from '@/lib/db';
import { createSession, hashPassword } from '@/lib/auth';
import { timingSafeEqual } from 'node:crypto';
import { HttpError, body, json, route } from '@/lib/http';
import { env } from '@/lib/env';
import { clientIp, rateLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';
const schema = z.object({ name: z.string().trim().min(2).max(100), email: z.string().trim().toLowerCase().email(), password: z.string().min(10, 'password_too_short').max(128), setupToken: z.string().max(200).optional() });
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** GET: does the app still need its first (owner) account? */
export const GET = route(async () => json({ needsSetup: (await prisma.user.count()) === 0, tokenRequired: Boolean(env().SETUP_TOKEN) }));

/** POST: creates the owner account — only while no account exists. */
export const POST = route(async (req: Request) => {
  rateLimit(`setup:${clientIp(req)}`);
  const b = await body(req, schema);
  const token = env().SETUP_TOKEN;
  if (token && !same(b.setupToken ?? '', token)) throw new HttpError(403, 'SETUP_TOKEN_INVALID', 'Invalid setup token');
  const user = await prisma.$transaction(async (tx) => {
    if (await tx.user.count()) throw new HttpError(409, 'ALREADY_SET_UP', 'An owner account already exists');
    return tx.user.create({ data: { name: b.name, email: b.email, passwordHash: await hashPassword(b.password), role: 'OWNER' } });
  });
  await createSession({ id: user.id, email: user.email, name: user.name, role: user.role });
  return json({ ok: true }, 201);
});

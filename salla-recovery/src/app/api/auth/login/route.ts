import { z } from 'zod';
import { prisma } from '@/lib/db';
import { checkPassword, createSession } from '@/lib/auth';
import { HttpError, body, json, route } from '@/lib/http';
import { clientIp, rateLimit, resetLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';
const schema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) });

export const POST = route(async (req: Request) => {
  const b = await body(req, schema);
  const key = `login:${clientIp(req)}:${b.email}`;
  rateLimit(key);
  const u = await prisma.user.findUnique({ where: { email: b.email } });
  // Same error and similar timing whether the email exists or not.
  const ok = await checkPassword(b.password, u?.passwordHash ?? '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva');
  if (!u || !ok || !u.isActive) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Wrong email or password');
  resetLimit(key);
  await createSession({ id: u.id, email: u.email, name: u.name, role: u.role });
  return json({ ok: true });
});

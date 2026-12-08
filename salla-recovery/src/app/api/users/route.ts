import { z } from 'zod';
import { prisma } from '@/lib/db';
import { hashPassword, requireUser } from '@/lib/auth';
import { body, json, route } from '@/lib/http';

export const dynamic = 'force-dynamic';
const select = { id: true, name: true, email: true, role: true, isActive: true, createdAt: true } as const;

export const GET = route(async () => {
  await requireUser('OWNER');
  return json(await prisma.user.findMany({ select, orderBy: { createdAt: 'asc' } }));
});

const schema = z.object({ name: z.string().trim().min(2).max(100), email: z.string().trim().toLowerCase().email(), password: z.string().min(10, 'password_too_short').max(128) });
/** Owner adds a staff member (can view and contact customers, cannot change settings). */
export const POST = route(async (req: Request) => {
  await requireUser('OWNER');
  const b = await body(req, schema);
  const u = await prisma.user.create({ data: { name: b.name, email: b.email, passwordHash: await hashPassword(b.password), role: 'STAFF' }, select });
  return json(u, 201);
});

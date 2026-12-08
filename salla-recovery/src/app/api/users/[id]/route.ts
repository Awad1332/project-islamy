import { z } from 'zod';
import { prisma } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { HttpError, body, json, notFound, route } from '@/lib/http';

const schema = z.object({ isActive: z.boolean() });
export const PATCH = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const me = await requireUser('OWNER');
  const { id } = await ctx.params;
  const b = await body(req, schema);
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) throw notFound('user');
  if (u.role === 'OWNER' || u.id === me.id) throw new HttpError(422, 'CANNOT_DISABLE_OWNER');
  await prisma.user.update({ where: { id }, data: { isActive: b.isActive } });
  return json({ ok: true });
});

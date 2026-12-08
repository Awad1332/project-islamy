import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { body, json, route } from '@/lib/http';
import { RECOVERY_STATUSES } from '@/lib/recovery';
import { setConsent, setStatus, visitor } from '@/lib/service';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
export const GET = route(async (_req: Request, ctx: Ctx) => { await requireUser(); return json(await visitor((await ctx.params).id)); });

const patch = z.object({ status: z.enum(RECOVERY_STATUSES).optional(), marketingConsent: z.boolean().optional() });
export const PATCH = route(async (req: Request, ctx: Ctx) => {
  await requireUser();
  const { id } = await ctx.params;
  const b = await body(req, patch);
  if (b.status) await setStatus('visitor', id, b.status);
  if (b.marketingConsent !== undefined) await setConsent('visitor', id, b.marketingConsent);
  return json({ ok: true });
});

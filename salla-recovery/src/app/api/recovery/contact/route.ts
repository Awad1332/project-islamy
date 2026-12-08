import { requireUser } from '@/lib/auth';
import { body, json, route } from '@/lib/http';
import { recoveryContactSchema } from '@/lib/recovery';
import { contact } from '@/lib/service';

export const POST = route(async (req: Request) => { const u = await requireUser(); return json(await contact(u.id, await body(req, recoveryContactSchema)), 201); });

import { requireUser } from '@/lib/auth';
import { json, query, route } from '@/lib/http';
import { recoveryCartQuerySchema } from '@/lib/recovery';
import { carts } from '@/lib/service';

export const dynamic = 'force-dynamic';
export const GET = route(async (req: Request) => { await requireUser(); return json(await carts(query(req, recoveryCartQuerySchema))); });

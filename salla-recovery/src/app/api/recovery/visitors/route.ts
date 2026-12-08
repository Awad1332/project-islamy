import { requireUser } from '@/lib/auth';
import { json, query, route } from '@/lib/http';
import { recoveryVisitorQuerySchema } from '@/lib/recovery';
import { visitors } from '@/lib/service';

export const dynamic = 'force-dynamic';
export const GET = route(async (req: Request) => { await requireUser(); return json(await visitors(query(req, recoveryVisitorQuerySchema))); });

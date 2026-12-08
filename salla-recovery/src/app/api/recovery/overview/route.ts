import { requireUser } from '@/lib/auth';
import { json, query, route } from '@/lib/http';
import { recoveryDaysSchema } from '@/lib/recovery';
import { overview } from '@/lib/service';

export const dynamic = 'force-dynamic';
export const GET = route(async (req: Request) => { await requireUser(); return json(await overview(query(req, recoveryDaysSchema).days)); });

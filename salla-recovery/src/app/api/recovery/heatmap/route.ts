import { requireUser } from '@/lib/auth';
import { json, query, route } from '@/lib/http';
import { heatmapQuerySchema } from '@/lib/recovery';
import { heatmap } from '@/lib/service';

export const dynamic = 'force-dynamic';
export const GET = route(async (req: Request) => { await requireUser(); return json(await heatmap(query(req, heatmapQuerySchema))); });
